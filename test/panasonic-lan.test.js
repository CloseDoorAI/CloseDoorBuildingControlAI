'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const lan = require('../src/panasonic-lan');

test('框架：6 bytes，最後一個是前 5 bytes 的 XOR，讀取位元 bit7 = 0', () => {
  assert.equal(lan.buildFrame(0x04).toString('hex'), '060104ffff03');
  assert.equal(lan.buildFrame(0x00).toString('hex'), '060100ffff07');
  for (const code of Object.keys(lan.ITEMS)) assert.equal(lan.buildFrame(Number(code))[2] & 0x80, 0);
});

test('解析：值在第 3、4 byte；FFFF 代表不支援；室外溫度為有號數', () => {
  assert.deepEqual(lan.parseFrame(Buffer.from('060104001805'.slice(0, 12), 'hex')), { unsupported: false, value: 0x0018 });
  assert.equal(lan.parseFrame(Buffer.from('0601' + '04' + 'FFFF' + '00', 'hex')).unsupported, true);
  assert.equal(lan.convert(lan.ITEMS[0x21], 0xfe), -2);
  assert.equal(lan.convert(lan.ITEMS[0x04], 23), 23);
  assert.throws(() => lan.parseFrame(Buffer.alloc(5)), /6 bytes/);
});

test('SOAP 回應解析', () => {
  const xml = '<u:SetSaanetResponse><RetSaanetValue>0601040018050C</RetSaanetValue></u:SetSaanetResponse>';
  assert.equal(lan.parseSoapResponse(xml).toString('hex'), '0601040018050c');
  assert.throws(() => lan.parseSoapResponse('<x/>'), /RetSaanetValue/);
});

test('readStatus 只送讀取框架，並把回應轉成數值（用本機假模組）', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const hex = /<NewSaanetValue>([0-9A-F]+)</.exec(body)[1];
      seen.push(hex);
      const code = Buffer.from(hex, 'hex')[2];
      const values = { 0x00: 1, 0x01: 0, 0x03: 25, 0x04: 23, 0x21: 0xfe };
      const v = code in values ? values[code] : 0xffff;
      const out = Buffer.from([0x06, 0x01, code, v >> 8, v & 0xff, 0]);
      res.end(`<s:Envelope><s:Body><u:SetSaanetResponse><RetSaanetValue>${out.toString('hex').toUpperCase()}</RetSaanetValue></u:SetSaanetResponse></s:Body></s:Envelope>`);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const status = await lan.readStatus('127.0.0.1', { port: server.address().port, gapMs: 0, timeoutMs: 3000 });
    assert.equal(status.power, 1);
    assert.equal(status.on, true);
    assert.equal(status.modeLabel, '冷氣');
    assert.equal(status.targetTemp, 25);
    assert.equal(status.roomTemp, 23);
    assert.equal(status.outdoorTemp, -2);
    assert.equal(status.pm25, null);
    assert.ok(seen.every((h) => h.startsWith('0601')));
    assert.equal(seen.length, Object.keys(lan.ITEMS).length);
  } finally {
    server.close();
  }
});

test('LanAcMonitor：逐台讀取、失敗保留上一次結果，且 hub 的冷氣改為實測', async () => {
  const { LanAcMonitor } = lan;
  const { Hub } = require('../src/hub');
  const calls = [];
  let fail = false;
  const monitor = new LanAcMonitor({
    readFn: async (ip) => {
      calls.push(ip);
      if (fail) throw new Error('逾時');
      return { power: 1, mode: 0, targetTemp: 25, roomTemp: 23, outdoorTemp: 21, fan: 0 };
    },
    log: { error() {} },
  });
  const hub = new Hub([
    { id: 'ac-x', name: '測試冷氣', driver: 'mock:panasonic-ac', address: '10.0.0.5' },
    { id: 'ac-y', name: '無位址冷氣', driver: 'mock:panasonic-ac' },
  ]);
  hub.attachPanasonicLan(monitor);
  assert.deepEqual(monitor.devices, [{ id: 'ac-x', address: '10.0.0.5' }]);
  assert.equal((await hub.getDeviceSnapshot('ac-x')).simulated, true);
  await monitor.checkOnce();
  assert.deepEqual(calls, ['10.0.0.5']);
  const live = await hub.getDeviceSnapshot('ac-x');
  assert.equal(live.simulated, false);
  assert.ok(live.controls.length > 0, "控制項要保留");
  assert.equal(live.readOnly, true);
  await assert.rejects(() => hub.command("ac-x", "power", true), /只能讀取/);
  assert.equal(live.state.roomTemp, 23);
  assert.equal(live.state.power, true);
  fail = true;
  await monitor.checkOnce();
  assert.equal((await hub.getDeviceSnapshot('ac-x')).state.roomTemp, 23);
  assert.equal((await hub.getDeviceSnapshot('ac-y')).simulated, true);
});
