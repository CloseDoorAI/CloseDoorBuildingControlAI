'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getDriverClass } = require('./drivers');
const { CommandError } = require('./drivers/base');

/**
 * Hub：依設定檔建立所有裝置驅動，提供查詢與控制，並推進模擬時間。
 */
class Hub {
  constructor(deviceConfigs) {
    this.devices = new Map();
    for (const config of deviceConfigs) {
      if (this.devices.has(config.id)) throw new Error(`裝置 id 重複：${config.id}`);
      const DriverClass = getDriverClass(config.driver);
      this.devices.set(config.id, new DriverClass(config));
    }
    this.timer = null;
  }

  static fromFile(file) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    return new Hub(raw.devices || []);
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
    return { ...device.describe(), state, error };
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
