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
  0x08: { key: 'nanoe' },
  0x17: { key: 'moldPrevention' },
  0x1b: { key: 'econavi' },
  0x21: { key: 'outdoorTemp', signed: true },
  0x27: { key: 'watts' },
  0x29: { key: 'errorCode' },
  0x37: { key: 'pm25' },
};

/** 面板允許寫入的項目與合法範圍（模式：0 冷氣、1 除濕、2 送風、3 自動、4 暖氣；溫度：16 到 30 °C） */
const WRITABLE = {
  0x00: { key: 'power', min: 0, max: 1 },
  0x01: { key: 'mode', min: 0, max: 4 },
  0x02: { key: 'fan', min: 0, max: 5 }, // 0 自動、1~5 = 20%~100%
  0x03: { key: 'targetTemp', min: 16, max: 30 },
  0x08: { key: 'nanoe', min: 0, max: 1 },
  0x17: { key: 'moldPrevention', min: 0, max: 1 }, // 乾燥防霉（偏好開關）
  0x1b: { key: 'econavi', min: 0, max: 1 },
};

const MODE_LABEL = { 0: '冷氣', 1: '除濕', 2: '送風', 3: '自動', 4: '暖氣', 5: '舒適冷房' };

/** 組出讀取某項目的 6 bytes 框架 */
function buildFrame(item) {
  const bytes = [0x06, 0x01, item & 0x7f, 0xff, 0xff];
  bytes.push(bytes.reduce((x, b) => x ^ b, 0));
  return Buffer.from(bytes);
}

/** 解析回應的 6 bytes：回 { value } 或 { unsupported: true } */
/**
 * 組出寫入某項目的 6 bytes 框架：項目代碼的 bit7 = 1 表示寫入，值為 16 位元。
 * 只有面板明確允許的項目（WRITABLE）才會被寫入，其他一律拒絕。
 */
function buildWriteFrame(item, value) {
  if (!Object.prototype.hasOwnProperty.call(WRITABLE, item)) throw new Error(`不允許寫入的項目：0x${item.toString(16)}`);
  const v = Number(value);
  if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new Error('寫入的值必須是 0 到 65535 的整數');
  const bytes = [0x06, 0x01, 0x80 | (item & 0x7f), (v >> 8) & 0xff, v & 0xff];
  bytes.push(bytes.reduce((x, b) => x ^ b, 0));
  return Buffer.from(bytes);
}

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

/** 讀單一項目（唯讀） */
async function readItem(ip, item, { timeoutMs = 12000, port = PORT } = {}) {
  const buf = await postFrame(ip, buildFrame(item), timeoutMs, port);
  const parsed = parseFrame(buf);
  return parsed.unsupported ? null : convert(ITEMS[item] || {}, parsed.value);
}

/** 寫入單一項目後讀回確認；讀回的值不同就丟錯誤。回傳讀回的值。 */
async function writeItem(ip, item, value, { timeoutMs = 12000, port = PORT, settleMs = 800 } = {}) {
  const spec = WRITABLE[item];
  if (!spec) throw new Error('不允許寫入的項目');
  if (value < spec.min || value > spec.max) throw new Error(`${spec.key} 超出範圍`);
  const resp = await postFrame(ip, buildWriteFrame(item, value), timeoutMs, port);
  if (parseFrame(resp).unsupported) throw new Error('冷氣不接受這個設定');
  await new Promise((r) => setTimeout(r, settleMs));
  const back = await readItem(ip, item, { timeoutMs, port });
  if (back !== value) throw new Error(`寫入後讀回的值不符（要求 ${value}，讀回 ${back}）`);
  return back;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 讀取一台冷氣的全部項目（序列化、每項間隔 GAP_MS）。
 * 不支援或失敗的項目會是 null，不會讓整台失敗。
 */
async function readStatus(ip, { timeoutMs = 12000, gapMs = GAP_MS, port = PORT } = {}) {
  const values = {};
  let first = true;
  let fails = 0;
  for (const [code, item] of Object.entries(ITEMS)) {
    // 模組卡住時（連續逾時）就放棄這一台，免得拖慢後面的冷氣；交給 monitor 保留上一次的值
    if (fails >= 2) throw new Error('連續逾時，模組暫時沒有回應');
    if (!first) await sleep(gapMs);
    first = false;
    try {
      const buf = await postFrame(ip, buildFrame(Number(code)), timeoutMs, port);
      const parsed = parseFrame(buf);
      values[item.key] = convert(item, parsed.unsupported ? null : parsed.value);
      fails = 0;
    } catch {
      values[item.key] = null;
      fails += 1;
    }
  }
  if (Object.values(values).every((v) => v === null)) throw new Error('全部項目都讀不到');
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

  /**
   * 寫入單一項目（只允許 WRITABLE 內的項目），寫入並讀回確認後更新快取。
   * 與輪詢共用同一把鎖：一次只對模組做一件事。
   */
  async write(id, item, value, opts = {}) {
    const d = this.devices.find((x) => x.id === id);
    if (!d) throw new Error('找不到這台冷氣');
    const spec = WRITABLE[item];
    if (!spec) throw new Error('不允許寫入的項目');
    for (let i = 0; this.running && i < 150; i += 1) await sleep(200);
    if (this.running) throw new Error('冷氣忙碌中，請稍後再試');
    this.running = true;
    try {
      const writeFn = this.writeFn || writeItem;
      const back = await writeFn(d.address, item, value, opts);
      const prev = this.values.get(id) || {};
      const next = { ...prev, [spec.key]: back, checkedAt: this.now().toISOString() };
      if (spec.key === 'mode') next.modeLabel = MODE_LABEL[back] || `代碼 ${back}`;
      this.values.set(id, next);
      return back;
    } finally {
      this.running = false;
    }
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

module.exports = { buildFrame, buildWriteFrame, parseFrame, convert, parseSoapResponse, readStatus, readItem, writeItem, LanAcMonitor, ITEMS, WRITABLE, MODE_LABEL, PORT };
