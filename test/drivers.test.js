'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DeviceDriver, CommandError } = require('../src/drivers/base');
const { getDriverClass, listDrivers } = require('../src/drivers');

const make = (driver, extra = {}) => new (getDriverClass(driver))({ id: 't', name: '測試', driver, ...extra });

test('每個模擬驅動都有合法的 schema 與初始狀態', async () => {
  const types = new Set();
  for (const name of listDrivers()) {
    const d = make(name);
    const info = d.describe();
    assert.ok(info.type && info.type !== 'generic', `${name} 缺少 type`);
    types.add(info.type);
    assert.equal(info.simulated, true);
    const state = await d.getState();
    for (const f of info.status) assert.ok(f.key in state, `${name} 狀態缺少 ${f.key}`);
    for (const c of info.controls) {
      assert.ok(['toggle', 'select', 'range', 'action'].includes(c.type), `${name}.${c.key} 類型錯誤`);
      if (c.type !== 'action') assert.ok(c.key in state, `${name} 狀態缺少控制項 ${c.key}`);
      if (c.type === 'select') assert.ok(c.options.some((o) => o.value === state[c.key]), `${name}.${c.key} 初始值不在選項中`);
    }
  }
  assert.deepEqual([...types].sort(), ['aircon', 'audio', 'modem', 'purifier', 'repeater', 'router', 'styler', 'tv', 'vacuum']);
});

test('基底類別依 schema 驗證指令', async () => {
  const ac = make('mock:panasonic-ac');
  await ac.execute('power', true);
  await assert.rejects(ac.execute('nope', 1), CommandError);
  await assert.rejects(ac.execute('power', 'yes'), /true 或 false/);
  await assert.rejects(ac.execute('mode', 'turbo'), /不接受/);
  await assert.rejects(ac.execute('targetTemp', 40), /16 到 30/);
  await assert.rejects(ac.execute('targetTemp', 24.3), /間距/);
  const state = await ac.execute('targetTemp', 24.5);
  assert.equal(state.targetTemp, 24.5);
});

test('未覆寫的 DeviceDriver 會清楚報錯', async () => {
  const d = new DeviceDriver({ id: 'x' });
  await assert.rejects(d.getState(), /尚未實作/);
  assert.throws(() => new DeviceDriver({}), /缺少 id/);
});

test('關機時只能操作電源', async () => {
  const tv = make('mock:benq-tv');
  await assert.rejects(tv.execute('volume', 30), (err) => err.status === 409);
  await tv.execute('power', true);
  const s = await tv.execute('volume', 30);
  assert.equal(s.volume, 30);
});

test('Panasonic 冷氣：室溫逐漸接近設定溫度', async () => {
  const ac = make('mock:panasonic-ac');
  await ac.execute('power', true);
  await ac.execute('targetTemp', 25);
  const before = (await ac.getState()).roomTemp;
  ac.tick(60);
  const after = (await ac.getState()).roomTemp;
  assert.ok(after < before, '冷氣模式應降溫');
  ac.tick(10000);
  assert.equal((await ac.getState()).roomTemp, 25);
});

test('Philips 清淨機：開機後 PM2.5 下降，調風速會切到手動', async () => {
  const p = make('mock:philips-purifier', { options: { initialState: { pm25: 50 } } });
  p.tick(100);
  const s = await p.getState();
  assert.ok(s.pm25 < 50);
  assert.equal((await p.execute('fanSpeed', 'turbo')).mode, 'manual');
  await p.execute('power', false);
  const pm = (await p.getState()).pm25;
  p.tick(100);
  assert.ok((await p.getState()).pm25 > pm, '關機後空氣變差');
});

test('LG 掃地機器人：清掃、暫停、返回充電流程', async () => {
  const v = make('mock:lg-vacuum');
  await assert.rejects(v.execute('pause'), /沒有在清掃/);
  assert.equal((await v.execute('start')).activity, 'cleaning');
  v.tick(100);
  let s = await v.getState();
  assert.ok(s.battery < 100 && s.cleanedArea > 0);
  assert.equal((await v.execute('pause')).activity, 'paused');
  assert.equal((await v.execute('dock')).activity, 'returning');
  v.tick(30);
  s = await v.getState();
  assert.equal(s.activity, 'charging');
  assert.ok(!('returnRemaining' in s), '內部欄位不應外露');
  v.tick(1000);
  assert.equal((await v.getState()).activity, 'docked');
});

test('LG 掃地機器人：低電量自動回充，電量不足無法啟動', async () => {
  const v = make('mock:lg-vacuum', { options: { initialState: { battery: 16 } } });
  await v.execute('start');
  v.tick(20);
  assert.equal((await v.getState()).activity, 'returning');
  const low = make('mock:lg-vacuum', { options: { initialState: { battery: 5 } } });
  await assert.rejects(low.execute('start'), /電量不足/);
});

test('LG 電子衣櫥：行程倒數與運轉中不可換行程', async () => {
  const st = make('mock:lg-styler');
  await st.execute('power', true);
  await st.execute('course', 'quick');
  let s = await st.execute('start');
  assert.equal(s.remainingMinutes, 20);
  await assert.rejects(st.execute('course', 'dry'), /運轉中/);
  st.tick(5);
  assert.equal((await st.execute('pause')).remainingMinutes, 15);
  s = await st.execute('start');
  assert.equal(s.remainingMinutes, 15, '暫停後繼續不重設時間');
  st.tick(100);
  assert.equal((await st.getState()).phase, 'done');
});

test('WiFi 分享器：重新啟動期間拒絕指令，結束後恢復', async () => {
  const r = make('mock:wifi-router');
  let s = await r.execute('reboot');
  assert.equal(s.rebooting, true);
  assert.equal(s.internet, false);
  await assert.rejects(r.execute('guestWifi', true), /重新啟動中/);
  r.tick(31);
  s = await r.getState();
  assert.equal(s.rebooting, false);
  assert.equal(s.internet, true);
  assert.equal((await r.execute('guestWifi', true)).guestWifi, true);
});

test('中華電信數據機：重新啟動約 2 分鐘後恢復連線', async () => {
  const m = make('mock:cht-modem');
  let s = await m.execute('reboot');
  assert.equal(s.internet, false);
  assert.equal(s.fiber, 'rebooting');
  await assert.rejects(m.execute('reboot'), /重新啟動中/);
  m.tick(60);
  assert.equal((await m.getState()).internet, false);
  m.tick(61);
  s = await m.getState();
  assert.equal(s.internet, true);
  assert.equal(s.rebooting, false);
});

test('ASUS 中繼器：關閉 WiFi 後無連線裝置，重新啟動後恢復上游', async () => {
  const r = make('mock:asus-repeater');
  assert.equal((await r.execute('wifi', false)).clients, 0);
  await r.execute('wifi', true);
  let s = await r.execute('reboot');
  assert.equal(s.uplink, false);
  await assert.rejects(r.execute('led', false), /重新啟動中/);
  r.tick(61);
  s = await r.getState();
  assert.equal(s.uplink, true);
  assert.equal(s.rebooting, false);
});

test('電腦音訊：只能選已連線的藍牙音訊裝置，斷線時退回內建喇叭', async () => {
  const a = make('mock:pc-audio');
  const opts = () => a.describe().controls.find((c) => c.key === 'output').options.map((o) => o.value);
  assert.deepEqual(opts(), ['builtin', 'bt-headphones', 'bt-speaker']);
  await assert.rejects(a.execute('output', 'bt-mouse'), /不接受/, '滑鼠不是音訊裝置');
  await assert.rejects(a.execute('output', 'bt-phone'), /不接受/, '未連線的裝置不能選');
  let s = await a.execute('output', 'bt-speaker');
  assert.equal(s.outputName, '客廳藍牙喇叭');
  a.setBluetoothConnected('bt-speaker', false);
  s = await a.getState();
  assert.equal(s.output, 'builtin');
  assert.ok(!opts().includes('bt-speaker'));
  assert.ok(s.bluetoothSummary.some((x) => x.includes('客廳藍牙喇叭（未連線）')));
  assert.equal(s.bluetooth.length, 4, '藍牙清單包含未連線與非音訊裝置');
});
