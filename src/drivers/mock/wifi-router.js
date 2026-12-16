'use strict';

const { MockDriver, round } = require('./mock-driver');
const { CommandError } = require('../base');

/** WiFi 分享器（模擬） */
class MockWifiRouter extends MockDriver {
  static get type() {
    return 'router';
  }

  static get schema() {
    return {
      status: [
        { key: 'internet', label: '網際網路', format: 'bool', true: '已連線', false: '中斷' },
        { key: 'clients', label: '連線裝置', unit: '台' },
        { key: 'downloadMbps', label: '下載', unit: 'Mbps' },
        { key: 'uptimeHours', label: '運作時間', unit: '小時' },
      ],
      controls: [
        { key: 'wifi', label: 'WiFi 無線網路', type: 'toggle' },
        { key: 'guestWifi', label: '訪客網路', type: 'toggle' },
        { key: 'reboot', label: '重新啟動', type: 'action', confirm: '確定要重新啟動分享器嗎？家中所有裝置會暫時斷線。' },
      ],
    };
  }

  static initialState() {
    return {
      power: true,
      internet: true,
      wifi: true,
      guestWifi: false,
      clients: 14,
      downloadMbps: 85.3,
      uptimeHours: 312,
    };
  }

  async applyCommand(key, value) {
    const s = this.state;
    if (s.rebootRemaining > 0) throw new CommandError('分享器重新啟動中，請稍候', 409);
    if (key === 'reboot') {
      s.rebootRemaining = 30;
      s.internet = false;
      s.clients = 0;
      s.downloadMbps = 0;
      s.uptimeHours = 0;
      return;
    }
    s[key] = value;
    if (key === 'wifi' && !value) s.clients = 2; // 只剩有線裝置
  }

  tick(seconds) {
    const s = this.state;
    if (s.rebootRemaining > 0) {
      s.rebootRemaining -= seconds;
      if (s.rebootRemaining <= 0) {
        delete s.rebootRemaining;
        s.internet = true;
        s.clients = s.wifi ? 12 : 2;
      }
      return;
    }
    if (s.internet) {
      s.uptimeHours = round(s.uptimeHours + seconds / 3600, 2);
      s.downloadMbps = round(Math.max(0, 60 + Math.random() * 60));
    }
  }

  async getState() {
    const { rebootRemaining, ...rest } = this.state;
    return { ...rest, rebooting: rebootRemaining > 0 };
  }
}

module.exports = MockWifiRouter;
