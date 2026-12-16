import unittest

from appliance_mapper.identify import (
    BENQ_TV, CHT_MOD, CHT_MODEM, LG_STYLER, LG_VACUUM, PANASONIC_AC, PHILIPS_PURIFIER, WIFI_ROUTER,
    identify, identify_all, is_random_mac,
)
from appliance_mapper.oui_data import OUI_TABLE
from appliance_mapper.parser import Entry


def entry(mac, ip="192.168.1.50", hostname=""):
    return Entry(ip=ip, mac=mac, hostname=hostname)


class OuiTableTest(unittest.TestCase):
    def test_keys_are_six_hex_digits(self):
        for oui in OUI_TABLE:
            self.assertRegex(oui, r"^[0-9A-F]{6}$")

    def test_known_vendors_present(self):
        self.assertEqual(OUI_TABLE["1CE192"][0], "benq")      # Qisda
        self.assertEqual(OUI_TABLE["001EB2"][0], "lg")        # LG Innotek
        self.assertEqual(OUI_TABLE["000AEB"][0], "router")    # TP-Link


class IdentifyTest(unittest.TestCase):
    def test_lg_without_hostname_lists_both(self):
        r = identify(entry("00:1E:B2:AA:BB:01"))
        self.assertEqual(r.vendor, "LG")
        self.assertEqual(r.candidates, [LG_VACUUM, LG_STYLER])
        self.assertEqual(r.confidence, "中")

    def test_lg_hostname_narrows(self):
        r = identify(entry("00:1E:B2:AA:BB:01", hostname="LG_Styler"))
        self.assertEqual(r.candidates[0], LG_STYLER)
        self.assertEqual(r.confidence, "高")

    def test_benq(self):
        self.assertEqual(identify(entry("1C:E1:92:11:22:33")).candidates, [BENQ_TV])

    def test_panasonic(self):
        self.assertEqual(identify(entry("00:12:67:77:88:99")).candidates, [PANASONIC_AC])

    def test_wifi_module_with_philips_hostname(self):
        r = identify(entry("04:78:63:44:55:66", hostname="PhilipsAC3858"))
        self.assertEqual(r.candidates[0], PHILIPS_PURIFIER)
        self.assertEqual(r.confidence, "高")

    def test_router_gateway(self):
        r = identify(entry("00:0A:EB:12:34:56", ip="192.168.1.1"), gateway_ips={"192.168.1.1"})
        self.assertEqual(r.candidates, [WIFI_ROUTER])
        self.assertEqual(r.confidence, "高")

    def test_cht_modem_gateway(self):
        r = identify(entry("A4:97:33:00:00:01", ip="192.168.1.1"), gateway_ips={"192.168.1.1"})
        self.assertEqual(r.candidates, [CHT_MODEM, WIFI_ROUTER])
        self.assertEqual(r.confidence, "高")

    def test_cht_modem_not_gateway(self):
        r = identify(entry("A4:97:33:00:00:01", ip="192.168.1.8"))
        self.assertEqual(r.candidates, [CHT_MODEM, WIFI_ROUTER])
        self.assertEqual(r.confidence, "中")

    def test_cht_hostname_hint(self):
        r = identify(entry("00:AA:BB:00:00:01", hostname="HiNet-Modem"))
        self.assertEqual(r.candidates, [CHT_MODEM])

    def test_asus_repeater(self):
        r = identify(entry("04:D9:F5:00:00:01", ip="192.168.1.120"))
        self.assertEqual(r.candidates, [WIFI_ROUTER])
        self.assertEqual(r.confidence, "中")
        r = identify(entry("04:D9:F5:00:00:01", ip="192.168.1.120", hostname="RP-AX58"))
        self.assertEqual(r.confidence, "高")

    def test_shared_mac_note(self):
        results = identify_all([entry("04:D9:F5:00:00:01", ip="10.0.0.20"),
                                entry("04:D9:F5:00:00:01", ip="10.0.0.21")])
        self.assertTrue(all("共用此 MAC" in r.note for r in results))

    def test_mod_hostname_hint(self):
        r = identify(entry("00:AA:BB:00:00:01", hostname="CHT-MOD-STB"))
        self.assertEqual(r.candidates[0], CHT_MOD)
        r = identify(entry("00:AA:BB:00:00:01", hostname="Modem-Room"))
        self.assertNotIn(CHT_MOD, r.candidates)

    def test_unknown_gateway_gets_router(self):
        r = identify(entry("00:AA:BB:00:00:01", ip="192.168.1.1"), gateway_ips={"192.168.1.1"})
        self.assertEqual(r.candidates, [WIFI_ROUTER])
        self.assertEqual(r.confidence, "中")

    def test_random_mac(self):
        self.assertTrue(is_random_mac("DA:A1:19:01:02:03"))
        self.assertFalse(is_random_mac("00:1E:B2:AA:BB:01"))
        r = identify(entry("DA:A1:19:01:02:03"))
        self.assertEqual(r.vendor, "（隨機 MAC）")
        self.assertEqual(r.candidates, [])

    def test_unknown_vendor(self):
        r = identify(entry("00:AA:BB:00:00:01"))
        self.assertEqual(r.vendor, "（不在內建對照表）")
        self.assertEqual(r.candidates, [])

    def test_lg_mobile_not_appliance(self):
        r = identify(entry("00:1C:62:00:00:01"))
        self.assertEqual(r.candidates, [])

    def test_user_label_wins(self):
        r = identify(entry("00:AA:BB:00:00:01"), labels={"00:AA:BB:00:00:01": "客廳冷氣"})
        self.assertEqual(r.candidates[0], "客廳冷氣")
        self.assertEqual(r.confidence, "高")

    def test_identify_all_guesses_gateway(self):
        results = identify_all([entry("00:AA:BB:00:00:01", ip="10.0.0.1"),
                                entry("00:AA:BB:00:00:02", ip="10.0.0.7")])
        self.assertEqual(results[0].candidates, [WIFI_ROUTER])
        self.assertEqual(results[1].candidates, [])

    def test_to_dict_keys(self):
        d = identify(entry("1C:E1:92:11:22:33")).to_dict()
        self.assertEqual(list(d), ["類型", "連線狀態", "IP", "MAC", "主機名稱", "製造商", "可能家電", "可信度", "備註"])


if __name__ == "__main__":
    unittest.main()
