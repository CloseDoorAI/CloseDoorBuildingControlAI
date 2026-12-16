'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * 使用者在面板上做的調整（目前是每台裝置的地點），存成 JSON 檔。
 * 與 config/devices.json 分開，更新程式時不會被覆蓋。
 */
class SettingsStore {
  constructor(file) {
    this.file = file ? path.resolve(file) : null;
    this.data = { devices: {}, rooms: [] };
    if (this.file && fs.existsSync(this.file)) {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { devices: {}, rooms: [], ...raw };
    }
  }

  getDevice(id) {
    return this.data.devices[id] || {};
  }

  setDevice(id, patch) {
    this.data.devices[id] = { ...this.getDevice(id), ...patch };
    this.save();
  }

  save() {
    if (!this.file) return; // 未指定檔案時只存在記憶體（測試用）
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { SettingsStore };
