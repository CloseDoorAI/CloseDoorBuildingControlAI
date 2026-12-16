'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Hub } = require('./hub');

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
 *   PATCH /api/devices/:id           body: { "room": "客廳" }  把裝置移到另一個地點
 *   GET  /api/rooms                  地點順序與設備種類
 *   PUT  /api/rooms                  body: { "rooms": ["客廳", ...] }  新增／排序／刪除地點
 *   POST /api/rooms/rename           body: { "from": "書房", "to": "工作室" }
 */
function createServer(hub) {
  return http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    try {
      if (pathname === '/api/devices' && req.method === 'GET') {
        return sendJson(res, 200, { devices: await hub.listDevices(), ...hub.layout() });
      }
      if (pathname === '/api/rooms') {
        if (req.method === 'GET') return sendJson(res, 200, hub.layout());
        if (req.method === 'PUT') return sendJson(res, 200, await hub.setRooms((await readJsonBody(req)).rooms));
        return sendJson(res, 405, { error: '不支援的方法' });
      }
      if (pathname === '/api/rooms/rename') {
        if (req.method !== 'POST') return sendJson(res, 405, { error: '不支援的方法' });
        const body = await readJsonBody(req);
        return sendJson(res, 200, await hub.renameRoom(body.from, body.to));
      }
      const m = pathname.match(/^\/api\/devices\/([\w-]+)(\/commands)?$/);
      if (m) {
        const [, id, isCommand] = m;
        if (!isCommand && req.method === 'GET') return sendJson(res, 200, await hub.getDeviceSnapshot(id));
        if (!isCommand && req.method === 'PATCH') {
          const body = await readJsonBody(req);
          if (body.room === undefined) return sendJson(res, 400, { error: '缺少 room' });
          return sendJson(res, 200, await hub.moveDevice(id, body.room));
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
  const configFile = process.env.DEVICES_CONFIG || path.join(__dirname, '..', 'config', 'devices.json');
  const hub = Hub.fromFile(configFile);
  hub.startSimulation();
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  createServer(hub).listen(port, host, () => {
    console.log(`家電控制中樞已啟動：http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}

module.exports = { createServer };
