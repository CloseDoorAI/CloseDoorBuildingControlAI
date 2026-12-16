"""從 IEEE 官方 oui.txt 產生 appliance_mapper/oui_data.py。

只挑出與本專案家電有關的製造商，避免把整份三萬多筆的清單塞進專案。

用法：
    python tools/build_oui_table.py 路徑/oui.txt > appliance_mapper/oui_data.py
    python tools/build_oui_table.py 路徑/index.json > appliance_mapper/oui_data.py

來源可以是 IEEE 的 oui.txt（https://standards-oui.ieee.org/oui/oui.txt），
或 npm 套件 oui-data 的 index.json（同樣整理自 IEEE，{"AABBCC": "廠商名稱\n地址…"}）。
"""

import json

import re
import sys

# (廠商代號, IEEE 組織名稱的正規表示式)。順序有意義：先比對到者優先。
RULES = [
    ("lg_mobile", r"^LG Electronics \(Mobile Communications\)"),
    ("lg", r"^LG (ELECTRONICS|Electronics|Innotek)"),
    ("benq", r"^(BenQ|Qisda)"),
    ("philips_home", r"^(Versuni|Philips$|Philips Electronics Nederland|Philips Consumer|N\.V\. PHILIPS INDUSTRIAL)"),
    ("philips_lighting", r"^Philips Lighting"),
    ("panasonic", r"^(Panasonic (Appliances|Taiwan|Corporation$|Corporation AVC|Corporation of North|Electric Works|Entertainment|Connect|Europe|Industrial Devices|India|do Brasil|Communications)|PANASONIC TECHNOLOGIES)"),
    ("espressif", r"^Espressif"),
    ("mxchip", r"MXCHIP"),
    ("wnc", r"^(Wistron Neweb|WNC Corporation)"),
    ("isp_modem", r"^(ASKEY|Arcadyan|Sercomm Corporation)"),
    ("router", r"^(TP-LINK|TP-Link|MERCUSYS|NETGEAR|D-Link|D-LINK|Zyxel|Tenda|Ubiquiti|Synology|Asus Network)"),
    ("asus", r"^ASUSTek"),
]

LINE = re.compile(r"^([0-9A-F]{2})-([0-9A-F]{2})-([0-9A-F]{2})\s+\(hex\)\s+(.+?)\s*$")


def read_registry(path):
    """產生 (OUI, 組織名稱)；支援 IEEE oui.txt 與 oui-data 的 index.json。"""
    with open(path, encoding="utf-8", errors="replace") as fh:
        if path.lower().endswith(".json"):
            for oui, text in json.load(fh).items():
                if re.fullmatch(r"[0-9A-Fa-f]{6}", oui):
                    yield oui.upper(), text.split("\n", 1)[0].strip()
            return
        for line in fh:
            m = LINE.match(line)
            if m:
                yield "".join(m.group(1, 2, 3)), m.group(4)


def main(path):
    compiled = [(key, re.compile(pat)) for key, pat in RULES]
    table = {}
    for oui, org in read_registry(path):
        for key, rx in compiled:
            if rx.search(org):
                table[oui] = (key, org)
                break
    out = sys.stdout
    out.write('"""本檔由 tools/build_oui_table.py 從 IEEE OUI 清單自動產生，請勿手動修改。"""\n\n')
    out.write("# OUI（MAC 前 6 碼）-> (廠商代號, IEEE 登記名稱)\n")
    out.write("OUI_TABLE = {\n")
    for oui in sorted(table):
        key, org = table[oui]
        out.write(f"    {oui!r}: ({key!r}, {org!r}),\n")
    out.write("}\n")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
