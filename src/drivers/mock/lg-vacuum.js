'use strict';

const { MockDriver, round } = require('./mock-driver');
const { CommandError } = require('../base');

const ACTIVITY = {
  docked: '充電座待機',
  charging: '充電中',
  cleaning: '清掃中',
  paused: '暫停',
  returning: '返回充電座',
};

/** LG 掃地機器人（模擬） */
class MockLgVacuum extends MockDriver {
  static get type() {
    return 'vacuum';
  }

  static get schema() {
    return {
      status: [
        { key: 'activity', label: '狀態', format: 'map', map: ACTIVITY },
        { key: 'battery', label: '電量', unit: '%' },
        { key: 'cleanedArea', label: '本次清掃', unit: 'm²' },
      ],
      controls: [
        { key: 'start', label: '開始清掃', type: 'action' },
        { key: 'pause', label: '暫停', type: 'action' },
        { key: 'dock', label: '返回充電', type: 'action' },
        {
          key: 'mode',
          label: '清掃模式',
          type: 'select',
          options: [
            { value: 'auto', label: '自動' },
            { value: 'zigzag', label: '之字形' },
            { value: 'spot', label: '重點清掃' },
            { value: 'edge', label: '沿邊清掃' },
          ],
        },
        {
          key: 'suction',
          label: '吸力',
          type: 'select',
          options: [
            { value: 'normal', label: '標準' },
            { value: 'turbo', label: '強力' },
          ],
        },
      ],
    };
  }

  static initialState() {
    return { power: true, activity: 'docked', battery: 100, cleanedArea: 0, mode: 'auto', suction: 'normal' };
  }

  async applyCommand(key, value) {
    const s = this.state;
    switch (key) {
      case 'start':
        if (s.battery < 10) throw new CommandError('電量不足，請先充電', 409);
        if (s.activity !== 'paused') s.cleanedArea = 0;
        s.activity = 'cleaning';
        break;
      case 'pause':
        if (s.activity !== 'cleaning' && s.activity !== 'returning') {
          throw new CommandError('目前沒有在清掃', 409);
        }
        s.activity = 'paused';
        break;
      case 'dock':
        if (s.activity === 'docked' || s.activity === 'charging') break;
        s.activity = 'returning';
        s.returnRemaining = 20;
        break;
      default:
        s[key] = value;
    }
  }

  tick(seconds) {
    const s = this.state;
    if (s.activity === 'cleaning') {
      const drain = (s.suction === 'turbo' ? 0.2 : 0.1) * seconds;
      s.battery = round(Math.max(0, s.battery - drain));
      s.cleanedArea = round(s.cleanedArea + 0.05 * seconds);
      if (s.battery <= 15) {
        s.activity = 'returning';
        s.returnRemaining = 20;
      }
    } else if (s.activity === 'returning') {
      s.returnRemaining -= seconds;
      if (s.returnRemaining <= 0) {
        delete s.returnRemaining;
        s.activity = s.battery < 100 ? 'charging' : 'docked';
      }
    } else if (s.activity === 'charging') {
      s.battery = round(Math.min(100, s.battery + 0.5 * seconds));
      if (s.battery >= 100) s.activity = 'docked';
    }
  }

  async getState() {
    const { returnRemaining, ...rest } = this.state;
    return rest;
  }
}

module.exports = MockLgVacuum;
