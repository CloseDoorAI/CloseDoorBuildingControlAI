'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { buildRequest, parseResponse, decryptPayload, toStatus, FIELDS } = require('../src/philips-coap');

// 依同樣的規則在測試裡「加密」一筆假資料，驗證解密與驗證流程（不含真實金鑰或裝置資料）
function encryptForTest(obj, key = 'ABCD1234') {
  const kiv = crypto.createHash('md5').update('JiangPan' + key).digest('hex').toUpperCase();
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(kiv.slice(0, 16), 'ascii'), Buffer.from(kiv.slice(16, 32), 'ascii'));
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]).toString('hex').toUpperCase();
  const mac = crypto.createHash('sha256').update(key + ct).digest('hex').toUpperCase();
  return key + ct + mac;
}

test('CoAP GET 封包：路徑分段、Observe 選項、無 payload', () => {
  const buf = buildRequest({ code: 0x01, path: '/sys/dev/status', observe: true, messageId: 7 });
  assert.equal(buf[0], 0x40, 'ver=1, CON');
  assert.equal(buf[1], 0x01, 'GET');
  assert.equal(buf.readUInt16BE(2), 7);
  assert.ok(buf.includes(Buffer.from('sys')) && buf.includes(Buffer.from('dev')) && buf.includes(Buffer.from('status')));
  assert.equal(buf.includes(0xff), false, '沒有 payload 標記');
});

test('CoAP 回應解析：選項略過、payload 取出', () => {
  // ver1 ACK(2) tkl0 code 2.05(0x45) mid=9；選項 Content-Format(12) 值 0；payload "hi"
  const msg = Buffer.concat([Buffer.from([0x60, 0x45, 0, 9, 0xc1, 0x00, 0xff]), Buffer.from('hi')]);
  const r = parseResponse(msg);
  assert.equal(r.code, 0x45);
  assert.equal(r.messageId, 9);
  assert.equal(r.payload, 'hi');
});

test('解密：驗證 SHA256 後解開 AES-128-CBC', () => {
  const sample = { D03102: 1, D03221: 1, D03103: 0 };
  assert.deepEqual(decryptPayload(encryptForTest(sample)), sample);
});

test('解密：SHA256 不符就拒絕，不解密', () => {
  const good = encryptForTest({ D03102: 1 });
  const bad = good.slice(0, -1) + (good.at(-1) === '0' ? '1' : '0');
  assert.throws(() => decryptPayload(bad), /驗證失敗/);
  assert.throws(() => decryptPayload('SHORT'), /太短/);
});

test('欄位換算：PM2.5 分級、濾網百分比、缺欄位為 null', () => {
  const s = toStatus({ [FIELDS.power]: 1, [FIELDS.pm25]: 18, [FIELDS.childLock]: 0, [FIELDS.mainFilterRemaining]: 5016, [FIELDS.mainFilterMax]: 9600, ConnectType: 'Online' });
  assert.equal(s.power, true);
  assert.equal(s.pm25, 18);
  assert.equal(s.airQuality, 'fair');
  assert.equal(s.childLock, false);
  assert.equal(s.filterLife, 52);
  assert.equal(s.connected, true);
  assert.equal(s.humidity, null, '沒有的欄位不猜');
});

test('欄位換算：支援裝置實際回傳的 state.reported 包裝', () => {
  const s = toStatus({ state: { reported: { D03102: 1, D03221: 1, D03103: 0, D0540E: 5016, D05408: 9600, ConnectType: 'Online' } } });
  assert.equal(s.power, true);
  assert.equal(s.pm25, 1);
  assert.equal(s.airQuality, 'good');
  assert.equal(s.connected, true);
  assert.equal(s.filterLife, 52);
});

test('buildRequest：Observe 要排在 Uri-Path 前面（選項依編號遞增），並帶 token', () => {
  const pkt = buildRequest({ code: 0x01, path: '/sys/dev/status', observe: true, messageId: 2, token: Buffer.from([0xc3, 0xd4]) });
  assert.equal(pkt.toString('hex'), [
    '42', '01', '0002', 'c3d4', // 標頭：CON、tkl=2、GET、messageId=2、token
    '60', // Observe（編號 6、長度 0）
    '53', Buffer.from('sys').toString('hex'), // Uri-Path：與前一個選項差 5
    '03', Buffer.from('dev').toString('hex'),
    '06', Buffer.from('status').toString('hex'),
  ].join(''));
  // 解析時能取回 token
  const res = parseResponse(Buffer.from('6245000bc3d4', 'hex'));
  assert.equal(res.token.toString('hex'), 'c3d4');
});

test('PhilipsMonitor：有實測時清淨機卡片為實測、保留控制項但只讀；失敗時保留上一次結果', async () => {
  const { PhilipsMonitor } = require('../src/philips-coap');
  const { Hub } = require('../src/hub');
  let fail = false;
  const monitor = new PhilipsMonitor({
    readFn: async () => {
      if (fail) throw new Error('逾時');
      return { status: { power: true, pm25: 7, airQuality: 'good', filterLife: 52, childLock: false } };
    },
    log: { error() {} },
  });
  const hub = new Hub([{ id: 'p1', name: '清淨機', driver: 'mock:philips-purifier', address: '10.0.0.9' }]);
  hub.attachPhilips(monitor);
  const before = await hub.getDeviceSnapshot('p1');
  assert.equal(before.simulated, true);
  const nControls = before.controls.length;
  await monitor.checkOnce();
  const live = await hub.getDeviceSnapshot('p1');
  assert.equal(live.simulated, false);
  assert.equal(live.readOnly, true);
  assert.equal(live.controls.length, nControls, '控制項不可減少');
  assert.equal(live.state.pm25, 7);
  await assert.rejects(() => hub.command('p1', 'power', false), /只能讀取/);
  fail = true;
  await monitor.checkOnce();
  assert.equal((await hub.getDeviceSnapshot('p1')).state.pm25, 7);
});

test('buildRequest：observe 可註冊（值 0）或取消（值 1）；一般 GET 完全沒有 Observe 選項', () => {
  const tok = Buffer.from([0x01, 0x02]);
  const plain = buildRequest({ code: 0x01, path: '/sys/dev/status', messageId: 2, token: tok }).toString('hex');
  assert.ok(!plain.includes('6001') && plain.includes('b3'), '一般 GET：Uri-Path 直接從 delta 11 開始（0xB3）');
  const cancel = buildRequest({ code: 0x01, path: '/sys/dev/status', observe: 'cancel', messageId: 4, token: tok }).toString('hex');
  assert.match(cancel, /^42010004010261/, 'Observe 選項值 = 1（0x61 0x01）');
});

test('toStatus：運轉累計時間由毫秒換成小時，缺欄位為 null', () => {
  assert.equal(toStatus({ state: { reported: { runtime: 7200000 * 100 } } }).runtimeHours, 200);
  assert.equal(toStatus({ state: { reported: {} } }).runtimeHours, null);
  // 實機 AC3220/80 回報的是大寫 Runtime（實測值 2123354140 毫秒 ≈ 590 小時）
  assert.equal(toStatus({ state: { reported: { Runtime: 2123354140 } } }).runtimeHours, 590);
});

test('取消 Observe 從同一個來源埠送出（機器依來源埠記住訂閱者）', async () => {
  const dgram = require('node:dgram');
  const { exchange, buildRequest } = require('../src/philips-coap');
  const server = dgram.createSocket('udp4');
  const seen = [];
  await new Promise((r) => server.bind(5683, '127.0.0.1', r));
  server.on('message', (msg, rinfo) => {
    seen.push({ port: rinfo.port, observe: msg });
    if (seen.length === 1) {
      // 回 2.05（ACK，帶同一個 token）
      const tkl = msg[0] & 0x0f;
      const reply = Buffer.concat([Buffer.from([0x60 | tkl, 0x45, msg[2], msg[3]]), msg.subarray(4, 4 + tkl)]);
      server.send(reply, rinfo.port, rinfo.address);
    }
  });
  const token = Buffer.from([0x12, 0x34]);
  const sub = buildRequest({ code: 0x01, path: '/sys/dev/status', observe: true, messageId: 101, token });
  const cancel = buildRequest({ code: 0x01, path: '/sys/dev/status', observe: 'cancel', messageId: 102, token });
  const res = await exchange('127.0.0.1', sub, 2000, cancel);
  await new Promise((r) => setTimeout(r, 200));
  server.close();
  assert.equal(res.code, 0x45);
  assert.equal(seen.length, 2, '應收到訂閱與取消兩個封包');
  assert.equal(seen[1].port, seen[0].port, '取消必須來自同一個來源埠');
});
