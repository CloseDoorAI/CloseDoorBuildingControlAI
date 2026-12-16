'use strict';

const { MockDriver } = require('./mock-driver');
const { CommandError } = require('../base');

/** ASUS WiFi 中繼器（模擬） */
class MockAsusRepeater extends MockDriver {
  static get type() {
    return 'repeater';
  }

  static get schema() {
    return {
      status: [
        { key: 'uplink', label: '上游連線', format: 'bool', true: '已連線', false: '中斷' },
        { key: 'signal', label: '上游訊號', unit: '%' },
        { key: 'band', label: '連線頻段' },
        { key: 'clients', label: '連線裝置', unit: '台' },
      ],
      controls: [
        { key: 'wifi', label: 'WiFi 無線網路', type: 'toggle' },
        { key: 'led', label: '指示燈', type: 'toggle' },
        { key: 'reboot', label: '重新啟動', type: 'action', confirm: '確定要重新啟動 ASUS 中繼器嗎？透過它連線的裝置會暫時斷線。' },
      ],
    };
  }

  static initialState() {
    return { power: true, uplink: true, signal: 72, band: '5 GHz', clients: 5, wifi: true, led: true };
  }

  async applyCommand(key, value) {
    const s = this.state;
    if (s.rebootRemaining > 0) throw new CommandError('中繼器重新啟動中，請稍候', 409);
    if (key === 'reboot') {
      s.rebootRemaining = 60;
      s.uplink = false;
      s.clients = 0;
      return;
    }
    s[key] = value;
    if (key === 'wifi') s.clients = value ? 5 : 0;
  }

  tick(seconds) {
    const s = this.state;
    if (s.rebootRemaining > 0) {
      s.rebootRemaining -= seconds;
      if (s.rebootRemaining <= 0) {
        delete s.rebootRemaining;
        s.uplink = true;
        s.clients = s.wifi ? 4 : 0;
      }
      return;
    }
    // 訊號強度小幅擺動
    s.signal = Math.max(40, Math.min(95, s.signal + Math.round((Math.random() - 0.5) * 4)));
  }

  async getState() {
    const { rebootRemaining, ...rest } = this.state;
    return { ...rest, rebooting: rebootRemaining > 0 };
  }
}

module.exports = MockAsusRepeater;
