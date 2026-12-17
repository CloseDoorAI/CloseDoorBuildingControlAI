'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getDriverClass } = require('./drivers');
const { CommandError } = require('./drivers/base');
const { categoryOf } = require('./categories');
const { SettingsStore } = require('./settings-store');

const MAX_ROOM_LENGTH = 20;

const MAX_NAME_LENGTH = 30;

function normalizeRoom(value) {
  if (typeof value !== 'string') throw new CommandError('地點必須是文字');
  const room = value.trim().replace(/\s+/g, ' ');
  if (!room) throw new CommandError('地點不能空白');
  if (room.length > MAX_ROOM_LENGTH) throw new CommandError(`地點最多 ${MAX_ROOM_LENGTH} 個字`);
  return room;
}

function normalizeName(value) {
  if (typeof value !== 'string') throw new CommandError('名稱必須是文字');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name) throw new CommandError('名稱不能空白');
  if (name.length > MAX_NAME_LENGTH) throw new CommandError(`名稱最多 ${MAX_NAME_LENGTH} 個字`);
  return name;
}

/**
 * Hub：依設定檔建立所有裝置驅動，提供查詢與控制，並推進模擬時間。
 */
class Hub {
  /**
   * @param {object[]} deviceConfigs config/devices.json 的 devices
   * @param {{ settings?: SettingsStore }} [opts] 使用者調整（地點）的存放處
   */
  constructor(deviceConfigs, opts = {}) {
    this.settings = opts.settings || new SettingsStore(null);
    this.presence = null; // 由 attachPresence() 接上真實的在線偵測
    this.devices = new Map();
    for (const config of deviceConfigs) {
      if (this.devices.has(config.id)) throw new Error(`裝置 id 重複：${config.id}`);
      const DriverClass = getDriverClass(config.driver);
      const device = new DriverClass(config);
      const saved = this.settings.getDevice(config.id);
      if (saved.room) device.room = saved.room;
      if (saved.name) device.name = saved.name;
      this.devices.set(config.id, device);
    }
    this.timer = null;
  }

  static fromFile(file, opts) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    return new Hub(raw.devices || [], opts);
  }

  /** 接上 PresenceMonitor（真實的區網在線偵測） */
  attachPresence(monitor) {
    this.presence = monitor;
    return monitor;
  }

  /** 接上 BluetoothMonitor：藍牙裝置卡片改用實測的連線與電量 */
  /** 接上 AudioMonitor：「電腦音樂輸出」改用這台電腦的真實輸出裝置與音量 */
  attachAudio(monitor) {
    for (const device of this.devices.values()) {
      if (typeof device.attachAudioSource === 'function') device.attachAudioSource(monitor);
    }
    return monitor;
  }

  attachBluetooth(monitor) {
    const matches = [];
    for (const device of this.devices.values()) {
      if (typeof device.attachLiveSource === 'function') {
        device.attachLiveSource(monitor);
        matches.push(device.options.match || device.name);
      }
    }
    // 只查面板上有的藍牙裝置，避免逐一讀取全部藍牙節點太慢
    if (Array.isArray(monitor.matches) && monitor.matches.length === 0) monitor.matches = matches;
    return monitor;
  }

  /** 接上 UPnP 描述檔讀取（不需登入）：options.upnpUrl 有設定的裝置改用實測資訊 */
  attachUpnpInfo(monitor) {
    const devices = [];
    for (const device of this.devices.values()) {
      if (typeof device.attachLiveSource === 'function' && device.options.upnpUrl) {
        device.attachLiveSource(monitor);
        devices.push({ id: device.id, url: device.options.upnpUrl });
      }
    }
    monitor.devices = devices;
    return monitor;
  }

  /** 接上數據機登入頁型號讀取：options.infoHost 有設定的裝置改成純資訊卡 */
  attachModemInfo(monitor) {
    const devices = [];
    for (const device of this.devices.values()) {
      if (typeof device.attachLiveSource === 'function' && device.options.infoHost && device.constructor.type === 'modem') {
        device.attachLiveSource(monitor);
        devices.push({ id: device.id, host: device.options.infoHost });
      }
    }
    monitor.devices = devices;
    return monitor;
  }

  /** 接上清淨機區網讀取（CoAP，唯讀）：有 address 的 Philips 清淨機改用實測值 */
  attachPhilips(monitor) {
    const devices = [];
    for (const device of this.devices.values()) {
      if (typeof device.attachLiveSource === 'function' && device.driverName === 'mock:philips-purifier' && device.address) {
        device.attachLiveSource(monitor);
        devices.push({ id: device.id, address: device.address });
      }
    }
    monitor.devices = devices;
    return monitor;
  }

  /** 接上冷氣區網讀取（TaiSEIA）：有 address 的冷氣改用實測值 */
  attachPanasonicLan(monitor) {
    const devices = [];
    for (const device of this.devices.values()) {
      if (typeof device.attachLiveSource === 'function' && device.constructor.type === 'aircon' && device.address) {
        device.attachLiveSource(monitor);
        devices.push({ id: device.id, address: device.address });
      }
    }
    monitor.devices = devices;
    return monitor;
  }

  /** 接上 LG ThinQ 讀取（官方 API，唯讀）：LG 電子衣櫥與手持吸塵器改用實測值 */
  attachThinq(monitor) {
    for (const device of this.devices.values()) {
      if (typeof device.attachThinqSource === 'function') {
        device.attachThinqSource(monitor);
        monitor.types.add(device.constructor.type);
      }
    }
    return monitor;
  }

  /** 接上 LocalSystemMonitor：標示 local 的電腦改用實測的電量與系統資訊 */
  attachLocalSystem(monitor) {
    for (const device of this.devices.values()) {
      if (device.options.local === true && typeof device.attachLocalSource === 'function') {
        device.attachLocalSource(monitor);
      }
    }
    return monitor;
  }

  /** 目前用到的所有地點，依裝置設定順序 */
  rooms() {
    const saved = this.settings.data.rooms || [];
    return [...new Set([...[...this.devices.values()].map((d) => d.room), ...saved].filter(Boolean))];
  }

  /** 新增地點（不必先指定裝置）；已存在則不重複 */
  addRoom(value) {
    const room = normalizeRoom(value);
    if (!this.rooms().includes(room)) {
      this.settings.data.rooms = [...(this.settings.data.rooms || []), room];
      this.settings.save();
    }
    return { rooms: this.rooms() };
  }

  /** 修改單一裝置的地點（可填新地點） */
  async setRoom(id, value) {
    const device = this.getDevice(id);
    device.room = normalizeRoom(value);
    this.settings.setDevice(id, { room: device.room });
    return this.snapshot(device);
  }

  /** 修改裝置顯示名稱（存在使用者設定，不改 config） */
  async setName(id, value) {
    const device = this.getDevice(id);
    device.name = normalizeName(value);
    this.settings.setDevice(id, { name: device.name });
    return this.snapshot(device);
  }

  /** 把某個地點改名，所有在該地點的裝置一起改；改成既有地點等於合併 */
  renameRoom(from, to) {
    const target = normalizeRoom(to);
    const affected = [...this.devices.values()].filter((d) => d.room === from);
    const known = this.rooms().includes(from);
    if (!known) throw new CommandError(`找不到地點：${from}`, 404);
    const saved = (this.settings.data.rooms || []).filter((r) => r !== from);
    this.settings.data.rooms = [...new Set([...saved, ...(target !== from ? [target] : [])])];
    for (const device of affected) {
      device.room = target;
      this.settings.data.devices[device.id] = { ...this.settings.getDevice(device.id), room: target };
    }
    this.settings.save();
    return { rooms: this.rooms(), changed: affected.length };
  }

  getDevice(id) {
    const device = this.devices.get(id);
    if (!device) throw new CommandError(`找不到裝置：${id}`, 404);
    return device;
  }

  async snapshot(device) {
    let state;
    let error = null;
    try {
      state = await device.getState();
    } catch (err) {
      state = { online: false };
      error = err.message;
    }
    const category = categoryOf(device.constructor.type, device.kind);
    const presence = this.presence ? this.presence.get(device.id) : null;
    return { ...device.describe(), category: category.id, categoryLabel: category.label, presence, state, error };
  }

  async listDevices() {
    return Promise.all([...this.devices.values()].map((d) => this.snapshot(d)));
  }

  async getDeviceSnapshot(id) {
    return this.snapshot(this.getDevice(id));
  }

  async command(id, key, value) {
    const device = this.getDevice(id);
    await device.execute(key, value);
    return this.snapshot(device);
  }

  /** 推進所有模擬裝置的時間；真實驅動沒有 tick 就略過 */
  tick(seconds = 1) {
    for (const device of this.devices.values()) {
      if (typeof device.tick === 'function') device.tick(seconds);
    }
  }

  startSimulation(intervalMs = 1000) {
    this.stopSimulation();
    this.timer = setInterval(() => this.tick(intervalMs / 1000), intervalMs);
    this.timer.unref();
  }

  stopSimulation() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { Hub };
