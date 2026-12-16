"""讀取電腦已配對／已連線的藍牙裝置（只讀，不配對、不連線、不修改設定）。

支援三種來源：
- Windows：PowerShell Get-PnpDevice 輸出的 JSON（見 WINDOWS_SCRIPT）
- macOS：system_profiler SPBluetoothDataType -json
- Linux：bluetoothctl devices [Connected]
"""

import json
import platform
import re
import subprocess

from .parser import Entry, normalize_mac

CONNECTED = "已連線"
NOT_CONNECTED = "未連線"
UNKNOWN = "未知"

# {83DA6326-97A6-4088-9453-A1923F573B29} 15 是藍牙裝置的「是否已連線」屬性；
# 讀不到時 Connected 為 null，工具會顯示「未知」。
WINDOWS_SCRIPT = (
    "Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | ForEach-Object { "
    "$c = $null; "
    "try { $c = (Get-PnpDeviceProperty -InstanceId $_.InstanceId "
    "-KeyName '{83DA6326-97A6-4088-9453-A1923F573B29} 15' -ErrorAction Stop).Data } catch {} ; "
    "[pscustomobject]@{ FriendlyName = $_.FriendlyName; InstanceId = $_.InstanceId; "
    "Status = [string]$_.Status; Connected = $c } "
    "} | ConvertTo-Json -Compress"
)

# BTHENUM\DEV_AABBCCDDEEFF\...、BTHLE\DEV_AABBCCDDEEFF\...、BTHENUM\{uuid}_...\7&...&0&AABBCCDDEEFF_C00000000
_WIN_MAC_RE = re.compile(r"(?:DEV_|&)([0-9A-Fa-f]{12})(?=_|\\|$)")


def _bt_entry(mac_raw, name, connection):
    mac = normalize_mac(mac_raw)
    if mac is None:
        return None
    return Entry(ip="", mac=mac, hostname=(name or "").strip(), kind="藍牙", connection=connection)


def parse_windows_json(text):
    data = json.loads(text) if text.strip() else []
    if isinstance(data, dict):
        data = [data]
    devices = {}
    for item in data:
        instance = str(item.get("InstanceId") or "")
        m = _WIN_MAC_RE.search(instance)
        if not m:
            continue  # 藍牙介面卡本身或列舉器，沒有裝置位址
        mac = normalize_mac(m.group(1))
        dev = devices.setdefault(mac, {"name": "", "states": [], "primary": False})
        is_primary = "\\DEV_" in instance.upper()
        name = item.get("FriendlyName") or ""
        if name and (is_primary or not dev["name"]):
            if is_primary or not dev["primary"]:
                dev["name"] = name
            dev["primary"] = dev["primary"] or is_primary
        dev["states"].append(item.get("Connected"))
    entries = []
    for mac, dev in devices.items():
        states = dev["states"]
        if any(s is True for s in states):
            connection = CONNECTED
        elif states and all(s is False for s in states):
            connection = NOT_CONNECTED
        else:
            connection = UNKNOWN
        entries.append(_bt_entry(mac, dev["name"], connection))
    return [e for e in entries if e]


def parse_macos_json(text):
    data = json.loads(text)
    entries = []
    for block in data.get("SPBluetoothDataType", []):
        for key, connection in (("device_connected", CONNECTED), ("device_not_connected", NOT_CONNECTED)):
            for item in block.get(key, []) or []:
                for name, info in item.items():
                    e = _bt_entry(info.get("device_address", ""), name, connection)
                    if e:
                        entries.append(e)
    return entries


_BLUETOOTHCTL_RE = re.compile(r"^\s*Device\s+([0-9A-Fa-f:]{17})\s*(.*)$")


def parse_bluetoothctl(text, connection=UNKNOWN):
    entries = []
    for line in text.splitlines():
        m = _BLUETOOTHCTL_RE.match(line)
        if m:
            e = _bt_entry(m.group(1), m.group(2), connection)
            if e:
                entries.append(e)
    return entries


def parse_bluetooth_text(text):
    """自動判斷來源格式並解析。"""
    stripped = text.lstrip("﻿").strip()
    if not stripped:
        return []
    if stripped[0] in "[{":
        data = json.loads(stripped)
        if isinstance(data, dict) and "SPBluetoothDataType" in data:
            return parse_macos_json(stripped)
        return parse_windows_json(stripped)
    return parse_bluetoothctl(stripped)


def _run(cmd):
    try:
        proc = subprocess.run(cmd, capture_output=True, check=False, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    out = proc.stdout
    for enc in ("utf-8", "cp950", "latin-1"):
        try:
            return out.decode(enc)
        except UnicodeDecodeError:
            continue
    return None


def read_local_bluetooth(system=None):
    """在本機執行唯讀指令取得藍牙裝置；失敗時回傳 (清單, 錯誤訊息)。"""
    system = system or platform.system()
    if system == "Windows":
        text = _run(["powershell", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_SCRIPT])
        if text is None:
            return [], "無法執行 PowerShell 讀取藍牙裝置"
        return parse_windows_json(text), ""
    if system == "Darwin":
        text = _run(["system_profiler", "SPBluetoothDataType", "-json"])
        if text is None:
            return [], "無法執行 system_profiler 讀取藍牙裝置"
        return parse_macos_json(text), ""
    connected = _run(["bluetoothctl", "devices", "Connected"])
    if connected is None:
        return [], "無法執行 bluetoothctl 讀取藍牙裝置"
    entries = parse_bluetoothctl(connected, CONNECTED)
    known = {e.mac for e in entries}
    paired = _run(["bluetoothctl", "devices"]) or ""
    entries += [e for e in parse_bluetoothctl(paired, NOT_CONNECTED) if e.mac not in known]
    return entries, ""
