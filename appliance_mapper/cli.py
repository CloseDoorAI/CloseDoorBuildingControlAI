"""命令列介面：輸出繁體中文表格或 JSON。"""

import argparse
import json
import locale
import subprocess
import sys
import unicodedata

from .bluetooth import CONNECTED, parse_bluetooth_text, read_local_bluetooth
from .identify import identify_all
from .parser import normalize_mac, parse_text

COLUMNS = [("IP", "ip"), ("MAC", "mac"), ("主機名稱", "hostname"), ("製造商", "vendor"),
           ("可能家電", "candidates"), ("可信度", "confidence")]
BT_COLUMNS = [("名稱", "hostname"), ("藍牙位址", "mac"), ("連線狀態", "connection"), ("製造商", "vendor"),
              ("可能家電", "candidates"), ("可信度", "confidence")]


def display_width(text):
    """中日韓全形字元佔兩格，讓表格在終端機對齊。"""
    return sum(2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1 for ch in text)


def pad(text, width):
    return text + " " * (width - display_width(text))


def _cell(result, attr):
    value = getattr(result, attr)
    if isinstance(value, list):
        return "、".join(value) if value else "-"
    return value or "-"


def _grid(results, columns):
    rows = [[_cell(r, attr) for _, attr in columns] for r in results]
    headers = [h for h, _ in columns]
    widths = [max(display_width(x) for x in col) for col in zip(headers, *rows)]
    sep = "  "
    lines = [sep.join(pad(h, w) for h, w in zip(headers, widths)).rstrip(),
             sep.join("-" * w for w in widths)]
    for row in rows:
        lines.append(sep.join(pad(c, w) for c, w in zip(row, widths)).rstrip())
    return lines


def _notes(results, label):
    notes = [(label(r), r.note) for r in results if r.note]
    if not notes:
        return []
    return ["", "備註："] + [f"  {key}：{note}" for key, note in notes]


def render_table(results, show_notes=True, bluetooth_requested=False):
    net = [r for r in results if r.kind == "網路"]
    bt = [r for r in results if r.kind == "藍牙"]
    lines = []
    if net:
        lines += _grid(net, COLUMNS)
        if show_notes:
            lines += _notes(net, lambda r: r.ip)
        found = sum(1 for r in net if r.candidates)
        lines += ["", f"網路：共 {len(net)} 台裝置，其中 {found} 台可能是目標家電或 WiFi 機。"]
    elif not bluetooth_requested:
        return "找不到任何 IP 與 MAC 配對，請確認輸入是 arp -a 或 DHCP 清單的文字。"
    if bluetooth_requested:
        if lines:
            lines.append("")
        lines.append("【藍牙裝置】")
        if bt:
            lines += _grid(bt, BT_COLUMNS)
            if show_notes:
                lines += _notes(bt, lambda r: r.hostname or r.mac)
            connected = sum(1 for r in bt if r.connection == CONNECTED)
            lines += ["", f"藍牙：共 {len(bt)} 台已配對裝置，其中 {connected} 台目前已連線。"]
        else:
            lines.append("沒有找到已配對的藍牙裝置。")
    return "\n".join(lines)


def render_json(results):
    return json.dumps([r.to_dict() for r in results], ensure_ascii=False, indent=2)


def load_labels(path):
    """讀取自訂標籤檔：每行「MAC,名稱」，# 開頭為註解。"""
    labels = {}
    with open(path, encoding="utf-8-sig") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            mac_text, _, name = line.partition(",")
            mac = normalize_mac(mac_text)
            if mac and name.strip():
                labels[mac] = name.strip()
    return labels


def read_text_file(path):
    with open(path, "rb") as fh:
        data = fh.read()
    for enc in ("utf-8-sig", "utf-16", locale.getpreferredencoding(False), "cp950"):
        try:
            text = data.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
        if "\x00" not in text:
            return text
    return data.decode("utf-8", errors="replace")


def run_arp():
    """執行本機的 arp -a（只讀取 ARP 快取，不修改任何設定）。"""
    try:
        proc = subprocess.run(["arp", "-a"], capture_output=True, check=False, timeout=30)
    except (OSError, subprocess.TimeoutExpired) as exc:
        print(f"無法執行 arp -a：{exc}", file=sys.stderr)
        return ""
    data = proc.stdout
    for enc in ("utf-8", locale.getpreferredencoding(False), "cp950"):
        try:
            return data.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return data.decode("utf-8", errors="replace")


def build_parser():
    p = argparse.ArgumentParser(
        prog="python -m appliance_mapper",
        description="解析 arp -a 或路由器 DHCP 清單，辨識家中的智慧家電。只讀取，不修改網路設定。",
    )
    p.add_argument("files", nargs="*", help="arp -a 輸出或 DHCP 清單的文字檔；省略時從標準輸入讀取")
    p.add_argument("--run-arp", action="store_true", help="直接執行本機的 arp -a 並解析結果")
    p.add_argument("--bluetooth", action="store_true",
                   help="一併列出本機已配對／已連線的藍牙裝置（只讀取，不配對也不連線）")
    p.add_argument("--bluetooth-file", action="append", default=[], metavar="檔案",
                   help="讀取先存好的藍牙清單（Windows PowerShell JSON、macOS system_profiler JSON 或 bluetoothctl 輸出）")
    p.add_argument("--format", choices=["table", "json", "both"], default="table", help="輸出格式（預設 table）")
    p.add_argument("--json-out", metavar="檔案", help="另外把 JSON 結果寫入此檔案")
    p.add_argument("--labels", metavar="檔案", help="自訂標籤檔，每行「MAC,名稱」")
    p.add_argument("--gateway", action="append", default=None, metavar="IP",
                   help="指定預設閘道 IP（可重複）；省略時以 .1 或 .254 結尾的位址推測")
    p.add_argument("--only-matches", action="store_true", help="只列出可能是目標家電的裝置")
    return p


def main(argv=None):
    args = build_parser().parse_args(argv)
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8")
        except (OSError, ValueError):
            pass

    bluetooth_requested = args.bluetooth or bool(args.bluetooth_file)
    bt_entries = []
    if args.bluetooth:
        found, error = read_local_bluetooth()
        if error:
            print(error, file=sys.stderr)
        bt_entries += found
    for path in args.bluetooth_file:
        try:
            bt_entries += parse_bluetooth_text(read_text_file(path))
        except ValueError as exc:
            print(f"無法解析藍牙清單 {path}：{exc}", file=sys.stderr)
    # 已連線的排前面
    bt_entries.sort(key=lambda e: e.connection != CONNECTED)

    texts = []
    if args.run_arp:
        texts.append(run_arp())
    for path in args.files:
        texts.append(read_text_file(path))
    if not texts and not bluetooth_requested:
        if sys.stdin.isatty():
            print("請提供檔案、使用 --run-arp 或 --bluetooth，或把 arp -a 的輸出用管線傳入。", file=sys.stderr)
            return 2
        texts.append(sys.stdin.read())

    entries = parse_text("\n".join(texts)) + bt_entries
    labels = load_labels(args.labels) if args.labels else None
    gateways = set(args.gateway) if args.gateway else None
    results = identify_all(entries, labels=labels, gateway_ips=gateways)
    if args.only_matches:
        results = [r for r in results if r.candidates]

    if args.format in ("table", "both"):
        print(render_table(results, bluetooth_requested=bluetooth_requested))
    if args.format == "both":
        print()
    if args.format in ("json", "both"):
        print(render_json(results))
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as fh:
            fh.write(render_json(results) + "\n")
    return 0
