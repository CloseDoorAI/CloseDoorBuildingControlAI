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
        { id: 'bt-ue-boom', name: 'UE Boom 喇叭', kind: 'audio', connected: true },
        { id: 'bt-mx-master', name: 'MX Master 3S 滑鼠', kind: 'input', connected: true },
        { id: 'bt-g913', name: 'G913 鍵盤', kind: 'input', connected: true },
      ],
      output: 'builtin',
      volume: 40,
    };
  }

  outputs() {
    const bt = this.state.bluetooth.filter((d) => d.kind === 'audio' && d.connected);
    return [BUILTIN, ...bt];
  }

  /** 由 Hub 接上 Windows 音訊監控：有資料時改成實測，輸出清單與音量都是這台電腦真的狀態 */
  attachAudioSource(monitor) {
    this.audioSource = monitor;
  }

  live() {
    return this.audioSource ? this.audioSource.get() : null;
  }

  describe() {
    return { ...super.describe(), simulated: !this.live() };
  }

  get schema() {
    const v = this.live();
    if (v) {
      return {
        status: [{ key: 'outputName', label: '目前播放', wide: true }],
        controls: [
          { key: 'output', label: '音樂輸出到', type: 'select', options: v.devices.map((d) => ({ value: d.id, label: d.name })) },
          { key: 'volume', label: '音量', type: 'range', min: 0, max: 100, step: 1, readOnly: v.volume === null },
        ],
      };
    }
    return {
      status: [
        { key: 'outputName', label: '目前播放', wide: true },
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
    if (this.live()) {
      try {
        if (key === 'output') await this.audioSource.setDefault(value);
        else if (key === 'volume') await this.audioSource.setVolume(value);
        else throw new CommandError(`不支援的指令：${key}`);
      } catch (err) {
        if (err instanceof CommandError) throw err;
        throw new CommandError(err.message, 502);
      }
      return;
    }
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
    const v = this.live();
    if (v) {
      const cur = v.devices.find((d) => d.id === v.defaultId) || null;
      return {
        power: true,
        online: true,
        live: true,
        checkedAt: v.checkedAt,
        output: cur ? cur.id : null,
        outputName: cur ? cur.name : null,
        volume: v.volume,
        muted: v.muted,
        bluetooth: [],
        bluetoothSummary: [],
      };
    }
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
