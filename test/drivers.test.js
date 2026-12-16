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
    if (name.startsWith('mock:')) assert.equal(info.simulated, true);
    const state = await d.getState();
    for (const f of info.status) assert.ok(f.key in state, `${name} 狀態缺少 ${f.key}`);
    for (const c of info.controls) {
      assert.ok(['toggle', 'select', 'range', 'action'].includes(c.type), `${name}.${c.key} 類型錯誤`);
      if (c.type !== 'action') assert.ok(c.key in state, `${name} 狀態缺少控制項 ${c.key}`);
      if (c.type === 'select') assert.ok(c.options.some((o) => o.value === state[c.key]), `${name}.${c.key} 初始值不在選項中`);
    }
  }
  assert.deepEqual([...types].sort(), ['aircon', 'audio', 'bluetooth', 'camera', 'computer', 'modem', 'purifier', 'repeater', 'router', 'styler', 'tv', 'vacuum']);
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

test('LG 手持吸塵器：只顯示狀態，無法遠端控制', async () => {
  const v = make('mock:lg-vacuum');
  assert.equal(v.describe().controls.length, 0);
  await assert.rejects(v.execute('start'), /不支援/);
  v.tick(1000);
  let s = await v.getState();
  assert.equal(s.battery, 100);
  assert.equal(s.activity, 'full');
  v.setInUse(true);
  v.tick(10);
  s = await v.getState();
  assert.equal(s.activity, 'inUse');
  assert.equal(s.battery, 97);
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
  assert.deepEqual(opts(), ['builtin', 'bt-ue-boom']);
  await assert.rejects(a.execute('output', 'bt-mx-master'), /不接受/, '滑鼠不是音訊裝置');
  let s = await a.execute('output', 'bt-ue-boom');
  assert.equal(s.outputName, 'UE Boom 喇叭');
  a.setBluetoothConnected('bt-ue-boom', false);
  s = await a.getState();
  assert.equal(s.output, 'builtin');
  assert.ok(!opts().includes('bt-ue-boom'));
  assert.ok(s.bluetoothSummary.some((x) => x.includes('UE Boom 喇叭（未連線）')));
  assert.equal(s.bluetooth.length, 3, '藍牙清單包含未連線與非音訊裝置');
});

test('電腦：離線時可網路喚醒，在線時拒絕', async () => {
  const pc = make('mock:computer', { options: { initialState: { online: false } } });
  await assert.rejects(make('mock:computer').execute('wake'), /已經在線/);
  let s = await pc.execute('wake');
  assert.equal(s.waking, true);
  pc.tick(16);
  s = await pc.getState();
  assert.equal(s.online, true);
});

test('中華電信 MOD：頻道上下循環、關機時不能轉台', async () => {
  const m = make('mock:cht-mod');
  await assert.rejects(m.execute('channelUp'), (err) => err.status === 409);
  await m.execute('power', true);
  await m.execute('channel', 999);
  assert.equal((await m.execute('channelUp')).channel, 1);
  assert.equal((await m.execute('channelDown')).channel, 999);
});

test('網路攝影機是唯讀資訊卡，不接受指令', async () => {
  const cam = make('ip-camera', { options: { initialState: { modelName: 'DCS-8620LH' } } });
  const info = cam.describe();
  assert.equal(info.simulated, false);
  assert.equal(info.readOnly, true);
  assert.equal((await cam.getState()).modelName, 'DCS-8620LH');
  await assert.rejects(cam.applyCommand('power', true), CommandError);
});

test('電腦卡只在有探測資訊時才多出裝置名稱與型號代碼', () => {
  const plain = make('mock:computer').describe().status.map((f) => f.key);
  assert.ok(!plain.includes('modelCode'));
  const ipad = make('mock:computer', { options: { initialState: { deviceName: 'iPad Pro 2024', modelCode: 'J720AP' } } }).describe().status.map((f) => f.key);
  assert.ok(ipad.includes('modelCode') && ipad.includes('deviceName'));
});
