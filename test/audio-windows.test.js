'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AudioMonitor, buildScript, parseList, DEVICE_ID } = require('../src/audio-windows');
const { getDriverClass } = require('../src/drivers');

const A = '{0.0.0.00000000}.{aaaaaaaa-1111-2222-3333-444444444444}';
const B = '{0.0.0.00000000}.{bbbbbbbb-1111-2222-3333-444444444444}';
const LIST = JSON.stringify({ default: A, devices: [{ id: A, name: '喇叭 (Realtek)' }, { id: B, name: 'BenQ EX271U' }], volume: 35, muted: false });

function fake(calls) {
  let current = A;
  return async (script) => {
    calls.push(script);
    const last = script.trim().split('\n').pop();
    if (last.includes('SetDefault(')) {
      current = last.includes(B) ? B : A;
      return { ok: true, stdout: 'OK\r\n', stderr: '' };
    }
    if (last.includes('SetVolume(')) return { ok: true, stdout: 'OK\r\n', stderr: '' };
    return { ok: true, stdout: LIST.replace(`"default":"${A}"`, `"default":"${current}"`), stderr: '' };
  };
}

test('解析輸出清單，並過濾格式不對的裝置代號', () => {
  const r = parseList(JSON.stringify({ default: A, devices: [{ id: A, name: 'x' }, { id: "x'; calc", name: 'bad' }], volume: 10 }));
  assert.equal(r.devices.length, 1);
  assert.equal(r.volume, 10);
  assert.ok(DEVICE_ID.test(B));
});

test('讀取、切換預設輸出、調音量（用假的 PowerShell）', async () => {
  const calls = [];
  const mon = new AudioMonitor({ exec: fake(calls), platform: 'win32' });
  await mon.checkOnce();
  assert.equal(mon.get().defaultId, A);
  await mon.setDefault(B);
  assert.equal(mon.get().defaultId, B);
  await mon.setVolume(50);
  await assert.rejects(mon.setVolume(101), /0 到 100/);
  await assert.rejects(mon.setDefault("x'; calc"), /格式不正確/);
  await assert.rejects(mon.setDefault('{0.0.0.00000000}.{cccccccc-1111-2222-3333-444444444444}'), /找不到/);
});

test('非 Windows 不讀取，腳本只含寫死的呼叫', async () => {
  const mon = new AudioMonitor({ exec: async () => { throw new Error('不該被呼叫'); }, platform: 'linux' });
  await mon.checkOnce();
  assert.equal(mon.get(), null);
  assert.match(buildScript('setVolume', '30'), /\[HubAudio\]::SetVolume\(30\)/);
});

test('電腦音樂輸出卡：有實測就不是模擬，輸出選項是真實裝置，控制會呼叫 Windows', async () => {
  const calls = [];
  const mon = new AudioMonitor({ exec: fake(calls), platform: 'win32' });
  await mon.checkOnce();
  const d = new (getDriverClass('mock:pc-audio'))({ id: 'pc-audio', name: '電腦音樂輸出', driver: 'mock:pc-audio' });
  assert.equal(d.describe().simulated, true);
  d.attachAudioSource(mon);
  const info = d.describe();
  assert.equal(info.simulated, false);
  assert.deepEqual(info.controls.find((c) => c.key === 'output').options.map((o) => o.label), ['喇叭 (Realtek)', 'BenQ EX271U']);
  const st = await d.execute('output', B);
  assert.equal(st.outputName, 'BenQ EX271U');
  await assert.rejects(d.execute('output', 'nope'), /不接受/);
  assert.equal((await d.execute('volume', 20)).volume, 35); // 假腳本讀回固定值，確認有走讀回流程
});
