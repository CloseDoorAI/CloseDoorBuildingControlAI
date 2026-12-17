'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Hub } = require('../src/hub');
const { createServer } = require('../src/server');

let server;
let base;

test.before(async () => {
  const hub = Hub.fromFile(path.join(__dirname, '..', 'config', 'devices.json'));
  server = createServer(hub);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

const post = (id, body) => fetch(`${base}/api/devices/${id}/commands`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('GET /api/devices 列出所有裝置', async () => {
  const res = await fetch(`${base}/api/devices`);
  assert.equal(res.status, 200);
  const { devices } = await res.json();
  assert.equal(devices.length, 20);
  const brands = devices.map((d) => d.brand);
  for (const b of ['LG', 'BenQ', 'Philips', 'Panasonic', '中華電信', 'ASUS']) assert.ok(brands.some((x) => x.includes(b)), b);
  for (const d of devices) {
    assert.ok(d.state && Array.isArray(d.controls) && Array.isArray(d.status));
  }
});

test('POST 指令會改變狀態，GET 單一裝置可讀回', async () => {
  let res = await post('ac-1', { key: 'power', value: true });
  assert.equal(res.status, 200);
  res = await post('ac-1', { key: 'targetTemp', value: 24 });
  assert.equal((await res.json()).state.targetTemp, 24);
  res = await fetch(`${base}/api/devices/ac-1`);
  const ac = await res.json();
  assert.equal(ac.state.power, true);
  assert.equal(ac.name, '冷氣 1');
});

test('錯誤處理：不存在的裝置、錯誤指令、壞 JSON', async () => {
  assert.equal((await fetch(`${base}/api/devices/nope`)).status, 404);
  assert.equal((await post('nope', { key: 'power', value: true })).status, 404);
  let res = await post('ac-1', { key: 'targetTemp', value: 99 });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /16 到 30/);
  assert.equal((await post('ac-1', '{bad')).status, 400);
  assert.equal((await post('ac-1', {})).status, 400);
  assert.equal((await fetch(`${base}/api/devices/ac-1`, { method: 'DELETE' })).status, 405);
});

test('提供前端靜態檔案並阻擋路徑穿越', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(await res.text(), /家電控制中樞/);
  assert.equal((await fetch(`${base}/app.js`)).status, 200);
  assert.notEqual((await fetch(`${base}/..%2Fpackage.json`)).status, 200);
});

test('裝置帶有種類標籤，五台冷氣都在', async () => {
  const { devices, rooms } = await (await fetch(`${base}/api/devices`)).json();
  assert.equal(devices.filter((d) => d.type === 'aircon').length, 5);
  assert.ok(devices.every((d) => d.category && d.categoryLabel));
  assert.deepEqual([...new Set(devices.map((d) => d.categoryLabel))].sort(),
    ['安全監控', '影音', '清潔', '空調', '網路', '衣物護理', '電腦', '電腦周邊'].sort());
  assert.ok(rooms.includes('未分配'));
  const byId = Object.fromEntries(devices.map((d) => [d.id, d]));
  assert.equal(byId['bt-ue-boom'].categoryLabel, '影音');
  assert.equal(byId['bt-g913'].categoryLabel, '電腦周邊');
  assert.equal(byId['bt-mx-master'].state.kindLabel, '滑鼠');
});

test('修改地點與地點改名', async () => {
  const patch = (id, body) => fetch(`${base}/api/devices/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let res = await patch('ac-2', { room: '  主臥  ' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).room, '主臥');
  assert.equal((await patch('ac-2', { room: '' })).status, 400);
  assert.equal((await patch('ac-2', { room: 'x'.repeat(21) })).status, 400);
  assert.equal((await patch('ac-2', { name: '   ' })).status, 400);
  res = await patch('ac-2', { name: '  客廳  冷氣 ' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).name, '客廳 冷氣');
  assert.equal((await patch('nope', { room: '客廳' })).status, 404);

  res = await fetch(`${base}/api/rooms/rename`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: '主臥', to: '主臥室' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.rooms.includes('主臥室') && !body.rooms.includes('主臥'));
  assert.ok(body.changed >= 2, '電子衣櫥和冷氣 2 都改到');
  const ac2 = await (await fetch(`${base}/api/devices/ac-2`)).json();
  assert.equal(ac2.room, '主臥室');
});

test('Hub 拒絕重複 id 與未知驅動', () => {
  assert.throws(() => new Hub([
    { id: 'a', driver: 'mock:benq-tv' },
    { id: 'a', driver: 'mock:benq-tv' },
  ]), /重複/);
  assert.throws(() => new Hub([{ id: 'a', driver: 'real:unknown' }]), /找不到驅動/);
});
