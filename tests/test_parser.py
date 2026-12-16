import pathlib
import unittest

from appliance_mapper.parser import normalize_mac, parse_text

SAMPLES = pathlib.Path(__file__).parent / "samples"


def load(name):
    return (SAMPLES / name).read_text(encoding="utf-8")


class NormalizeMacTest(unittest.TestCase):
    def test_formats(self):
        expected = "00:1E:B2:AA:BB:01"
        for raw in ["00:1e:b2:aa:bb:01", "00-1E-B2-AA-BB-01", "0:1e:b2:aa:bb:1",
                    "001e.b2aa.bb01", "001EB2AABB01"]:
            with self.subTest(raw=raw):
                self.assertEqual(normalize_mac(raw), expected)

    def test_invalid(self):
        self.assertIsNone(normalize_mac("00:11:22:33:44"))
        self.assertIsNone(normalize_mac("zz:11:22:33:44:55"))


class ParseTextTest(unittest.TestCase):
    def test_windows(self):
        entries = parse_text(load("windows_arp.txt"))
        self.assertEqual([e.ip for e in entries], [
            "192.168.1.1", "192.168.1.20", "192.168.1.21", "192.168.1.30",
            "192.168.1.40", "192.168.1.50", "192.168.1.60",
        ])
        # 介面那行、廣播與群播都不應出現
        self.assertNotIn("192.168.1.100", [e.ip for e in entries])
        self.assertTrue(all(e.hostname == "" for e in entries))

    def test_windows_traditional_chinese(self):
        entries = parse_text(load("windows_arp_zh_tw.txt"))
        self.assertEqual([(e.ip, e.hostname) for e in entries],
                         [("192.168.1.1", ""), ("192.168.1.30", "")])

    def test_macos(self):
        entries = parse_text(load("mac_arp.txt"))
        self.assertEqual([(e.ip, e.mac, e.hostname) for e in entries], [
            ("192.168.50.1", "04:D9:F5:0A:0B:0C", "router.asus.com"),
            ("192.168.50.23", "00:1E:B2:AA:BB:01", ""),
            ("192.168.50.24", "00:51:ED:AA:BB:02", "lg-styler.local"),
            ("192.168.50.30", "1C:E1:92:11:22:33", ""),
        ])

    def test_linux_arp_and_ip_neigh(self):
        entries = parse_text(load("linux_arp.txt"))
        self.assertEqual([(e.ip, e.mac) for e in entries], [
            ("10.0.0.1", "00:0A:EB:12:34:56"),
            ("10.0.0.42", "04:78:63:44:55:66"),
            ("10.0.0.50", "00:12:67:77:88:99"),
        ])
        self.assertEqual(entries[1].hostname, "")
        self.assertEqual(entries[2].hostname, "")

    def test_dhcp_list(self):
        entries = parse_text(load("dhcp_list.txt"))
        self.assertEqual([e.hostname for e in entries], [
            "LG_Styler", "CordZero-A9", "BenQ-TV", "PhilipsAC3858", "Panasonic-AC", "My-iPhone",
        ])
        self.assertEqual(entries[2].mac, "1C:E1:92:11:22:33")

    def test_duplicate_line_kept_once(self):
        text = "192.168.1.5 aa-bb-cc-00-11-22 dynamic\n192.168.1.5 aa-bb-cc-00-11-22 dynamic\n"
        self.assertEqual(len(parse_text(text)), 1)

    def test_shared_mac_different_ips_kept(self):
        # 中繼器代轉時，多個 IP 會共用同一個 MAC，兩筆都要保留
        text = "192.168.1.5 aa-bb-cc-00-11-22 dynamic\n192.168.1.6 aa-bb-cc-00-11-22 dynamic\n"
        self.assertEqual([e.ip for e in parse_text(text)], ["192.168.1.5", "192.168.1.6"])

    def test_empty(self):
        self.assertEqual(parse_text("no devices here"), [])


if __name__ == "__main__":
    unittest.main()
