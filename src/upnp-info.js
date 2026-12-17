'use strict';

const http = require('node:http');

/**
 * 讀取 UPnP 裝置描述檔（不需登入，裝置自己對區網公開的資訊）。
 * 只送一個 GET；解析型號、序號、製造商等欄位。不送任何控制或設定。
 */

const FIELDS = ['friendlyName', 'manufacturer', 'modelName', 'modelNumber', 'modelDescription', 'serialNumber'];

function decodeXml(text) {
  return String(text)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .trim();
}

/** 從描述檔 XML 取出需要的欄位（缺的欄位是 null） */
function parseDescription(xml) {
  const out = {};
  for (const name of FIELDS) {
    const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(String(xml));
    out[name] = m && decodeXml(m[1]) ? decodeXml(m[1]) : null;
  }
  return out;
}

function httpGet(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; if (data.length > 200000) req.destroy(new Error('描述檔太大')); });
      res.on('end', () => resolve(data));
    });
    req.on('timeout', () => req.destroy(new Error('逾時')));
    req.on('error', reject);
  });
}

/** 定時讀取。devices：[{ id, url }]，只讀 http:// 的區網位址。 */
class UpnpInfoMonitor {
  constructor({ devices = [], getFn = httpGet, now = () => new Date(), log = console } = {}) {
    this.devices = devices;
    this.getFn = getFn;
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
          const info = parseDescription(await this.getFn(d.url));
          this.values.set(d.id, { ...info, checkedAt: this.now().toISOString() });
        } catch (err) {
          this.log.error(`UPnP 描述檔 ${d.id}（${d.url}）讀取失敗：${err.message}，保留上一次結果`);
        }
      }
    } finally {
      this.running = false;
    }
  }

  lookup(id) {
    return this.values.get(id) || null;
  }

  start(intervalMs = 600000) {
    this.stop();
    const run = () => this.checkOnce().catch((err) => this.log.error(`UPnP 讀取錯誤：${err.message}`));
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { UpnpInfoMonitor, parseDescription };
