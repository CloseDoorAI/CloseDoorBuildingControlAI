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

test('GET /api/devices 列出九台裝置', async () => {
  const res = await fetch(`${base}/api/devices`);
  assert.equal(res.status, 200);
  const { devices } = await res.json();
  assert.equal(devices.length, 9);
  const brands = devices.map((d) => d.brand);
  for (const b of ['LG', 'BenQ', 'Philips', 'Panasonic', '中華電信', 'ASUS']) assert.ok(brands.includes(b));
  for (const d of devices) {
    assert.ok(d.state && Array.isArray(d.controls) && Array.isArray(d.status));
  }
});

test('POST 指令會改變狀態，GET 單一裝置可讀回', async () => {
  let res = await post('living-ac', { key: 'power', value: true });
  assert.equal(res.status, 200);
  res = await post('living-ac', { key: 'targetTemp', value: 24 });
  assert.equal((await res.json()).state.targetTemp, 24);
  res = await fetch(`${base}/api/devices/living-ac`);
  const ac = await res.json();
  assert.equal(ac.state.power, true);
  assert.equal(ac.name, '客廳冷氣');
});

test('錯誤處理：不存在的裝置、錯誤指令、壞 JSON', async () => {
  assert.equal((await fetch(`${base}/api/devices/nope`)).status, 404);
  assert.equal((await post('nope', { key: 'power', value: true })).status, 404);
  let res = await post('living-ac', { key: 'targetTemp', value: 99 });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /16 到 30/);
  assert.equal((await post('living-ac', '{bad')).status, 400);
  assert.equal((await post('living-ac', {})).status, 400);
  assert.equal((await fetch(`${base}/api/devices/living-ac`, { method: 'DELETE' })).status, 405);
});

test('提供前端靜態檔案並阻擋路徑穿越', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(await res.text(), /家電控制中樞/);
  assert.equal((await fetch(`${base}/app.js`)).status, 200);
  assert.notEqual((await fetch(`${base}/..%2Fpackage.json`)).status, 200);
});

test('Hub 拒絕重複 id 與未知驅動', () => {
  assert.throws(() => new Hub([
    { id: 'a', driver: 'mock:benq-tv' },
    { id: 'a', driver: 'mock:benq-tv' },
  ]), /重複/);
  assert.throws(() => new Hub([{ id: 'a', driver: 'real:unknown' }]), /找不到驅動/);
});
