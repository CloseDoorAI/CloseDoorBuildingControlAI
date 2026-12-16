"""解析 Windows / macOS / Linux 的 arp -a、ip neigh 輸出與路由器 DHCP 清單文字。"""

import re
from dataclasses import dataclass

_IPV4 = r"(?<![\d.])((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})(?![\d.])"
IPV4_RE = re.compile(_IPV4)

# 支援 aa:bb:cc:dd:ee:ff、aa-bb-cc-dd-ee-ff、macOS 省略前導 0 的 a:b:c:d:e:f、
# Cisco 式 aabb.ccdd.eeff，以及不含分隔符號的 12 碼十六進位。
MAC_RE = re.compile(
    r"(?<![0-9A-Fa-f:.-])("
    r"[0-9A-Fa-f]{1,2}(?::[0-9A-Fa-f]{1,2}){5}"
    r"|[0-9A-Fa-f]{2}(?:-[0-9A-Fa-f]{2}){5}"
    r"|[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}\.[0-9A-Fa-f]{4}"
    r"|[0-9A-Fa-f]{12}"
    r")(?![0-9A-Fa-f:.-])"
)

# macOS / Linux：hostname (192.168.1.1) at aa:bb:...
NAMED_RE = re.compile(r"^\s*(\S+)\s+\(" + _IPV4 + r"\)")

# 一般文字中不應當成主機名稱的字
_NOISE = {
    "dynamic", "static", "ether", "ethernet", "on", "at", "ifscope", "permanent",
    "reachable", "stale", "delay", "probe", "failed", "incomplete", "dev", "lladdr",
    "interface", "type", "internet", "address", "physical",
    "dhcp", "lease", "expires", "wired", "wireless", "wifi", "wlan", "lan", "yes", "no",
    "online", "offline", "connected", "2.4g", "5g", "2.4ghz", "5ghz", "unknown", "--", "-",
    "*", "?", "<incomplete>", "(incomplete)", "[ethernet]", "[ether]",
    # 繁中／簡中版 Windows 的 arp -a 類型欄
    "動態", "靜態", "动态", "静态",
}
_IFACE_RE = re.compile(r"^(en|eth|wlan|wlp|enp|eno|br|bridge|lo|utun|awdl|llw|ens|wl)\d*\S*$", re.I)


@dataclass
class Entry:
    """一筆從文字中解析出的裝置：IP、MAC（已正規化）與可能的主機名稱。"""

    ip: str
    mac: str
    hostname: str = ""
    line: str = ""
    kind: str = "網路"      # 「網路」或「藍牙」
    connection: str = ""    # 藍牙：已連線／未連線／未知


def normalize_mac(raw):
    """將各種寫法的 MAC 轉成大寫冒號格式 AA:BB:CC:DD:EE:FF；無法辨識時回傳 None。"""
    s = raw.strip()
    if ":" in s:
        parts = s.split(":")
    elif "-" in s:
        parts = s.split("-")
    elif "." in s:
        h = s.replace(".", "")
        parts = [h[i:i + 2] for i in range(0, len(h), 2)]
    else:
        parts = [s[i:i + 2] for i in range(0, len(s), 2)]
    if len(parts) != 6:
        return None
    try:
        octets = [int(p, 16) for p in parts]
    except ValueError:
        return None
    if any(o > 255 for o in octets):
        return None
    return ":".join(f"{o:02X}" for o in octets)


def is_skippable_mac(mac):
    """廣播、群播與全零位址不是實體裝置。"""
    first = int(mac[:2], 16)
    return mac in ("FF:FF:FF:FF:FF:FF", "00:00:00:00:00:00") or bool(first & 0x01)


def is_skippable_ip(ip):
    """群播、廣播、0.x 與 127.x 不是家中裝置（子網路廣播已由 FF:FF... 的 MAC 排除）。"""
    first = int(ip.split(".")[0])
    return first >= 224 or first in (0, 127)


def _guess_hostname(line, ip, mac_raw):
    m = NAMED_RE.match(line)
    if m:
        name = m.group(1)
        return "" if name == "?" else name
    rest = line.replace(ip, " ").replace(mac_raw, " ")
    for token in re.split(r"[\s,;|\t]+", rest):
        t = token.strip("()[]<>\"'")
        if not t or t.lower() in _NOISE or _IFACE_RE.match(t):
            continue
        if not re.search(r"[A-Za-z\u4e00-\u9fff]", t):
            continue
        if re.fullmatch(r"0x[0-9a-f]+", t, re.I):
            continue
        # 時間、日期、租約長度之類
        if re.fullmatch(r"[\d:/-]+[a-zA-Z]{0,3}", t):
            continue
        return t
    return ""


def parse_text(text):
    """從任意文字中找出同一行出現的 IP 與 MAC，回傳 Entry 清單（相同 IP＋MAC 只留一筆）。"""
    entries = []
    seen = set()
    for line in text.splitlines():
        ip_m = IPV4_RE.search(line)
        mac_m = MAC_RE.search(line)
        if not ip_m or not mac_m:
            continue
        mac = normalize_mac(mac_m.group(1))
        ip = ip_m.group(1)
        if mac is None or is_skippable_mac(mac) or is_skippable_ip(ip):
            continue
        # Windows 的「Interface: 192.168.1.10 --- 0x5」那行沒有 MAC，已在上面排除
        if (ip, mac) in seen:
            continue
        seen.add((ip, mac))
        entries.append(Entry(ip=ip, mac=mac, hostname=_guess_hostname(line, ip, mac_m.group(1)), line=line.strip()))
    return entries
