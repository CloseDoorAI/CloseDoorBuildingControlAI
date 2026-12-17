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

  /** 由 Hub 接上登入頁型號讀取（不登入）：有資料時成為純資訊卡，不提供任何控制 */
  attachLiveSource(monitor) {
    this.liveSource = monitor;
  }

  live() {
    return this.liveSource ? this.liveSource.lookup(this.id) : null;
  }

  describe() {
    const base = super.describe();
    if (!this.live()) return base;
    return {
      ...base,
      simulated: false,
      readOnly: true,
      status: [
        { key: 'modelName', label: '型號' },
        { key: 'manufacturer', label: '製造商' },
        { key: 'operator', label: '電信業者' },
        { key: 'macAddress', label: 'MAC 位址' },
      ],
      controls: [],
    };
  }

  async applyCommand(key) {
    if (this.live()) throw new CommandError('光世代數據機只顯示資訊，不開放線上控制', 409);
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
    const v = this.live();
    if (v) {
      return {
        online: true,
        live: true,
        checkedAt: v.checkedAt,
        power: true,
        modelName: v.modelName,
        manufacturer: this.options.manufacturer || null,
        operator: this.brand || null,
        macAddress: this.mac ? this.mac.toUpperCase() : null,
      };
    }
    const { rebootRemaining, ...rest } = this.state;
    return { ...rest, rebooting: rebootRemaining > 0 };
  }
}

module.exports = MockChtModem;
