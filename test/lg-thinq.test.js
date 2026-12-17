'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const lg = require('../src/lg-thinq');
const { Hub } = require('../src/hub');

const CRED = { token: 'fake-token-for-test', country: 'TW', clientId: '00000000-0000-4000-8000-000000000000' };
const LIST = [
  { deviceId: 'styler-id', deviceInfo: { deviceType: 'DEVICE_STYLER', modelName: 'S5MB_C41_XXR', alias: 'LG電子衣櫥', reportable: true } },
  { deviceId: 'stick-id', deviceInfo: { deviceType: 'DEVICE_STICK_CLEANER', modelName: 'HWWA9S_F2U', alias: 'LG吸塵器', reportable: true } },
];
const STATES = {
  'styler-id': { runState: { currentState: 'RUNNING' }, remoteControlEnable: { remoteControlEnabled: false }, timer: { remainHour: 0, remainMinute: 25, totalHour: 1, totalMinute: 45 } },
  'stick-id': { runState: { currentState: 'CHARGING_COMPLETE' }, stickCleanerJobMode: { currentJobMode: 'OFF' } },
};

/** 假的 fetch：記錄每次呼叫，依路徑回固定資料 */
function fakeFetch(calls, { list = LIST, status = 200 } = {}) {
  return async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers });
    if (status !== 200) return { ok: false, status, json: async () => ({ error: { code: '1306' } }) };
    const m = /\/devices(?:\/([^/]+)\/state)?$/.exec(url);
    const response = m[1] ? STATES[decodeURIComponent(m[1])] : list;
    return { ok: true, status: 200, json: async () => ({ response }) };
  };
}

function monitor(calls, opts = {}) {
  const mon = new lg.ThinqMonitor({
    fetchFn: fakeFetch(calls, opts),
    credentialFn: async () => (opts.noCred ? null : { ...CRED }),
    now: () => new Date('2026-12-16T18:00:00Z'),
    log: { error() {} },
  });
  mon.types.add('styler');
  mon.types.add('vacuum');
  return mon;
}

test('只送 GET、網址為 TW 的 KIC 區、標頭完整', async () => {
  const calls = [];
  await monitor(calls).checkOnce();
  assert.equal(calls.length, 3); // 清單 + 兩台狀態
  for (const c of calls) {
    assert.equal(c.method, 'GET');
    assert.match(c.url, /^https:\/\/api-kic\.lgthinq\.com\/devices/);
    assert.equal(c.headers.Authorization, `Bearer ${CRED.token}`);
    assert.equal(c.headers['x-country'], 'TW');
    assert.equal(c.headers['x-client-id'], CRED.clientId);
    assert.equal(c.headers['x-api-key'], lg.API_KEY);
    assert.equal(c.headers['x-service-phase'], 'OP');
    assert.equal(c.headers['x-message-id'].length, 22);
  }
});

test('依 LG 的 deviceType 對應面板裝置，並轉成既有欄位', async () => {
  const mon = monitor([]);
  await mon.checkOnce();
  const s = mon.lookup('styler');
  assert.equal(s.modelName, 'S5MB_C41_XXR');
  assert.equal(s.power, true);
  assert.equal(s.phase, 'running');
  assert.equal(s.remainingMinutes, 25);
  assert.equal(s.remoteControl, false);
  const v = mon.lookup('vacuum');
  assert.equal(v.modelName, 'HWWA9S_F2U');
  assert.equal(v.activity, 'full');
  assert.equal(v.battery, null); // LG 沒回報就是 null，不猜
});

test('狀態轉換：關機、充電中、使用中', () => {
  assert.deepEqual(
    { power: lg.stylerFromState({ runState: { currentState: 'POWER_OFF' } }).power, phase: lg.stylerFromState({ runState: { currentState: 'POWER_OFF' } }).phase },
    { power: false, phase: 'idle' },
  );
  assert.equal(lg.vacuumFromState({ runState: { currentState: 'CHARGING' } }).activity, 'charging');
  assert.equal(lg.vacuumFromState({ stickCleanerJobMode: { currentJobMode: 'NORMAL' } }).activity, 'inUse');
  assert.equal(lg.vacuumFromState({ battery: { batteryPercent: 70 } }).battery, 70);
});

test('吸塵器：WORKING 算使用中；電量等級與吸力模式照 LG 回報的值', () => {
  const v = lg.vacuumFromState({ runState: { currentState: 'WORKING' }, stickCleanerJobMode: { currentJobMode: 'TURBO' }, battery: { level: 'MID' } });
  assert.equal(v.activity, 'inUse');
  assert.equal(v.batteryLevel, 'MID');
  assert.equal(v.cleanMode, 'TURBO');
  assert.equal(v.battery, null); // 沒有百分比就不換算
  const idle = lg.vacuumFromState({ runState: { currentState: 'CHARGING_COMPLETE' } });
  assert.equal(idle.batteryLevel, null);
  assert.equal(idle.cleanMode, null);
});

test('同類型有兩台時不對應（避免猜錯）；沒有權杖時不送任何請求', async () => {
  const calls = [];
  const mon = monitor(calls, { list: [LIST[0], { ...LIST[0], deviceId: 'styler-2' }, LIST[1]] });
  await mon.checkOnce();
  assert.equal(mon.lookup('styler'), null);
  assert.ok(mon.lookup('vacuum'));
  const calls2 = [];
  const none = monitor(calls2, { noCred: true });
  await none.checkOnce();
  assert.equal(calls2.length, 0);
  assert.equal(none.lookup('styler'), null);
});

test('權杖失效（401）時丟錯並在下次重新讀權杖', async () => {
  const mon = monitor([], { status: 401 });
  await assert.rejects(() => mon.checkOnce(), /HTTP 401/);
  assert.equal(mon.cred, null);
});

test('接上後：衣櫥與吸塵器改為實測、唯讀，控制項保留；衣櫥拒絕控制；其他裝置不受影響', async () => {
  const hub = new Hub([
    { id: 'st', driver: 'mock:lg-styler', model: '' },
    { id: 'vc', driver: 'mock:lg-vacuum', model: 'LA9T-STEAM' },
    { id: 'ac', driver: 'mock:panasonic-ac' },
  ]);
  const before = (await hub.getDeviceSnapshot('st')).controls.map((c) => c.key);
  const mon = hub.attachThinq(monitor([]));
  assert.deepEqual([...mon.types].sort(), ['styler', 'vacuum']);
  await mon.checkOnce();
  const st = await hub.getDeviceSnapshot('st');
  assert.equal(st.simulated, false);
  assert.equal(st.readOnly, true);
  assert.deepEqual(st.controls.map((c) => c.key), before);
  assert.equal(st.model, 'S5MB_C41_XXR');
  assert.equal(st.state.live, true);
  await assert.rejects(() => hub.command('st', 'power', true), (e) => e.status === 409);
  const vc = await hub.getDeviceSnapshot('vc');
  assert.equal(vc.simulated, false);
  assert.equal(vc.model, 'HWWA9S_F2U · LA9T-STEAM');
  assert.equal(vc.state.activity, 'full');
  assert.equal((await hub.getDeviceSnapshot('ac')).simulated, true);
});

test('沒接 LG 時，衣櫥仍是原本的模擬（行為不變）', async () => {
  const hub = new Hub([{ id: 'st', driver: 'mock:lg-styler' }]);
  const st = await hub.getDeviceSnapshot('st');
  assert.equal(st.simulated, true);
  assert.equal(st.readOnly, undefined);
  await hub.command('st', 'power', true);
  assert.equal((await hub.getDeviceSnapshot('st')).state.power, true);
});

test('衣櫥：階段對照、總時間、預約、警示；未知階段不當成運轉中', () => {
  const f = (state, extra = {}) => lg.stylerFromState({ runState: { currentState: state }, ...extra });
  assert.equal(f('COMPLETE').phase, 'done');
  assert.equal(f('END_COOLING').phase, 'done');
  assert.equal(f('RESERVED').phase, 'idle');
  assert.equal(f('FOTA').phase, 'idle');
  assert.equal(f('PREHEAT').phase, 'running');
  assert.equal(f('SOMETHING_NEW').phase, 'idle');
  assert.equal(f('STEAM').stageText, '蒸氣');
  const r = f('RUNNING', { timer: { totalHour: 1, totalMinute: 45, relativeHourToStop: 0, relativeMinuteToStop: 0 }, error: ['NEED_WATER_REPLENISHMENT', 'WEIRD'] });
  assert.equal(r.totalMinutes, 105);
  assert.equal(r.reservedText, '無預約');
  assert.equal(r.alert, '需加水、WEIRD');
  assert.equal(f('RUNNING', { error: [] }).alert, '無');
  assert.equal(f('RUNNING').alert, null);
});
