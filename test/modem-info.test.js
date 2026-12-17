'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ModemInfoMonitor, parseModel } = require('../src/modem-info');
const { getDriverClass } = require('../src/drivers');
const { CommandError } = require('../src/drivers/base');

test('從 define.js 或網頁文字解析型號', () => {
  assert.equal(parseModel('var model_name = "RTF8207W";'), 'RTF8207W');
  assert.equal(parseModel('<title>Login</title> RTF8207W 請輸入密碼'), 'RTF8207W');
  assert.equal(parseModel('nothing here'), null);
});

test('數據機：讀到型號就是純資訊卡（無控制項、不開放指令）；讀失敗保留上一次', async () => {
  let fail = false;
  const mon = new ModemInfoMonitor({
    devices: [{ id: 'm', host: '192.168.1.1' }],
    getFn: async (host, path) => {
      assert.equal(path, '/js/define.js');
      if (fail) throw new Error('逾時');
      return 'var model_name="RTF8207W"';
    },
    log: { error() {} },
  });
  const d = new (getDriverClass('mock:cht-modem'))({ id: 'm', name: '數據機', brand: '中華電信', mac: 'a4:97:33:24:3d:d0', driver: 'mock:cht-modem', options: { manufacturer: 'Askey' } });
  assert.equal(d.describe().simulated, true);
  d.attachLiveSource(mon);
  await mon.checkOnce();
  const info = d.describe();
  assert.equal(info.simulated, false);
  assert.equal(info.readOnly, true);
  assert.deepEqual(info.controls, []);
  const st = await d.getState();
  assert.equal(st.modelName, 'RTF8207W');
  assert.equal(st.macAddress, 'A4:97:33:24:3D:D0');
  await assert.rejects(d.applyCommand('reboot'), CommandError);
  fail = true;
  await mon.checkOnce();
  assert.equal((await d.getState()).modelName, 'RTF8207W');
});

test('iPad（probed）：純資訊卡，沒有電量／CPU／網路喚醒', async () => {
  const d = new (getDriverClass('mock:computer'))({ id: 'i', name: 'iPad', mac: '34:ee:16:8c:d8:d9', driver: 'mock:computer', options: { probed: true, initialState: { deviceName: 'iPad Pro 2024', modelCode: 'J720AP' } } });
  const info = d.describe();
  assert.equal(info.simulated, false);
  assert.deepEqual(info.controls, []);
  assert.ok(!info.status.some((f) => ['battery', 'cpuPercent', 'uptimeHours'].includes(f.key)));
  const st = await d.getState();
  assert.equal(st.modelCode, 'J720AP');
  assert.equal(st.macAddress, '34:EE:16:8C:D8:D9');
  await assert.rejects(d.applyCommand('wake'), CommandError);
});
