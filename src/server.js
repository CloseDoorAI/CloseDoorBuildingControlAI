'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Hub } = require('./hub');
const { SettingsStore } = require('./settings-store');
const { PresenceMonitor } = require('./presence');
const { BluetoothMonitor } = require('./bluetooth');
const { AudioMonitor } = require('./audio-windows');
const { LocalSystemMonitor } = require('./local-system');
const { LanAcMonitor } = require('./panasonic-lan');
const { PhilipsMonitor } = require('./philips-coap');
const { UpnpInfoMonitor } = require('./upnp-info');
const { ModemInfoMonitor } = require('./modem-info');
const { ThinqMonitor } = require('./lg-thinq');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};
const MAX_BODY = 16 * 1024;

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('請求內容過大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('JSON 格式錯誤'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 403, { error: '禁止存取' });
  fs.readFile(file, (err, data) => {
    if (err) return sendJson(res, 404, { error: '找不到檔案' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
}

/**
 * API：
 *   GET  /api/devices                列出所有裝置（含狀態）
 *   GET  /api/devices/:id            單一裝置
 *   POST /api/devices/:id/commands   body: { "key": "power", "value": true }
 *   PATCH /api/devices/:id           body: { "room": "客廳" } 或 { "name": "冷氣 客廳" }
 *   GET  /api/rooms                  所有地點
 *   POST /api/rooms                  body: { "name": "書房" }   新增地點
 *   POST /api/rooms/rename           body: { "from": "書房", "to": "工作室" }
 */
function createServer(hub) {
  return http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      if (pathname === '/api/devices' && req.method === 'GET') {
        return sendJson(res, 200, { devices: await hub.listDevices(), rooms: hub.rooms() });
      }
      if (pathname === '/api/rooms' && req.method === 'GET') {
        return sendJson(res, 200, { rooms: hub.rooms() });
      }
      if (pathname === '/api/rooms' && req.method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, hub.addRoom(body.name));
      }
      if (pathname === '/api/rooms/rename' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (typeof body.from !== 'string') return sendJson(res, 400, { error: '缺少原本的地點 from' });
        return sendJson(res, 200, hub.renameRoom(body.from, body.to));
      }
      const m = pathname.match(/^\/api\/devices\/([\w-]+)(\/commands)?$/);
      if (m) {
        const [, id, isCommand] = m;
        if (!isCommand && req.method === 'GET') return sendJson(res, 200, await hub.getDeviceSnapshot(id));
        if (!isCommand && req.method === 'PATCH') {
          const body = await readJsonBody(req);
          if (!('room' in body) && !('name' in body)) return sendJson(res, 400, { error: '只能修改 room（地點）或 name（名稱）' });
          let snapshot;
          if ('name' in body) snapshot = await hub.setName(id, body.name);
          if ('room' in body) snapshot = await hub.setRoom(id, body.room);
          return sendJson(res, 200, snapshot);
        }
        if (isCommand && req.method === 'POST') {
          const body = await readJsonBody(req);
          if (typeof body.key !== 'string') return sendJson(res, 400, { error: '缺少指令 key' });
          return sendJson(res, 200, await hub.command(id, body.key, body.value));
        }
        return sendJson(res, 405, { error: '不支援的方法' });
      }
      if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: '找不到 API' });
      if (req.method !== 'GET') return sendJson(res, 405, { error: '不支援的方法' });
      return serveStatic(req, res, pathname);
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500) console.error(err);
      return sendJson(res, status, { error: err.message });
    }
  });
}

if (require.main === module) {
  // 面板若意外停止，把原因附加寫入 .data\\panel-error.log，方便事後查
  const errLog = path.join(__dirname, '..', '.data', 'panel-error.log');
  const logCrash = (kind, err) => {
    try {
      require('node:fs').mkdirSync(path.dirname(errLog), { recursive: true });
      require('node:fs').appendFileSync(errLog, `${new Date().toISOString()} ${kind}: ${err && err.stack ? err.stack : err}\n`);
    } catch { /* 記錄失敗也不能讓面板更糟 */ }
  };
  process.on('uncaughtException', (err) => { logCrash('uncaughtException', err); console.error(err); process.exit(1); });
  process.on('unhandledRejection', (err) => { logCrash('unhandledRejection', err); console.error(err); });
  const configFile = process.env.DEVICES_CONFIG || path.join(__dirname, '..', 'config', 'devices.json');
  const settingsFile = process.env.SETTINGS_FILE || path.join(__dirname, '..', '.data', 'device-settings.json');
  const hub = Hub.fromFile(configFile, { settings: new SettingsStore(settingsFile) });
  hub.startSimulation();
  if (process.env.PRESENCE !== '0') {
    hub.attachPresence(new PresenceMonitor(hub.devices)).start(Number(process.env.PRESENCE_INTERVAL_MS) || 30000);
  }
  if (process.env.LOCAL_SYSTEM !== '0' && process.platform === 'win32') {
    hub.attachLocalSystem(new LocalSystemMonitor()).start(Number(process.env.LOCAL_SYSTEM_INTERVAL_MS) || 60000);
  }
  if (process.env.AUDIO_OUTPUT !== '0' && process.platform === 'win32') {
    hub.attachAudio(new AudioMonitor()).start(Number(process.env.AUDIO_INTERVAL_MS) || 60000);
  }
  if (process.env.BLUETOOTH !== '0' && process.platform === 'win32') {
    hub.attachBluetooth(new BluetoothMonitor()).start(Number(process.env.BLUETOOTH_INTERVAL_MS) || 60000);
  }
  // Panasonic 冷氣：區網唯讀（TaiSEIA 57223，不需帳號）；一次只讀一台，間隔至少 60 秒（5 台 × 9 項一輪約 25 到 30 秒）
  if (process.env.PANASONIC_LAN !== '0') {
    hub.attachPanasonicLan(new LanAcMonitor()).start(Math.max(60000, Number(process.env.PANASONIC_LAN_INTERVAL_MS) || 60000));
  }
  // Philips 清淨機：區網唯讀（CoAP 5683）
  if (process.env.PHILIPS_LAN !== '0') {
    hub.attachPhilips(new PhilipsMonitor()).start(Math.max(60000, Number(process.env.PHILIPS_INTERVAL_MS) || 60000));
  }
  // LG 電子衣櫥、手持吸塵器：ThinQ Connect 官方 API，唯讀（只 GET），權杖存在 .data\.cert\（DPAPI 加密）
  if (process.env.LG_THINQ !== '0' && process.platform === 'win32') {
    hub.attachThinq(new ThinqMonitor()).start(Math.max(60000, Number(process.env.LG_THINQ_INTERVAL_MS) || 120000));
  }
  // 無線分享器等：UPnP 描述檔（不需登入的公開資訊，只讀型號與序號）
  // 數據機：登入頁公開的型號（只 GET /js/define.js，不登入）
  if (process.env.MODEM_INFO !== '0') {
    hub.attachModemInfo(new ModemInfoMonitor()).start(Math.max(60000, Number(process.env.MODEM_INFO_INTERVAL_MS) || 600000));
  }
  if (process.env.UPNP_INFO !== '0') {
    hub.attachUpnpInfo(new UpnpInfoMonitor()).start(Math.max(60000, Number(process.env.UPNP_INFO_INTERVAL_MS) || 600000));
  }
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  createServer(hub).listen(port, host, () => {
    console.log(`家電控制中樞已啟動：http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}

module.exports = { createServer };
