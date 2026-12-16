import contextlib
import io
import json
import pathlib
import tempfile
import unittest

from appliance_mapper.cli import display_width, main

SAMPLES = pathlib.Path(__file__).parent / "samples"


def run(*args):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = main(list(args))
    return code, out.getvalue()


class CliTest(unittest.TestCase):
    def test_table_output(self):
        code, out = run(str(SAMPLES / "windows_arp.txt"))
        self.assertEqual(code, 0)
        self.assertIn("可能家電", out)
        self.assertIn("BenQ 電視", out)
        self.assertIn("共 7 台裝置", out)

    def test_table_columns_align(self):
        _, out = run(str(SAMPLES / "dhcp_list.txt"))
        lines = out.splitlines()
        header, rule = lines[0], lines[1]
        # 分隔線的總寬度要等於表頭的顯示寬度（最後一欄已去尾端空白）
        self.assertLessEqual(display_width(header), len(rule))

    def test_json_output(self):
        code, out = run(str(SAMPLES / "dhcp_list.txt"), "--format", "json")
        data = json.loads(out)
        self.assertEqual(len(data), 6)
        self.assertEqual(data[0]["可能家電"][0], "LG 電子衣櫥")

    def test_only_matches_and_json_out(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "out.json"
            code, _ = run(str(SAMPLES / "dhcp_list.txt"), "--only-matches", "--json-out", str(path))
            data = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(code, 0)
        self.assertEqual(len(data), 5)  # 隨機 MAC 的手機被過濾

    def test_labels_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            labels = pathlib.Path(tmp) / "labels.csv"
            labels.write_text("# 我的家電\n00-12-67-77-88-99,主臥冷氣\n", encoding="utf-8")
            _, out = run(str(SAMPLES / "windows_arp.txt"), "--labels", str(labels), "--format", "json")
        data = {d["IP"]: d for d in json.loads(out)}
        self.assertEqual(data["192.168.1.50"]["可能家電"][0], "主臥冷氣")

    def test_explicit_gateway(self):
        _, out = run(str(SAMPLES / "linux_arp.txt"), "--gateway", "10.0.0.50", "--format", "json")
        data = {d["IP"]: d for d in json.loads(out)}
        self.assertEqual(data["10.0.0.50"]["可能家電"][0], "WiFi 機（無線路由器／分享器）")

    def test_big5_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "arp_big5.txt"
            path.write_bytes((SAMPLES / "windows_arp_zh_tw.txt").read_text(encoding="utf-8").encode("cp950"))
            _, out = run(str(path), "--format", "json")
        self.assertEqual(len(json.loads(out)), 2)

    def test_typical_home_network(self):
        _, out = run(str(SAMPLES / "windows_arp_home.txt"), "--format", "json")
        data = {d["IP"]: d["可能家電"] for d in json.loads(out)}
        self.assertEqual(data["192.168.1.1"], ["中華電信數據機（小烏龜）", "WiFi 機（無線路由器／分享器）"])  # Askey
        self.assertEqual(data["192.168.1.101"], ["LG 吸塵器", "LG 電子衣櫥"])
        self.assertEqual(data["192.168.1.105"], ["Panasonic 冷氣"])              # WNC 模組
        self.assertEqual(data["192.168.1.110"], ["WiFi 機（無線路由器／分享器）"])  # Zyxel
        self.assertEqual(data["192.168.1.113"][0], "Philips 空氣清淨機")          # MXCHIP
        self.assertEqual(data["192.168.1.111"], [])                              # 小米，不在清單
        self.assertEqual(data["192.168.1.114"], [])                              # 隨機 MAC

    def test_no_entries_message(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "empty.txt"
            path.write_text("nothing", encoding="utf-8")
            _, out = run(str(path))
        self.assertIn("找不到任何 IP 與 MAC 配對", out)


if __name__ == "__main__":
    unittest.main()
