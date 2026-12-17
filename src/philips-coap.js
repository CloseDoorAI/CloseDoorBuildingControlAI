'use strict';

/**
 * Philips 空氣清淨機的區網唯讀讀取（CoAP over UDP 5683）。
 * 只送 GET /sys/dev/status（與選擇性的 POST /sys/dev/sync），不送任何控制指令。
 *
 * 回應格式：前 8 字 = 金鑰；中間 = 密文（hex）；末 64 字 = SHA256(金鑰 + 密文) 的大寫 hex。
 * 解密：kiv = MD5("JiangPan" + 金鑰) 的大寫 hex；key = kiv[0:16]，iv = kiv[16:32]（ASCII），AES-128-CBC，PKCS7。
 * 欄位對照來自開源專案的慣例，並已在一台 AC3220/80 上核對過部分項目（詳見 README）。
 */

const dgram = require('node:dgram');
const crypto = require('node:crypto');

const COAP_PORT = 5683;
const OPT_URI_PATH = 11;
const OPT_OBSERVE = 6;
const OPT_CONTENT_FORMAT = 12;

// 欄位代碼 → 意義（只列面板用到的）
const FIELDS = {
  power: 'D03102',
  pm25: 'D03221',
  allergenIndex: 'D03120',
  childLock: 'D03103',
  modeCode: 'D0310C',
  temperatureX10: 'D03224',
  humidity: 'D03125',
  mainFilterRemaining: 'D0540E',
  mainFilterMax: 'D05408',
  preFilterRemaining: 'D0520D',
  preFilterMax: 'D05207',
};

/**
 * 組出一個 CON GET 或 POST 的 CoAP 封包（帶 token，單一 URI 路徑，可選 Observe 與 payload）。
 * CoAP 選項一定要依編號由小到大排列，所以 Observe（6）要放在 Uri-Path（11）前面。
 */
function buildRequest({ code, path, observe = false, payload = null, messageId = 1, token = null }) {
  const tok = token ? Buffer.from(token) : Buffer.alloc(0);
  if (tok.length > 8) throw new Error('token 最多 8 bytes');
  const header = Buffer.alloc(4);
  header[0] = 0x40 | tok.length; // ver=1, type=CON, tkl
  header[1] = code; // 0x01 GET, 0x02 POST
  header.writeUInt16BE(messageId & 0xffff, 2);
  const parts = [header, tok];
  let lastOption = 0;
  const addOption = (num, value) => {
    const delta = num - lastOption;
    lastOption = num;
    const len = value.length;
    const first = ((delta < 13 ? delta : 13) << 4) | (len < 13 ? len : 13);
    parts.push(Buffer.from([first]));
    if (delta >= 13) parts.push(Buffer.from([delta - 13]));
    if (len >= 13) parts.push(Buffer.from([len - 13]));
    parts.push(value);
  };
  // observe：true = 註冊訂閱（值 0）；'cancel' = 取消訂閱（值 1）
  if (observe) addOption(OPT_OBSERVE, observe === 'cancel' ? Buffer.from([1]) : Buffer.alloc(0));
  for (const seg of path.split('/').filter(Boolean)) addOption(OPT_URI_PATH, Buffer.from(seg, 'ascii'));
  if (payload !== null) {
    parts.push(Buffer.from([0xff]));
    parts.push(Buffer.from(payload, 'ascii'));
  }
  return Buffer.concat(parts);
}

/** 解析 CoAP 回應，回傳 { code, type, messageId, token, payload }；type 為 CON 時呼叫端需回 ACK */
function parseResponse(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) throw new Error('CoAP 回應太短');
  const version = buf[0] >> 6;
  if (version !== 1) throw new Error('不是 CoAP 版本 1');
  const type = (buf[0] >> 4) & 0x3;
  const tkl = buf[0] & 0x0f;
  const code = buf[1];
  const messageId = buf.readUInt16BE(2);
  const token = buf.subarray(4, 4 + tkl);
  let i = 4 + tkl;
  let optionNum = 0;
  while (i < buf.length && buf[i] !== 0xff) {
    let delta = buf[i] >> 4;
    let len = buf[i] & 0x0f;
    i += 1;
    if (delta === 13) delta = buf[i++] + 13;
    else if (delta === 14) { delta = buf.readUInt16BE(i) + 269; i += 2; }
    if (len === 13) len = buf[i++] + 13;
    else if (len === 14) { len = buf.readUInt16BE(i) + 269; i += 2; }
    optionNum += delta;
    i += len;
    if (i > buf.length) throw new Error('CoAP 選項長度錯誤');
  }
  const payload = i < buf.length && buf[i] === 0xff ? buf.subarray(i + 1).toString('ascii') : '';
  return { type, code, messageId, token, payload };
}

/** 依 Philips 的方式解開 payload；驗證 SHA256 後才解密，不一致就丟錯誤 */
function decryptPayload(payload) {
  if (typeof payload !== 'string' || payload.length <= 8 + 64) throw new Error('payload 太短');
  const key = payload.slice(0, 8);
  const cipherHex = payload.slice(8, payload.length - 64);
  const mac = payload.slice(payload.length - 64);
  const expected = crypto.createHash('sha256').update(key + cipherHex).digest('hex').toUpperCase();
  if (expected !== mac) throw new Error('payload 驗證失敗（SHA256 不符）');
  const kiv = crypto.createHash('md5').update('JiangPan' + key).digest('hex').toUpperCase();
  const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(kiv.slice(0, 16), 'ascii'), Buffer.from(kiv.slice(16, 32), 'ascii'));
  const plain = Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

/** 把原始欄位換成面板用的值；缺欄位就給 null，不猜測。支援 { state: { reported: {...} } } 包裝。 */
function toStatus(payloadObj) {
  const raw = payloadObj && payloadObj.state && payloadObj.state.reported ? payloadObj.state.reported : payloadObj || {};
  const get = (name) => (Object.prototype.hasOwnProperty.call(raw, FIELDS[name]) ? raw[FIELDS[name]] : null);
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const pm25 = num(get('pm25'));
  const mainRem = num(get('mainFilterRemaining'));
  const mainMax = num(get('mainFilterMax'));
  return {
    power: get('power') === null ? null : Number(get('power')) === 1,
    pm25,
    airQuality: pm25 === null ? null : pm25 <= 15 ? 'good' : pm25 <= 35 ? 'fair' : 'poor',
    childLock: get('childLock') === null ? null : Number(get('childLock')) === 1,
    filterLife: mainRem !== null && mainMax ? Math.round((mainRem / mainMax) * 100) : null,
    preFilterRemainingHours: num(get('preFilterRemaining')),
    humidity: num(get('humidity')),
    connected: raw.ConnectType === 'Online' ? true : raw.ConnectType ? false : null,
    // 機器上次通電以來的運作時間（毫秒）→ 小時。實機（AC3220/80）回報的欄位名稱是大寫的 Runtime
    runtimeHours: (() => {
      const v = raw.Runtime ?? raw.runtime;
      return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v) / 3600000) : null;
    })(),
  };
}

/** 送出請求並等待回應（逾時就丟錯誤）。CON 回應會自動回 ACK。 */
/**
 * followUp：收到回應後，用「同一個 socket（同一個來源埠）」再送出的封包，例如取消 Observe。
 * 機器是用「來源 IP＋埠＋token」記住訂閱者；從別的埠送取消不會生效，訂閱會一直累積到機器不再回應。
 */
function exchange(ip, request, timeoutMs, followUp = null) {
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket('udp4');
    const timer = setTimeout(() => { sock.close(); reject(new Error(`逾時（${timeoutMs} 毫秒）`)); }, timeoutMs);
    sock.on('error', (err) => { clearTimeout(timer); sock.close(); reject(err); });
    sock.on('message', (msg, rinfo) => {
      if (rinfo.address !== ip) return;
      let res;
      try { res = parseResponse(msg); } catch (err) { clearTimeout(timer); sock.close(); return reject(err); }
      // 比對 token（separate 回應與 Observe 通知的 messageId 會不同）；沒帶 token 時才用 messageId 比對 ACK
      const reqTok = request.subarray(4, 4 + (request[0] & 0x0f));
      const sameToken = reqTok.length > 0 && res.token.equals(reqTok);
      const sameAck = res.type === 2 && res.messageId === request.readUInt16BE(2);
      if (!sameToken && !sameAck) return;
      if (res.type === 0) { // CON：回 ACK
        const ack = Buffer.alloc(4);
        ack[0] = 0x60; ack[1] = 0; ack.writeUInt16BE(res.messageId, 2);
        sock.send(ack, COAP_PORT, ip);
      }
      clearTimeout(timer);
      if (followUp) {
        // 取消訂閱必須從同一個埠送出；給機器一點時間回 ACK 後再關閉
        sock.send(followUp, COAP_PORT, ip, () => setTimeout(() => sock.close(), 300));
      } else {
        sock.close();
      }
      resolve(res);
    });
    sock.send(request, COAP_PORT, ip, (err) => { if (err) { clearTimeout(timer); sock.close(); reject(err); } });
  });
}

/** 每次請求用隨機 messageId：機器會依 messageId 去除重複，固定的 1、2、3 在重新啟動或下一輪時可能被當成重送而丟棄 */
const mid = () => crypto.randomInt(1, 0xffff);

/** 讀取一次狀態（唯讀）。成功回傳 { raw, status }。 */
async function readStatus(ip, { timeoutMs = 4000, clientKey = null } = {}) {
  // 同步：送出我方金鑰，取得伺服器計數（只用來確認連線，不保存）
  const key = clientKey || crypto.randomBytes(4).toString('hex').toUpperCase();
  try {
    await exchange(ip, buildRequest({ code: 0x02, path: '/sys/dev/sync', payload: key, messageId: mid(), token: crypto.randomBytes(2) }), timeoutMs);
  } catch {
    // 同步失敗不擋讀取，交給 GET 判斷
  }
  // 先用一般 GET（不訂閱）。若這台機型沒回應，才改用 Observe，並在讀到後「從同一個埠」立刻取消訂閱，
  // 否則每次輪詢都留一個訂閱，會把機器有限的訂閱名額占滿，之後就讀不到了。
  let res;
  try {
    res = await exchange(ip, buildRequest({ code: 0x01, path: '/sys/dev/status', messageId: mid(), token: crypto.randomBytes(2) }), timeoutMs);
  } catch {
    const token = crypto.randomBytes(2);
    const cancel = buildRequest({ code: 0x01, path: '/sys/dev/status', observe: 'cancel', messageId: mid(), token });
    res = await exchange(ip, buildRequest({ code: 0x01, path: '/sys/dev/status', observe: true, messageId: mid(), token }), timeoutMs, cancel);
  }
  if (res.code !== 0x45) throw new Error(`裝置回應代碼 ${res.code}`); // 2.05 Content
  const raw = decryptPayload(res.payload);
  return { raw, status: toStatus(raw) };
}

/**
 * 定時讀取清淨機（唯讀，一次一台、不重疊）。讀失敗時保留上一次結果。
 * devices：[{ id, address }]
 */
class PhilipsMonitor {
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
          const { status } = await this.readFn(d.address);
          this.values.set(d.id, { ...status, checkedAt: this.now().toISOString() });
        } catch (err) {
          this.log.error(`清淨機 ${d.id}（${d.address}）區網讀取失敗：${err.message}，保留上一次結果`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  lookup(id) {
    return this.values.get(id) || null;
  }

  start(intervalMs = 60000) {
    this.stop();
    const run = () => this.checkOnce().catch((err) => this.log.error(`清淨機讀取錯誤：${err.message}`));
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}


/**
 * 長時間訂閱（建議用法）：每台清淨機只開一個 socket、只訂閱一次，持續接收機器主動推送的狀態
 * （實測 AC3220/80 每 1～6 秒推送一次，CON 通知要回 ACK）。超過 silenceMs 沒收到任何通知才重新訂閱。
 * 不再每輪重新訂閱：實測這台機器不支援一般 GET，而反覆訂閱幾輪後狀態服務就會停止回應。
 * 唯讀：只送 sync、Observe GET、取消訂閱與 ACK，不送任何控制。
 */
class PhilipsObserver {
  constructor({
    devices = [], now = () => new Date(), log = console, silenceMs = 180000, checkMs = 30000,
    createSocket = () => dgram.createSocket('udp4'), port = COAP_PORT,
  } = {}) {
    this.devices = devices.filter((d) => d.address);
    this.now = now;
    this.log = log;
    this.silenceMs = silenceMs;
    this.checkMs = checkMs;
    this.createSocket = createSocket;
    this.port = port;
    this.values = new Map();
    this.subs = new Map(); // id -> { sock, token, lastHeard }
    this.timer = null;
  }

  lookup(id) {
    return this.values.get(id) || null;
  }

  /** 對一台清淨機建立（或重建）訂閱 */
  subscribe(d) {
    this.unsubscribe(d.id);
    const sock = this.createSocket();
    const token = crypto.randomBytes(2);
    const sub = { sock, token, lastHeard: Date.now() };
    this.subs.set(d.id, sub);
    sock.on('error', (err) => {
      this.log.error(`清淨機 ${d.id}（${d.address}）訂閱連線錯誤：${err.message}，稍後重新訂閱`);
      sub.lastHeard = 0;
    });
    sock.on('message', (msg, rinfo) => {
      if (rinfo.address !== d.address) return;
      let res;
      try { res = parseResponse(msg); } catch { return; }
      if (res.type === 0) { // 機器的 CON 通知一律回 ACK，避免它重送
        const ack = Buffer.alloc(4);
        ack[0] = 0x60; ack.writeUInt16BE(res.messageId, 2);
        sock.send(ack, this.port, d.address);
      }
      if (!res.token.equals(token) || res.code !== 0x45 || !res.payload || res.payload.length <= 72) return;
      try {
        const status = toStatus(decryptPayload(res.payload));
        sub.lastHeard = Date.now();
        this.values.set(d.id, { ...status, checkedAt: this.now().toISOString() });
      } catch (err) {
        this.log.error(`清淨機 ${d.id} 狀態解析失敗：${err.message}`);
      }
    });
    sock.bind(0, () => {
      const key = crypto.randomBytes(4).toString('hex').toUpperCase();
      sock.send(buildRequest({ code: 0x02, path: '/sys/dev/sync', payload: key, messageId: mid(), token: crypto.randomBytes(2) }), this.port, d.address);
      setTimeout(() => {
        if (this.subs.get(d.id) !== sub) return;
        sock.send(buildRequest({ code: 0x01, path: '/sys/dev/status', observe: true, messageId: mid(), token }), this.port, d.address);
      }, 300);
    });
  }

  /** 從同一個埠送出取消，再關閉 socket */
  unsubscribe(id) {
    const sub = this.subs.get(id);
    if (!sub) return;
    this.subs.delete(id);
    const d = this.devices.find((x) => x.id === id);
    try {
      if (d) {
        sub.sock.send(buildRequest({ code: 0x01, path: '/sys/dev/status', observe: 'cancel', messageId: mid(), token: sub.token }), this.port, d.address,
          () => setTimeout(() => { try { sub.sock.close(); } catch { /* 已關閉 */ } }, 300));
      } else {
        sub.sock.close();
      }
    } catch { /* socket 已關閉 */ }
  }

  /** 看門狗：太久沒收到通知就重新訂閱 */
  check() {
    for (const d of this.devices) {
      const sub = this.subs.get(d.id);
      if (!sub) { this.subscribe(d); continue; }
      if (Date.now() - sub.lastHeard > this.silenceMs) {
        this.log.error(`清淨機 ${d.id}（${d.address}）超過 ${Math.round(this.silenceMs / 1000)} 秒沒有推送狀態，重新訂閱，保留上一次結果`);
        this.subscribe(d);
      }
    }
  }

  /** intervalMs 只為了相容舊的呼叫方式；實際是持續接收推送 */
  start() {
    this.stop();
    for (const d of this.devices) this.subscribe(d);
    this.timer = setInterval(() => this.check(), this.checkMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const id of [...this.subs.keys()]) this.unsubscribe(id);
  }
}
module.exports = { buildRequest, parseResponse, decryptPayload, toStatus, readStatus, exchange, PhilipsMonitor, PhilipsObserver, FIELDS };
