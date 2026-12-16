'use strict';

const http = require('node:http');

/**
 * Panasonic 冷氣的區網唯讀讀取（TaiSEIA／PIOT-V2，TCP 57223）。
 * 不需要 Panasonic 帳號。只送「讀取」框架，不送任何控制。
 *
 * 請求：POST /SmartHome/Control，SOAPACTION SetSaanet，NewSaanetValue = 6 bytes 的十六進位框架
 *   [0x06, 0x01（冷氣）, 項目代碼（bit7 = 0 表示讀）, 0xFF, 0xFF, 前 5 bytes 的 XOR]
 * 回應：RetSaanetValue 同樣 6 bytes，值 = (第 3 byte << 8) | 第 4 byte；0xFFFF 代表此機型不支援。
 *
 * 注意：模組回的 HTTP 標頭不是標準 CRLF，所以要開 insecureHTTPParser。
 * 注意：一次只連一台、項目之間間隔 400 ms；同時大量連線會把模組打掛（實測過）。
 */

const PORT = 57223;
const GAP_MS = 400;

/** 項目代碼 → 欄位（只列面板用到的） */
const ITEMS = {
  0x00: { key: 'power' },
  0x01: { key: 'mode' },
  0x02: { key: 'fan' },
  0x03: { key: 'targetTemp' },
  0x04: { key: 'roomTemp' },
  0x21: { key: 'outdoorTemp', signed: true },
  0x27: { key: 'watts' },
  0x29: { key: 'errorCode' },
  0x37: { key: 'pm25' },
};

const MODE_LABEL = { 0: '冷氣', 1: '除濕', 2: '送風', 3: '自動', 4: '暖氣', 5: '舒適冷房' };

/** 組出讀取某項目的 6 bytes 框架 */
function buildFrame(item) {
  const bytes = [0x06, 0x01, item & 0x7f, 0xff, 0xff];
  bytes.push(bytes.reduce((x, b) => x ^ b, 0));
  return Buffer.from(bytes);
}

/** 解析回應的 6 bytes：回 { value } 或 { unsupported: true } */
function parseFrame(buf) {
  if (!Buffer.isBuffer(buf) || buf.length !== 6) throw new Error('回應長度不是 6 bytes');
  const value = (buf[3] << 8) | buf[4];
  if (value === 0xffff) return { unsupported: true, value: null };
  return { unsupported: false, value };
}

/** 把 raw 值轉成實際數值（室外溫度為有號數） */
function convert(item, value) {
  if (value === null) return null;
  if (item.signed && value > 200) return value - 256;
  return value;
}

/** 解析 SOAP 回應裡的 RetSaanetValue（十六進位字串） */
function parseSoapResponse(xml) {
  const m = /<RetSaanetValue>([0-9A-Fa-f]+)<\/RetSaanetValue>/.exec(String(xml));
  if (!m) throw new Error('回應沒有 RetSaanetValue');
  return Buffer.from(m[1], 'hex');
}

function postFrame(ip, frame, timeoutMs, port = PORT) {
  const body = `<?xml version="1.0" encoding="utf-8"?>`
    + `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">`
    + `<s:Body><u:SetSaanet xmlns:u="urn:schemas-upnp-org:service:SwitchPower:1">`
    + `<NewSaanetValue>${frame.toString('hex').toUpperCase()}</NewSaanetValue>`
    + `</u:SetSaanet></s:Body></s:Envelope>`;
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: ip,
      port,
      path: '/SmartHome/Control',
      method: 'POST',
      insecureHTTPParser: true,
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPACTION: '"urn:schemas-upnp-org:service:SwitchPower:1#SetSaanet"',
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        try {
          resolve(parseSoapResponse(data));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('逾時')));
    req.on('error', reject);
    req.end(body);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 讀取一台冷氣的全部項目（序列化、每項間隔 GAP_MS）。
 * 不支援或失敗的項目會是 null，不會讓整台失敗。
 */
async function readStatus(ip, { timeoutMs = 12000, gapMs = GAP_MS, port = PORT } = {}) {
  const values = {};
  let first = true;
  for (const [code, item] of Object.entries(ITEMS)) {
    if (!first) await sleep(gapMs);
    first = false;
    try {
      const buf = await postFrame(ip, buildFrame(Number(code)), timeoutMs, port);
      const parsed = parseFrame(buf);
      values[item.key] = convert(item, parsed.unsupported ? null : parsed.value);
    } catch {
      values[item.key] = null;
    }
  }
  if (values.mode !== null && values.mode !== undefined) values.modeLabel = MODE_LABEL[values.mode] || `代碼 ${values.mode}`;
  values.on = values.power === 1;
  return values;
}

/**
 * 定時讀取多台冷氣（一次只讀一台，不重疊）。讀失敗時保留上一次的值，並記錄 checkedAt。
 * devices：[{ id, address }]
 */
class LanAcMonitor {
  constructor({ devices = [], readFn = readStatus, now = () => new Date(), log = console } = {}) {
    this.devices = devices.filter((d) => d.address);
    this.readFn = readFn;
    this.now = now;
    this.log = log;
    this.values = new Map();
    this.running = false;
    this.timer = null;
  }

  async checkOnce() {
    if (this.running) return;
    this.running = true;
    try {
      for (const d of this.devices) {
        try {
          const status = await this.readFn(d.address);
          this.values.set(d.id, { ...status, checkedAt: this.now().toISOString() });
        } catch (err) {
          this.log.error(`冷氣 ${d.id}（${d.address}）區網讀取失敗：${err.message}，保留上一次結果`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  lookup(id) {
    return this.values.get(id) || null;
  }

  start(intervalMs = 30000) {
    this.stop();
    const run = () => this.checkOnce().catch((err) => this.log.error(`冷氣讀取錯誤：${err.message}`));
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { buildFrame, parseFrame, convert, parseSoapResponse, readStatus, LanAcMonitor, ITEMS, MODE_LABEL, PORT };
