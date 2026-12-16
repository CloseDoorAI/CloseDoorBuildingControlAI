'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Hub } = require('../src/hub');
const { createServer } = require('../src/server');

// 寫入測試一律用系統暫存目錄裡的設定檔副本，不碰 config/devices.json
let tmpDir;
let configFile;
let server;
let base;

test.before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdbc-rooms-'));
  configFile = path.join(tmpDir, 'devices.json');
  fs.copyFileSync(path.join(__dirname, '..', 'config', 'devices.json'), configFile);
  server = createServer(Hub.fromFile(configFile));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const send = (method, url, body) => fetch(`${base}${url}`, {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const saved = () => JSON.parse(fs.readFileSync(configFile, 'utf8'));

test('GET /api/devices 附上地點順序與設備種類，每台裝置都有種類', async () => {
  const body = await (await fetch(`${base}/api/devices`)).json();
  assert.deepEqual(body.rooms, ['客廳', '全室', '主臥', '書房', '走廊']);
  const keys = body.categories.map((c) => c.key);
  for (const d of body.devices) assert.ok(keys.includes(d.category), `${d.id} 的種類 ${d.category}`);
  const byId = Object.fromEntries(body.devices.map((d) => [d.id, d.category]));
  assert.equal(byId['living-ac'], 'climate');
  assert.equal(byId['living-purifier'], 'climate');
  assert.equal(byId['living-tv'], 'media');
  assert.equal(byId['pc-audio'], 'media');
  assert.equal(byId['cht-modem'], 'network');
  assert.equal(byId['robot-vacuum'], 'cleaning');
  assert.equal(byId['bedroom-styler'], 'laundry');
});

test('新增、排序地點並寫回設定檔', async () => {
  const res = await send('PUT', '/api/rooms', { rooms: ['書房', '客廳', '全室', '主臥', '走廊', ' 小孩房 '] });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).rooms, ['書房', '客廳', '全室', '主臥', '走廊', '小孩房']);
  assert.deepEqual(saved().rooms, ['書房', '客廳', '全室', '主臥', '走廊', '小孩房']);
  assert.equal(saved().devices.length, 9);
});

test('把裝置移到別的地點', async () => {
  const res = await send('PATCH', '/api/devices/living-tv', { room: '小孩房' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).room, '小孩房');
  assert.equal(saved().devices.find((d) => d.id === 'living-tv').room, '小孩房');
  assert.equal((await send('PATCH', '/api/devices/living-tv', { room: '不存在' })).status, 400);
  assert.equal((await send('PATCH', '/api/devices/nope', { room: '客廳' })).status, 404);
  assert.equal((await send('PATCH', '/api/devices/living-tv', {})).status, 400);
});

test('地點改名會一起更新裝置', async () => {
  const res = await send('POST', '/api/rooms/rename', { from: '書房', to: '工作室' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).rooms[0], '工作室');
  const { devices } = await (await fetch(`${base}/api/devices`)).json();
  assert.equal(devices.filter((d) => d.room === '工作室').length, 3);
  assert.equal(devices.filter((d) => d.room === '書房').length, 0);
  assert.equal(saved().devices.find((d) => d.id === 'cht-modem').room, '工作室');
  assert.equal((await send('POST', '/api/rooms/rename', { from: '工作室', to: '客廳' })).status, 409);
  assert.equal((await send('POST', '/api/rooms/rename', { from: '沒有', to: '新' })).status, 404);
});

test('還有裝置的地點不能刪；空的可以刪；名稱檢查', async () => {
  let res = await send('PUT', '/api/rooms', { rooms: ['工作室', '全室', '主臥', '走廊', '小孩房'] });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /客廳/);
  await send('PATCH', '/api/devices/living-tv', { room: '客廳' });
  res = await send('PUT', '/api/rooms', { rooms: ['工作室', '客廳', '全室', '主臥', '走廊'] });
  assert.equal(res.status, 200);
  assert.deepEqual(saved().rooms, ['工作室', '客廳', '全室', '主臥', '走廊']);
  assert.equal((await send('PUT', '/api/rooms', { rooms: ['客廳', '客廳'] })).status, 400);
  assert.equal((await send('PUT', '/api/rooms', { rooms: ['  '] })).status, 400);
  assert.equal((await send('PUT', '/api/rooms', { rooms: 'x' })).status, 400);
  assert.equal((await send('PUT', '/api/rooms', { rooms: ['一二三四五六七八九十一二三四五六七八九十一'] })).status, 400);
});

test('沒有設定檔的 Hub 也能改地點（不寫檔）', async () => {
  const hub = new Hub([{ id: 'a', driver: 'mock:benq-tv', room: '客廳' }]);
  await hub.setRooms(['客廳', '臥室']);
  const snap = await hub.moveDevice('a', '臥室');
  assert.equal(snap.room, '臥室');
  assert.equal(snap.category, 'media');
});
