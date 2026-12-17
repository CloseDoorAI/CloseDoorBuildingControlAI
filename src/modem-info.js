'use strict';

const https = require('node:https');

/**
 * 讀取數據機登入頁公開的型號（不登入、不送表單、只有 GET）。
 * 數據機用自簽憑證，所以只對設定檔指定的這個區網 IP 略過憑證驗證，且只讀 /js/define.js 這一個路徑。
 */

/** 從 define.js 內容找出 model_name；找不到再從網頁文字找 RTF 開頭的型號 */
function parseModel(text) {
  const s = String(text);
  const m = /model_name\s*[=:]\s*["']?([A-Za-z0-9_.-]{3,30})/.exec(s) || /\b(RTF\d{4}[A-Za-z0-9]*)\b/.exec(s);
  return m ? m[1] : null;
}

function httpsGetInsecure(host, path, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = https.get({ host, path, timeout: timeoutMs, rejectUnauthorized: false }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; if (data.length > 200000) req.destroy(new Error('內容太大')); });
      res.on('end', () => resolve(data));
    });
    req.on('timeout', () => req.destroy(new Error('逾時')));
    req.on('error', reject);
  });
}

/** devices：[{ id, host }]，每台只讀 /js/define.js */
class ModemInfoMonitor {
  constructor({ devices = [], getFn = httpsGetInsecure, now = () => new Date(), log = console } = {}) {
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
          const model = parseModel(await this.getFn(d.host, '/js/define.js'));
          if (!model) throw new Error('頁面裡找不到型號');
          this.values.set(d.id, { modelName: model, checkedAt: this.now().toISOString() });
        } catch (err) {
          this.log.error(`數據機 ${d.id}（${d.host}）型號讀取失敗：${err.message}，保留上一次結果`);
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
    const run = () => this.checkOnce().catch((err) => this.log.error(`數據機讀取錯誤：${err.message}`));
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { ModemInfoMonitor, parseModel };
