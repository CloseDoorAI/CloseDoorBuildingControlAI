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
