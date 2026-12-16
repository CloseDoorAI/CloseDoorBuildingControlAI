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
  assert.notEqual(live.readOnly, true, '電源、模式、設定溫度已開放');
  const byKey = Object.fromEntries(live.controls.map((c) => [c.key, c]));
  assert.ok(!byKey.power.readOnly && !byKey.mode.readOnly && !byKey.targetTemp.readOnly);
  assert.equal(byKey.targetTemp.step, 1, '冷氣只收整數度');
  assert.ok(!byKey.fanSpeed.readOnly, '風量已開放（實測有回報整數值）');
  assert.equal(byKey.fanSpeed.options.length, 6, '實測風量為 自動 與 20%~100%');
  assert.equal(byKey.nanoe.readOnly, true, '這台沒回報 nanoe，單項停用');
  const writes = [];
  monitor.writeFn = async (ip, item, value) => { writes.push([ip, item, value]); return value; };
  await hub.command('ac-x', 'mode', 'dry');
  await hub.command('ac-x', 'targetTemp', 24);
  await hub.command('ac-x', 'power', false);
  assert.deepEqual(writes, [['10.0.0.5', 0x01, 1], ['10.0.0.5', 0x03, 24], ['10.0.0.5', 0x00, 0]]);
  await hub.command('ac-x', 'fanSpeed', '3');
  assert.deepEqual(writes[writes.length - 1], ['10.0.0.5', 0x02, 3]);
  await assert.rejects(() => hub.command('ac-x', 'fanSpeed', 'low'), /不接受/);
  await assert.rejects(() => hub.command('ac-x', 'nanoe', true), /只能讀取|控制失敗/);
  monitor.writeFn = async () => { throw new Error('讀回的值不符'); };
  await assert.rejects(() => hub.command('ac-x', 'power', true), /冷氣控制失敗/);
  assert.equal(live.state.roomTemp, 23);
  assert.equal(live.state.power, true);
  fail = true;
  await monitor.checkOnce();
  assert.equal((await hub.getDeviceSnapshot('ac-x')).state.roomTemp, 23);
  assert.equal((await hub.getDeviceSnapshot('ac-y')).simulated, true);
});

test('寫入框架：項目代碼 bit7 = 1、XOR 正確，只允許電源、模式、設定溫度，且限制範圍', () => {
  assert.equal(lan.buildWriteFrame(0x01, 1).toString('hex'), '060181000187'); // 實機寫入除濕所用的框架
  assert.equal(lan.buildWriteFrame(0x00, 1).toString('hex'), '060180000186'); // 開機
  assert.equal(lan.buildWriteFrame(0x02, 3).toString('hex'), '060182000386'); // 風量 60%
  assert.throws(() => lan.buildWriteFrame(0x0b, 1), /不允許/); // 定時等其他項目不開放
  assert.throws(() => lan.buildWriteFrame(0x37, 1), /不允許/);
  assert.throws(() => lan.buildWriteFrame(0x00, 1.5), /整數/);
});

test('writeItem：寫入後讀回確認（本機假模組）；讀回不符或超出範圍會丟錯', async () => {
  const state = { 0x01: 0, 0x03: 27 };
  let ignoreWrites = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const frame = Buffer.from(/<NewSaanetValue>([0-9A-F]+)</.exec(body)[1], 'hex');
      const write = (frame[2] & 0x80) !== 0;
      const item = frame[2] & 0x7f;
      if (write && !ignoreWrites) state[item] = (frame[3] << 8) | frame[4];
      const v = state[item] ?? 0xffff;
      const out = Buffer.from([0x06, 0x01, frame[2], v >> 8, v & 0xff, 0]);
      res.end(`<RetSaanetValue>${out.toString('hex')}</RetSaanetValue>`);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const opts = { port: server.address().port, timeoutMs: 3000, settleMs: 0 };
  try {
    assert.equal(await lan.writeItem('127.0.0.1', 0x01, 1, opts), 1);
    assert.equal(state[0x01], 1);
    await assert.rejects(() => lan.writeItem('127.0.0.1', 0x03, 99, opts), /超出範圍/);
    ignoreWrites = true;
    await assert.rejects(() => lan.writeItem('127.0.0.1', 0x03, 24, opts), /讀回的值不符/);
  } finally {
    server.close();
  }
});

test('readStatus：連續逾時就放棄該台（不拖慢後面的冷氣）', async () => {
  const net = require('node:net');
  const socks = new Set();
  const server = net.createServer((sock) => { socks.add(sock); sock.on('data', () => {}); }); // 收了不回
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const t0 = Date.now();
  await assert.rejects(lan.readStatus('127.0.0.1', { timeoutMs: 150, gapMs: 0, port: server.address().port }), /逾時/);
  assert.ok(Date.now() - t0 < 2000);
  for (const k of socks) k.destroy();
  server.close();
});
