'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { UpnpInfoMonitor, parseDescription } = require('../src/upnp-info');
const { Hub } = require('../src/hub');

const XML = '<root><device><friendlyName>WX3400-T0</friendlyName><manufacturer>ZYXEL</manufacturer>'
  + '<modelDescription>Dual-Band Wireless AX6000 Gigabit Extender</modelDescription><modelName>WX3400-T0</modelName>'
  + '<modelNumber>1.0</modelNumber><serialNumber>S64DD68865BF5</serialNumber></device></root>';

test('解析 UPnP 描述檔：型號、序號、說明；缺的欄位為 null', () => {
  const info = parseDescription(XML);
  assert.equal(info.modelName, 'WX3400-T0');
  assert.equal(info.serialNumber, 'S64DD68865BF5');
  assert.equal(parseDescription('<root/>').serialNumber, null);
});

test('分享器卡片：有描述檔時為實測、只顯示資訊且不能控制；讀取失敗保留上次結果', async () => {
  let fail = false;
  const monitor = new UpnpInfoMonitor({ getFn: async () => { if (fail) throw new Error('逾時'); return XML; }, log: { error() {} } });
  const hub = new Hub([{ id: 'r', name: '分享器', driver: 'mock:wifi-router', address: '10.0.0.1', mac: '64:dd:68:86:5b:f5', options: { upnpUrl: 'http://10.0.0.1:38400/description.xml' } }]);
  hub.attachUpnpInfo(monitor);
  assert.equal((await hub.getDeviceSnapshot('r')).simulated, true);
  assert.ok((await hub.getDeviceSnapshot('r')).controls.length > 0, '沒有實測時維持原本的模擬卡');
  await monitor.checkOnce();
  const live = await hub.getDeviceSnapshot('r');
  assert.equal(live.simulated, false);
  assert.equal(live.readOnly, true);
  // 使用者要求：實測時是純資訊卡，不顯示控制項與需要登入才有的空白欄位
  assert.equal(live.controls.length, 0);
  assert.deepEqual(live.status.map((f) => f.key), ['modelName', 'serialNumber', 'macAddress', 'modelDescription']);
  assert.equal(live.state.macAddress, '64:DD:68:86:5B:F5');
  assert.equal(live.state.serialNumber, 'S64DD68865BF5');
  assert.equal(live.state.clients, null, '沒有的資料不顯示假數字');
  await assert.rejects(() => hub.command('r', 'reboot'), /只能顯示資訊/);
  fail = true;
  await monitor.checkOnce();
  assert.equal((await hub.getDeviceSnapshot('r')).state.modelName, 'WX3400-T0');
});
