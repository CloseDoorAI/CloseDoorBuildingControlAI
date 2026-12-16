'use strict';

const { MockDriver } = require('./mock-driver');
const { CommandError } = require('../base');

const BUILTIN = { id: 'builtin', name: '電腦內建喇叭' };

/**
 * 電腦的藍牙裝置與音訊輸出（模擬）。
 * 藍牙裝置只列出、不控制；可以選擇音樂從哪個輸出裝置播放。
 * 輸出選項會隨已連線的藍牙音訊裝置變動，所以 schema 是每個實例動態產生的。
 */
class MockPcAudio extends MockDriver {
  static get type() {
    return 'audio';
  }

  static initialState() {
    return {
      power: true,
      bluetooth: [
        { id: 'bt-headphones', name: '藍牙耳機', kind: 'audio', connected: true },
        { id: 'bt-speaker', name: '客廳藍牙喇叭', kind: 'audio', connected: true },
        { id: 'bt-mouse', name: '藍牙滑鼠', kind: 'input', connected: true },
        { id: 'bt-phone', name: '手機', kind: 'phone', connected: false },
      ],
      output: 'builtin',
      volume: 40,
    };
  }

  outputs() {
    const bt = this.state.bluetooth.filter((d) => d.kind === 'audio' && d.connected);
    return [BUILTIN, ...bt];
  }

  get schema() {
    return {
      status: [
        { key: 'outputName', label: '目前播放', wide: true },
        { key: 'bluetoothSummary', label: '藍牙裝置（僅顯示）', format: 'list', wide: true },
      ],
      controls: [
        {
          key: 'output',
          label: '音樂輸出到',
          type: 'select',
          options: this.outputs().map((o) => ({ value: o.id, label: o.name })),
        },
        { key: 'volume', label: '音量', type: 'range', min: 0, max: 100, step: 1 },
      ],
    };
  }

  async applyCommand(key, value) {
    this.state[key] = value;
  }

  /** 模擬藍牙裝置連線或斷線（測試與未來的真實驅動事件用） */
  setBluetoothConnected(id, connected) {
    const dev = this.state.bluetooth.find((d) => d.id === id);
    if (!dev) throw new CommandError(`找不到藍牙裝置：${id}`, 404);
    dev.connected = connected;
    // 正在使用的輸出斷線時，退回內建喇叭（與作業系統行為一致）
    if (!this.outputs().some((o) => o.id === this.state.output)) this.state.output = BUILTIN.id;
  }

  async getState() {
    const s = this.state;
    const current = this.outputs().find((o) => o.id === s.output) || BUILTIN;
    return {
      power: true,
      online: true,
      output: current.id,
      outputName: current.name,
      volume: s.volume,
      bluetooth: s.bluetooth.map((d) => ({ ...d })),
      bluetoothSummary: s.bluetooth.map((d) => `${d.name}（${d.connected ? '已連線' : '未連線'}）`),
    };
  }
}

module.exports = MockPcAudio;
