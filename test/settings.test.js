'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Hub } = require('../src/hub');
const { SettingsStore } = require('../src/settings-store');

const configs = [
  { id: 'tv', name: '電視', room: '客廳', driver: 'mock:benq-tv' },
  { id: 'ac', name: '冷氣', room: '客廳', driver: 'mock:panasonic-ac' },
];

test('地點修改會存檔，重新啟動後仍保留', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-settings-'));
  const file = path.join(dir, 'sub', 'device-settings.json');
  try {
    const hub = new Hub(configs, { settings: new SettingsStore(file) });
    await hub.setRoom('tv', '主臥');
    hub.renameRoom('客廳', '起居室');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(saved.devices, { tv: { room: '主臥' }, ac: { room: '起居室' } });

    const again = new Hub(configs, { settings: new SettingsStore(file) });
    assert.deepEqual(again.rooms(), ['主臥', '起居室']);
    assert.equal((await again.getDeviceSnapshot('ac')).room, '起居室');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('改名為既有地點等於合併；找不到地點回 404', () => {
  const hub = new Hub([...configs, { id: 'p', room: '書房', driver: 'mock:philips-purifier' }]);
  hub.renameRoom('書房', '客廳');
  assert.deepEqual(hub.rooms(), ['客廳']);
  assert.throws(() => hub.renameRoom('不存在', '客廳'), (err) => err.status === 404);
});

test('裝置名稱修改會存檔並在重新啟動後保留，空白名稱會被拒絕', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-name-'));
  const file = path.join(dir, 'device-settings.json');
  try {
    const hub = new Hub(configs, { settings: new SettingsStore(file) });
    const updated = await hub.setName('ac', '  客廳   冷氣  ');
    assert.equal(updated.name, '客廳 冷氣');
    await assert.rejects(() => hub.setName('ac', '   '), /名稱不能空白/);
    await assert.rejects(() => hub.setName('ac', 'x'.repeat(31)), /名稱最多 30 個字/);

    const again = new Hub(configs, { settings: new SettingsStore(file) });
    assert.equal((await again.getDeviceSnapshot('ac')).name, '客廳 冷氣');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('可以新增沒有裝置的地點，重新啟動後仍在，並可改名或合併', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-room-'));
  const file = path.join(dir, 'device-settings.json');
  try {
    const hub = new Hub(configs, { settings: new SettingsStore(file) });
    assert.deepEqual(hub.addRoom('  書房  ').rooms, ['客廳', '書房']);
    hub.addRoom('書房');
    assert.deepEqual(hub.rooms(), ['客廳', '書房']);
    assert.throws(() => hub.addRoom('   '), /地點不能空白/);

    const again = new Hub(configs, { settings: new SettingsStore(file) });
    assert.deepEqual(again.rooms(), ['客廳', '書房']);

    again.renameRoom('書房', '工作室');
    assert.deepEqual(again.rooms(), ['客廳', '工作室']);
    again.renameRoom('工作室', '客廳');
    assert.deepEqual(again.rooms(), ['客廳']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
