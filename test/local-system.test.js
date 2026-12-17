'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { LocalSystemMonitor, parseLocalSystem } = require('../src/local-system');
const { Hub } = require('../src/hub');

const SAMPLE = JSON.stringify({
  battery: 91, batteryStatus: 2, os: 'Microsoft Windows 11 家用版 ', osVersion: '10.0.26300',
  cpuPercent: 12, uptimeHours: 5.4,
});

test('解析電量、充電狀態與系統資訊', () => {
  const s = parseLocalSystem(SAMPLE);
  assert.equal(s.battery, 91);
  assert.equal(s.charging, true);
  assert.equal(s.fullyCharged, false);
  assert.equal(s.os, 'Microsoft Windows 11 家用版');
  assert.equal(s.cpuPercent, 12);
});

test('無電池（桌機）與壞資料', () => {
  const desk = parseLocalSystem(JSON.stringify({ battery: null, batteryStatus: null, os: 'Windows', cpuPercent: 3, uptimeHours: 1 }));
  assert.equal(desk.hasBattery, false);
  assert.equal(desk.charging, null);
  assert.equal(parseLocalSystem('not json'), null);
  assert.equal(parseLocalSystem(JSON.stringify({ battery: 500 })).battery, 100, '超出範圍會被夾住');
});

test('只在 Windows 執行，失敗時保留上次結果', async () => {
  const calls = [];
  let ok = true;
  const exec = async (cmd, args) => { calls.push(cmd); return { ok, stdout: SAMPLE }; };
  const linux = new LocalSystemMonitor({ exec, platform: 'linux' });
  await linux.checkOnce();
  assert.equal(calls.length, 0);

  const win = new LocalSystemMonitor({ exec, platform: 'win32', now: () => new Date('2026-12-16T00:00:00Z') });
  await win.checkOnce();
  assert.equal(win.get().battery, 91);
  ok = false;
  await win.checkOnce();
  assert.equal(win.get().battery, 91, '失敗時不清掉舊值');
});

test('標示 local 的電腦改用實測值；其餘仍是模擬', async () => {
  const hub = new Hub([
    { id: 'pc', name: '電腦', driver: 'mock:computer', options: { local: true } },
    { id: 'other', name: '另一台', driver: 'mock:computer' },
  ]);
  let pc = await hub.getDeviceSnapshot('pc');
  assert.equal(pc.simulated, true);
  assert.equal(pc.state.live, false);

  const mon = new LocalSystemMonitor({ exec: async () => ({ ok: true, stdout: SAMPLE }), platform: 'win32' });
  await mon.checkOnce();
  hub.attachLocalSystem(mon);
  pc = await hub.getDeviceSnapshot('pc');
  assert.equal(pc.simulated, false);
  assert.equal(pc.state.battery, 91);
  assert.equal(pc.state.charging, true);
  assert.equal(pc.state.live, true);
  const other = await hub.getDeviceSnapshot('other');
  assert.equal(other.simulated, true, '沒有 local 標示的電腦維持模擬');
});

test('CPU 使用率改由兩次 CPU 時間快照計算（Windows 效能計數器在這台電腦回 0）', async () => {
  const { cpuPercentBetween, LocalSystemMonitor } = require('../src/local-system');
  assert.equal(cpuPercentBetween({ idle: 100, total: 200 }, { idle: 160, total: 300 }), 40);
  assert.equal(cpuPercentBetween(null, { idle: 1, total: 2 }), null);
  assert.equal(cpuPercentBetween({ idle: 5, total: 5 }, { idle: 5, total: 5 }), null);
  const snaps = [{ idle: 0, total: 0 }, { idle: 75, total: 100 }];
  const mon = new LocalSystemMonitor({
    platform: 'win32',
    cpuSnapshot: () => snaps.shift(),
    exec: async () => ({ ok: true, stdout: JSON.stringify({ battery: 90, batteryStatus: 2, os: 'Windows', cpuPercent: 0, uptimeHours: 1 }) }),
  });
  await mon.checkOnce();
  assert.equal(mon.data.cpuPercent, 25); // 用量測值取代 LoadPercentage 的 0
});
