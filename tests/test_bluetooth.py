import contextlib
import io
import json
import pathlib
import unittest
from unittest import mock

from appliance_mapper import bluetooth
from appliance_mapper.bluetooth import (
    CONNECTED, NOT_CONNECTED, UNKNOWN, parse_bluetooth_text, parse_bluetoothctl, read_local_bluetooth,
)
from appliance_mapper.cli import main
from appliance_mapper.identify import PHILIPS_PURIFIER, LG_STYLER, identify

SAMPLES = pathlib.Path(__file__).parent / "samples"


def load(name):
    return (SAMPLES / name).read_text(encoding="utf-8")


class ParseBluetoothTest(unittest.TestCase):
    def test_windows_groups_services_by_address(self):
        entries = parse_bluetooth_text(load("bt_windows.json"))
        got = [(e.mac, e.hostname, e.connection, e.kind) for e in entries]
        self.assertEqual(got, [
            ("38:18:4C:00:00:01", "WH-1000XM4", CONNECTED, "藍牙"),
            ("04:78:63:00:00:02", "Philips Air Purifier", NOT_CONNECTED, "藍牙"),
            ("D2:0A:11:00:00:03", "MX Master 3", UNKNOWN, "藍牙"),
        ])

    def test_windows_single_object(self):
        one = json.dumps({"FriendlyName": "X", "InstanceId": "BTHLE\\\\DEV_001122334455\\\\1", "Connected": True})
        entries = parse_bluetooth_text(one)
        self.assertEqual([(e.mac, e.connection) for e in entries], [("00:11:22:33:44:55", CONNECTED)])

    def test_macos(self):
        entries = parse_bluetooth_text(load("bt_macos.json"))
        self.assertEqual([(e.hostname, e.connection) for e in entries],
                         [("AirPods Pro", CONNECTED), ("LG Styler", NOT_CONNECTED)])

    def test_bluetoothctl(self):
        entries = parse_bluetoothctl(load("bt_bluetoothctl.txt"), CONNECTED)
        self.assertEqual([e.hostname for e in entries], ["WH-1000XM4", "LG Styler"])

    def test_identify_uses_name_and_oui(self):
        entries = parse_bluetooth_text(load("bt_macos.json"))
        r = identify(entries[1])
        self.assertEqual(r.candidates[0], LG_STYLER)
        self.assertEqual(r.confidence, "高")
        r = identify(parse_bluetooth_text(load("bt_windows.json"))[1])
        self.assertEqual(r.candidates[0], PHILIPS_PURIFIER)

    def test_ble_random_address(self):
        r = identify(parse_bluetooth_text(load("bt_windows.json"))[2])
        self.assertEqual(r.vendor, "（隨機位址）")

    def test_linux_local_read(self):
        outputs = {
            ("bluetoothctl", "devices", "Connected"): "Device 38:18:4C:00:00:01 WH-1000XM4\n",
            ("bluetoothctl", "devices"): load("bt_bluetoothctl.txt"),
        }
        with mock.patch.object(bluetooth, "_run", side_effect=lambda cmd: outputs[tuple(cmd)]):
            entries, err = read_local_bluetooth("Linux")
        self.assertEqual(err, "")
        self.assertEqual([(e.hostname, e.connection) for e in entries],
                         [("WH-1000XM4", CONNECTED), ("LG Styler", NOT_CONNECTED)])

    def test_missing_tool(self):
        with mock.patch.object(bluetooth, "_run", return_value=None):
            entries, err = read_local_bluetooth("Windows")
        self.assertEqual(entries, [])
        self.assertIn("PowerShell", err)


class BluetoothCliTest(unittest.TestCase):
    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = main(list(args))
        return code, out.getvalue()

    def test_bluetooth_only_table(self):
        code, out = self.run_cli("--bluetooth-file", str(SAMPLES / "bt_windows.json"))
        self.assertEqual(code, 0)
        self.assertIn("【藍牙裝置】", out)
        self.assertIn("共 3 台已配對裝置，其中 1 台目前已連線", out)
        # 已連線的排第一
        self.assertLess(out.index("WH-1000XM4"), out.index("Philips Air Purifier"))

    def test_network_and_bluetooth_json(self):
        _, out = self.run_cli(str(SAMPLES / "windows_arp.txt"),
                              "--bluetooth-file", str(SAMPLES / "bt_macos.json"), "--format", "json")
        data = json.loads(out)
        kinds = [d["類型"] for d in data]
        self.assertEqual(kinds.count("網路"), 7)
        self.assertEqual(kinds.count("藍牙"), 2)
        bt = [d for d in data if d["類型"] == "藍牙"]
        self.assertEqual(bt[0]["連線狀態"], CONNECTED)
        self.assertEqual(bt[0]["IP"], "")


if __name__ == "__main__":
    unittest.main()
