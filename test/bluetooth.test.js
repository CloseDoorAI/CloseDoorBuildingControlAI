'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BluetoothMonitor, parseBluetoothJson } = require('../src/bluetooth');
const { Hub } = require('../src/hub');

// 依實際筆電上讀到的結果（同名多個節點、喇叭沒有電量）
const SAMPLE = JSON.stringify([
  { name: 'G913 KEYBOARD', connected: false, battery: 100 },
  { name: 'MX Master 3S', connected: true, battery: 65 },
  { name: 'MX Master 3S', connected: null, battery: null },
  { name: 'UE Boom', connected: false, battery: null },
  { name: 'Microsoft Bluetooth Enumerator', connected: null, battery: null },
]);

test('解析 PowerShell 輸出並合併同名節點', () => {
  const list = parseBluetoothJson(SAMPLE);
  const mx = list.find((d) => d.name === 'MX Master 3S');
  assert.deepEqual(mx, { name: 'MX Master 3S', connected: true, battery: 65 });
  assert.equal(list.find((d) => d.name === 'UE Boom').battery, null);
  assert.deepEqual(parseBluetoothJson('not json'), []);
  assert.equal(parseBluetoothJson(JSON.stringify({ name: 'Solo', connected: true, battery: 5 })).length, 1, '單一物件也能解析');
});

test('非 Windows 不執行指令；Windows 用 powershell 唯讀查詢', async () => {
  const calls = [];
  const exec = async (cmd, args) => { calls.push([cmd, args]); return { ok: true, stdout: SAMPLE }; };
  const linux = new BluetoothMonitor({ exec, platform: 'linux' });
  await linux.checkOnce();
  assert.equal(calls.length, 0);
  assert.equal(linux.lookup('G913'), null);

  const win = new BluetoothMonitor({ exec, platform: 'win32', now: () => new Date('2026-12-16T00:00:00Z') });
  await win.checkOnce();
  assert.equal(calls[0][0], 'powershell.exe');
  const script = calls[0][1].at(-1);
  assert.match(script, /Get-PnpDevice -Class Bluetooth/);
  assert.doesNotMatch(script, /Set-|Enable-|Disable-|Remove-/, '只讀不改');
  assert.equal(win.lookup('g913').battery, 100, '名稱比對不分大小寫、部分符合');
});

test('藍牙卡片：有實測時用實測值，沒有時標為模擬', async () => {
  const hub = new Hub([
    { id: 'kb', name: 'G913 鍵盤', driver: 'bluetooth', options: { kind: 'keyboard', match: 'G913' } },
    { id: 'spk', name: 'UE Boom 喇叭', driver: 'bluetooth', options: { kind: 'speaker', match: 'UE Boom' } },
  ]);
  let kb = await hub.getDeviceSnapshot('kb');
  assert.equal(kb.simulated, true);
  assert.equal(kb.state.live, false);
  assert.equal(kb.categoryLabel, '電腦周邊');

  const mon = new BluetoothMonitor({ exec: async () => ({ ok: true, stdout: SAMPLE }), platform: 'win32' });
  await mon.checkOnce();
  hub.attachBluetooth(mon);
  kb = await hub.getDeviceSnapshot('kb');
  assert.equal(kb.simulated, false);
  assert.equal(kb.state.connected, false);
  assert.equal(kb.state.online, false, '未連線的卡片顯示為離線');
  assert.equal(kb.state.battery, 100);
  const spk = await hub.getDeviceSnapshot('spk');
  assert.equal(spk.categoryLabel, '影音');
  assert.equal(spk.state.battery, null);
});

test('只查面板上有的裝置，名稱中的單引號會被跳脫，逾時有寫錯誤', async () => {
  const hub = new Hub([
    { id: 'kb', name: 'G913 鍵盤', driver: 'bluetooth', options: { kind: 'keyboard', match: 'G913' } },
    { id: 'x', name: "Bob's 喇叭", driver: 'bluetooth', options: { kind: 'speaker', match: "Bob's" } },
  ]);
  let script = '';
  let timeout = 0;
  const mon = new BluetoothMonitor({
    platform: 'win32',
    exec: async (cmd, args, t) => { script = args.at(-1); timeout = t; return { ok: false, stdout: '' }; },
  });
  hub.attachBluetooth(mon);
  assert.deepEqual(mon.matches, ['G913', "Bob's"]);
  const errors = [];
  const orig = console.error;
  console.error = (msg) => errors.push(msg);
  try {
    await mon.checkOnce();
  } finally {
    console.error = orig;
  }
  assert.match(script, /\$m = @\('G913', 'Bob''s'\)/);
  assert.equal(timeout, 60000);
  assert.equal(errors.length, 1);
  assert.equal(mon.available, false);
});

test('藍牙未連線但 USB 有線連線時，面板算已連線並標示連線方式', async () => {
  const { BluetoothMonitor, parseBluetoothJson } = require('../src/bluetooth');
  const out = JSON.stringify([
    { name: 'G913 KEYBOARD', connected: false, battery: 100 },
    { name: 'G913', connected: null, battery: null, usb: true },
  ]);
  assert.equal(parseBluetoothJson(out).find((d) => d.name === 'G913').usb, true);
  const mon = new BluetoothMonitor({ matches: ['G913'], platform: 'win32', exec: async () => ({ ok: true, stdout: out }) });
  await mon.checkOnce();
  const live = mon.lookup('G913');
  assert.equal(live.connected, true);
  assert.equal(live.via, 'USB 有線');
  assert.equal(live.battery, 100);
});

test("產生的 PowerShell 腳本：ConvertTo-Json 的 -InputObject 要用括號包住加法", () => {
  const { buildScript } = require('../src/bluetooth');
  const script = buildScript(['G913']);
  assert.match(script, /ConvertTo-Json -InputObject \(@\(\$list\) \+ @\(\$usbList\)\) -Compress/);
});
