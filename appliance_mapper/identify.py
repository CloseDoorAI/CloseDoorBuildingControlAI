"""依 OUI 與主機名稱推測製造商與可能的家電。"""

import re
from dataclasses import dataclass, field

from .oui_data import OUI_TABLE

# 目標家電名稱
LG_VACUUM = "LG 吸塵器"
LG_STYLER = "LG 電子衣櫥"
BENQ_TV = "BenQ 電視"
WIFI_ROUTER = "WiFi 機（無線分享器／中繼器）"
PHILIPS_PURIFIER = "Philips 空氣清淨機"
PANASONIC_AC = "Panasonic 冷氣"
CHT_MODEM = "中華電信數據機（小烏龜）"
CHT_MOD = "中華電信 MOD 機上盒（接 BenQ 電視）"

# 廠商代號 -> (顯示用製造商名稱, 可能家電, 可信度, 備註)
VENDORS = {
    "lg": ("LG", [LG_VACUUM, LG_STYLER], "中", "LG 的吸塵器與電子衣櫥用同一類 Wi-Fi 模組，需靠主機名稱或開關機比對區分"),
    "lg_mobile": ("LG（行動通訊）", [], "低", "此 OUI 多為 LG 手機，較不可能是家電"),
    "benq": ("BenQ／佳世達", [BENQ_TV], "高", ""),
    "philips_home": ("Philips／Versuni", [PHILIPS_PURIFIER], "中", "Philips 家電部門現為 Versuni"),
    "philips_lighting": ("Philips 照明（Signify）", [], "低", "多為 Hue 照明橋接器，不是空氣清淨機"),
    "panasonic": ("Panasonic", [PANASONIC_AC], "中", ""),
    "espressif": ("Espressif（Wi-Fi 模組）", [PHILIPS_PURIFIER, PANASONIC_AC], "低",
                  "許多家電內建 Espressif 模組，製造商不會顯示品牌，請用開關機比對確認"),
    "mxchip": ("MXCHIP 慶科（Wi-Fi 模組）", [PHILIPS_PURIFIER, PANASONIC_AC], "低",
               "Philips 空氣清淨機等家電常用此模組，請用開關機比對確認"),
    "wnc": ("WNC 啟碁（Wi-Fi 模組）", [PANASONIC_AC], "低",
            "Panasonic 冷氣的 Wi-Fi 轉接器常見此模組；同廠多台時更可能是各房間的冷氣"),
    "isp_modem": ("電信設備代工廠", [CHT_MODEM, WIFI_ROUTER], "中",
                  "中華電信數據機（小烏龜）多由 Askey、Arcadyan、Sercomm 代工"),
    "router": ("網通設備廠", [WIFI_ROUTER], "中", ""),
    "asus": ("ASUS 華碩", [WIFI_ROUTER], "中", "可能是 ASUS WiFi 中繼器；華碩也生產電腦與手機，若是筆電請忽略"),
}

# 主機名稱關鍵字 -> 家電（比對時不分大小寫）
HOSTNAME_HINTS = [
    (re.compile(r"styler|衣櫥", re.I), LG_STYLER),
    (re.compile(r"vacuum|cordzero|robot|吸塵", re.I), LG_VACUUM),
    (re.compile(r"benq|android.?tv|bravia|\btv\b|電視", re.I), BENQ_TV),
    (re.compile(r"philips|purifier|airpurifier|\bac\d{4}|清淨", re.I), PHILIPS_PURIFIER),
    (re.compile(r"panasonic|aircon|\baircond|冷氣|cz-?t", re.I), PANASONIC_AC),
    (re.compile(r"\bmod\b|mod-|\bstb\b|iptv|set.?top|機上盒", re.I), CHT_MOD),
    (re.compile(r"hinet|\bcht|chunghwa|中華電信|小烏龜|modem|數據機", re.I), CHT_MODEM),
    (re.compile(r"repeater|extender|\brp-|mesh|中繼|router|gateway|archer|deco|rt-|zyxel|tplink|tp-link|分享器|路由", re.I), WIFI_ROUTER),
]

CONFIDENCE_ORDER = {"高": 3, "中": 2, "低": 1, "": 0}


@dataclass
class Result:
    ip: str
    mac: str
    hostname: str
    vendor: str
    candidates: list = field(default_factory=list)
    confidence: str = ""
    note: str = ""
    kind: str = "網路"
    connection: str = ""

    def to_dict(self):
        return {
            "類型": self.kind,
            "連線狀態": self.connection,
            "IP": self.ip,
            "MAC": self.mac,
            "主機名稱": self.hostname,
            "製造商": self.vendor,
            "可能家電": self.candidates,
            "可信度": self.confidence,
            "備註": self.note,
        }


def oui_of(mac):
    return mac.replace(":", "")[:6].upper()


def is_random_mac(mac):
    """第一個位元組的第 2 個位元為 1 代表本機管理（隨機）位址，常見於手機的隱私 Wi-Fi 位址。"""
    return bool(int(mac[:2], 16) & 0x02)


def _merge(base, extra):
    out = list(base)
    for item in extra:
        if item not in out:
            out.append(item)
    return out


def identify(entry, labels=None, gateway_ips=()):
    """推測單一 Entry 的製造商與可能家電。labels 是使用者自訂的 {MAC: 名稱} 對照。"""
    labels = labels or {}
    hostname = entry.hostname
    key = OUI_TABLE.get(oui_of(entry.mac))
    notes = []

    if key:
        vkey, org = key
        vendor, candidates, confidence, note = VENDORS[vkey]
        candidates = list(candidates)
        if note:
            notes.append(note)
    elif is_random_mac(entry.mac) and entry.kind == "藍牙":
        vendor, candidates, confidence = "（隨機位址）", [], ""
        notes.append("藍牙低功耗裝置常用隨機位址，請看裝置名稱判斷")
    elif is_random_mac(entry.mac):
        vendor, candidates, confidence = "（隨機 MAC）", [], ""
        notes.append("隨機 MAC 多為手機、平板或電腦的隱私位址，家電通常不會使用")
    else:
        vendor, candidates, confidence = "（不在內建對照表）", [], ""

    hinted = [dev for rx, dev in HOSTNAME_HINTS if hostname and rx.search(hostname)]
    if hinted:
        # 主機名稱提示若與 OUI 推測一致則提高可信度，並把提示的家電排到最前面
        agree = [d for d in hinted if d in candidates]
        if agree:
            candidates = _merge(agree, candidates)
            confidence = "高"
        else:
            candidates = _merge(candidates, hinted)
            confidence = confidence or "低"
        notes.append(f"名稱「{hostname}」符合關鍵字")

    if entry.ip in gateway_ips and CHT_MODEM in candidates:
        candidates = _merge([CHT_MODEM], candidates)
        confidence = "高"
        notes.append("此 IP 可能是預設閘道，家中的閘道通常就是小烏龜")
    elif entry.ip in gateway_ips:
        already = WIFI_ROUTER in candidates
        candidates = _merge([WIFI_ROUTER], candidates)
        if already:
            confidence = "高"
        elif CONFIDENCE_ORDER[confidence] < CONFIDENCE_ORDER["中"]:
            confidence = "中"
        notes.append("此 IP 可能是預設閘道")

    label = labels.get(entry.mac)
    if label:
        candidates = _merge([label], candidates)
        confidence = "高"
        notes.insert(0, "使用者自訂標籤")

    return Result(
        ip=entry.ip,
        mac=entry.mac,
        hostname=hostname,
        vendor=vendor,
        candidates=candidates,
        confidence=confidence,
        note="；".join(notes),
        kind=entry.kind,
        connection=entry.connection,
    )


def guess_gateways(entries):
    """猜測預設閘道：同網段中結尾為 .1 或 .254 的位址。"""
    return {e.ip for e in entries if e.ip.endswith(".1") or e.ip.endswith(".254")}


def identify_all(entries, labels=None, gateway_ips=None):
    if gateway_ips is None:
        gateway_ips = guess_gateways(entries)
    results = [identify(e, labels=labels, gateway_ips=gateway_ips) for e in entries]
    # 中繼器常替後方裝置代轉 MAC，讓多個 IP 看起來共用中繼器的 MAC
    counts = {}
    for e in entries:
        if e.kind != "網路":
            continue
        counts[e.mac] = counts.get(e.mac, 0) + 1
    for r in results:
        if r.kind == "網路" and counts[r.mac] > 1:
            extra = f"{counts[r.mac]} 個 IP 共用此 MAC，可能是中繼器替後方裝置代轉"
            r.note = f"{r.note}；{extra}" if r.note else extra
    return results
