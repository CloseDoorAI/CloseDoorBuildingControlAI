'use strict';

const { MockDriver } = require('./mock-driver');

const KIND_LABEL = { speaker: '喇叭', keyboard: '鍵盤', mouse: '滑鼠' };

/**
 * 連在電腦上的藍牙裝置：只顯示，不控制。
 * options.kind：speaker / keyboard / mouse；options.host：連在哪台電腦；
 * options.match：在 Windows 藍牙清單裡比對的名稱。
 * 有接上 BluetoothMonitor 且找得到這台時，連線與電量是實測值；否則用模擬值。
 */
class MockBtDevice extends MockDriver {
  static get type() {
    return 'bluetooth';
  }

  static get schema() {
    return {
      status: [
        { key: 'connected', label: '連線', format: 'bool', true: '已連線', false: '未連線' },
        { key: 'via', label: '連線方式' },
        { key: 'battery', label: '電量', unit: '%' },
        { key: 'host', label: '連接到' },
      ],
      controls: [],
    };
  }

  static initialState() {
    return { power: true, connected: true, battery: 80, via: null };
  }

  get kind() {
    return this.options.kind || 'speaker';
  }

  /** 由 Hub 接上真實的藍牙偵測 */
  attachLiveSource(monitor) {
    this.liveSource = monitor;
  }

  live() {
    return this.liveSource ? this.liveSource.lookup(this.options.match || this.name) : null;
  }

  describe() {
    return { ...super.describe(), kind: this.kind, simulated: !this.live() };
  }

  async getState() {
    const live = this.live();
    const base = {
      power: true,
      kindLabel: KIND_LABEL[this.kind] || this.kind,
      host: this.options.host || '電腦',
    };
    if (live) {
      const connected = live.connected === true;
      return { ...base, online: connected, connected, battery: live.battery, via: live.via, live: true, checkedAt: live.checkedAt };
    }
    return { ...base, online: this.state.connected, connected: this.state.connected, battery: this.state.battery, via: null, live: false };
  }
}

module.exports = MockBtDevice;
