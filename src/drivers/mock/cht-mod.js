'use strict';

const { MockDriver } = require('./mock-driver');

/**
 * 中華電信 MOD 機上盒（模擬）。電視本身（BenQ）不連網，透過 HDMI 接 MOD，
 * 所以面板控制的是 MOD：開關、頻道、音量。電視的電源要靠 HDMI-CEC 連動（待驗證）。
 */
class MockChtMod extends MockDriver {
  static get type() {
    return 'tv';
  }

  static get schema() {
    return {
      status: [
        { key: 'channel', label: '頻道' },
        { key: 'volume', label: '音量' },
        { key: 'muted', label: '靜音', format: 'bool', true: '是', false: '否' },
      ],
      controls: [
        { key: 'power', label: '電源', type: 'toggle' },
        { key: 'channel', label: '頻道', type: 'range', min: 1, max: 999, step: 1 },
        { key: 'channelDown', label: '頻道 −', type: 'action' },
        { key: 'channelUp', label: '頻道 ＋', type: 'action' },
        { key: 'volume', label: '音量', type: 'range', min: 0, max: 100, step: 1 },
        { key: 'muted', label: '靜音', type: 'toggle' },
      ],
    };
  }

  static initialState() {
    return { power: false, channel: 50, volume: 20, muted: false };
  }

  async applyCommand(key, value) {
    if (key !== 'power') this.requirePower();
    const s = this.state;
    if (key === 'channelUp') s.channel = s.channel >= 999 ? 1 : s.channel + 1;
    else if (key === 'channelDown') s.channel = s.channel <= 1 ? 999 : s.channel - 1;
    else s[key] = value;
    if (key === 'volume' && value > 0) s.muted = false;
  }
}

module.exports = MockChtMod;
