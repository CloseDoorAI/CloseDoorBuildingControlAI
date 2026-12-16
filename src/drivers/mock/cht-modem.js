'use strict';

const { MockDriver, round } = require('./mock-driver');
const { CommandError } = require('../base');

/** 中華電信光世代數據機（小烏龜，模擬） */
class MockChtModem extends MockDriver {
  static get type() {
    return 'modem';
  }

  static get schema() {
    return {
      status: [
        { key: 'internet', label: '網際網路', format: 'bool', true: '已連線', false: '中斷' },
        { key: 'fiber', label: '光纖訊號', format: 'map', map: { ok: '正常', los: '無訊號', rebooting: '重新啟動中' } },
        { key: 'plan', label: '方案' },
        { key: 'uptimeHours', label: '運作時間', unit: '小時' },
      ],
      controls: [
        { key: 'reboot', label: '重新啟動', type: 'action', confirm: '確定要重新啟動中華電信數據機嗎？全家網路會中斷約 2 分鐘。' },
      ],
    };
  }

  static initialState() {
    return { power: true, internet: true, fiber: 'ok', plan: '500M', uptimeHours: 1024 };
  }

  async applyCommand(key) {
    const s = this.state;
    if (s.rebootRemaining > 0) throw new CommandError('數據機重新啟動中，請稍候', 409);
    if (key === 'reboot') {
      s.rebootRemaining = 120;
      s.internet = false;
      s.fiber = 'rebooting';
      s.uptimeHours = 0;
    }
  }

  tick(seconds) {
    const s = this.state;
    if (s.rebootRemaining > 0) {
      s.rebootRemaining -= seconds;
      if (s.rebootRemaining <= 0) {
        delete s.rebootRemaining;
        s.internet = true;
        s.fiber = 'ok';
      }
      return;
    }
    s.uptimeHours = round(s.uptimeHours + seconds / 3600, 2);
  }

  async getState() {
    const { rebootRemaining, ...rest } = this.state;
    return { ...rest, rebooting: rebootRemaining > 0 };
  }
}

module.exports = MockChtModem;
