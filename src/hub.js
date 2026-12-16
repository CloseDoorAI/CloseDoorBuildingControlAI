'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { getDriverClass } = require('./drivers');
const { CommandError } = require('./drivers/base');
const { listCategories } = require('./categories');

const MAX_ROOM_NAME = 20;

function normalizeRoomName(name) {
  if (typeof name !== 'string') throw new CommandError('地點名稱必須是文字');
  const trimmed = name.trim();
  if (!trimmed) throw new CommandError('地點名稱不能空白');
  if ([...trimmed].length > MAX_ROOM_NAME) throw new CommandError(`地點名稱最多 ${MAX_ROOM_NAME} 個字`);
  return trimmed;
}

/**
 * Hub：依設定檔建立所有裝置驅動，提供查詢與控制，並推進模擬時間。
 * 地點（rooms）可在面板上新增、改名、排序、刪除，並把裝置移到別的地點；
 * 有指定設定檔時，變更會寫回該檔。
 */
class Hub {
  /**
   * @param {object[]} deviceConfigs
   * @param {{ rooms?: string[], file?: string, raw?: object }} [options]
   */
  constructor(deviceConfigs, options = {}) {
    this.devices = new Map();
    for (const config of deviceConfigs) {
      if (this.devices.has(config.id)) throw new Error(`裝置 id 重複：${config.id}`);
      const DriverClass = getDriverClass(config.driver);
      this.devices.set(config.id, new DriverClass(config));
    }
    this.file = options.file || null;
    this.raw = options.raw || { devices: deviceConfigs };
    // 地點順序：設定檔的 rooms 優先，再補上裝置用到但清單裡沒有的地點
    this.rooms = [];
    for (const r of [...(options.rooms || []), ...deviceConfigs.map((c) => c.room)]) {
      if (typeof r === 'string' && r.trim() && !this.rooms.includes(r.trim())) this.rooms.push(r.trim());
    }
    this.saving = Promise.resolve();
    this.timer = null;
  }

  static fromFile(file) {
    const resolved = path.resolve(file);
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'));
    return new Hub(raw.devices || [], { rooms: raw.rooms, file: resolved, raw });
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

  /** 給前端的分組資訊：地點順序與設備種類 */
  layout() {
    return { rooms: [...this.rooms], categories: listCategories() };
  }

  async getDeviceSnapshot(id) {
    return this.snapshot(this.getDevice(id));
  }

  async command(id, key, value) {
    const device = this.getDevice(id);
    await device.execute(key, value);
    return this.snapshot(device);
  }

  // ---- 地點管理 ----

  devicesInRoom(room) {
    return [...this.devices.values()].filter((d) => d.room === room);
  }

  /** 把裝置移到另一個地點（地點必須已存在） */
  async moveDevice(id, room) {
    const device = this.getDevice(id);
    const name = normalizeRoomName(room);
    if (!this.rooms.includes(name)) throw new CommandError(`沒有「${name}」這個地點，請先新增`);
    device.room = name;
    await this.save();
    return this.snapshot(device);
  }

  /**
   * 設定完整的地點清單（新增、排序、刪除都用這個）。
   * 還有裝置的地點不能刪除。
   */
  async setRooms(rooms) {
    if (!Array.isArray(rooms)) throw new CommandError('rooms 必須是陣列');
    const next = rooms.map(normalizeRoomName);
    const dup = next.find((r, i) => next.indexOf(r) !== i);
    if (dup) throw new CommandError(`地點重複：${dup}`);
    for (const r of this.rooms) {
      if (!next.includes(r) && this.devicesInRoom(r).length) {
        throw new CommandError(`「${r}」還有 ${this.devicesInRoom(r).length} 台裝置，請先把裝置移到其他地點`, 409);
      }
    }
    this.rooms = next;
    await this.save();
    return this.layout();
  }

  /** 地點改名，該地點的裝置一起更新 */
  async renameRoom(from, to) {
    const oldName = normalizeRoomName(from);
    const newName = normalizeRoomName(to);
    const idx = this.rooms.indexOf(oldName);
    if (idx === -1) throw new CommandError(`找不到地點：${oldName}`, 404);
    if (oldName !== newName && this.rooms.includes(newName)) throw new CommandError(`已經有「${newName}」這個地點`, 409);
    this.rooms[idx] = newName;
    for (const d of this.devicesInRoom(oldName)) d.room = newName;
    await this.save();
    return this.layout();
  }

  /** 把地點與裝置位置寫回設定檔（先寫暫存檔再改名，避免寫到一半損毀）；多個請求依序寫入 */
  save() {
    if (!this.file) return Promise.resolve();
    const run = async () => {
      for (const entry of this.raw.devices || []) {
        const device = this.devices.get(entry.id);
        if (device) entry.room = device.room;
      }
      const { rooms: _old, ...rest } = this.raw;
      const out = { rooms: [...this.rooms], ...rest }; // rooms 放最前面，方便手動編輯
      const tmp = `${this.file}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
      await fs.promises.rename(tmp, this.file);
    };
    this.saving = this.saving.then(run, run);
    return this.saving;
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
