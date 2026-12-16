'use strict';

const { MockDriver } = require('./mock-driver');

const KIND_LABEL = { speaker: '喇叭', keyboard: '鍵盤', mouse: '滑鼠' };

/**
 * 連在電腦上的藍牙裝置（模擬）：只顯示，不控制。
 * options.kind：speaker / keyboard / mouse；options.host：連在哪台電腦。
 */
class MockBtDevice extends MockDriver {
  static get type() {
    return 'bluetooth';
  }

  static get schema() {
    return {
      status: [
        { key: 'connected', label: '藍牙', format: 'bool', true: '已連線', false: '未連線' },
        { key: 'kindLabel', label: '類型' },
        { key: 'host', label: '連接到' },
      ],
      controls: [],
    };
  }

  static initialState() {
    return { power: true, connected: true };
  }

  get kind() {
    return this.options.kind || 'speaker';
  }

  describe() {
    return { ...super.describe(), kind: this.kind };
  }

  async getState() {
    return {
      ...this.state,
      kindLabel: KIND_LABEL[this.kind] || this.kind,
      host: this.options.host || '電腦',
    };
  }
}

module.exports = MockBtDevice;
