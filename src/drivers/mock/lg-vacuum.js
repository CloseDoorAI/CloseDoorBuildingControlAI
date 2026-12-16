'use strict';

const { MockDriver, round } = require('./mock-driver');

const ACTIVITY = {
  charging: '充電中',
  full: '已充飽',
  inUse: '使用中',
  idle: '未充電',
};

/**
 * LG 手持式無線吸塵器（模擬）。
 * 手持式吸塵器需要人拿著用，無法遠端啟動，所以只提供狀態（電量、充電、濾網），沒有控制項。
 */
class MockLgVacuum extends MockDriver {
  static get type() {
    return 'vacuum';
  }

  static get schema() {
    return {
      status: [
        { key: 'activity', label: '狀態', format: 'map', map: ACTIVITY },
        { key: 'battery', label: '電量', unit: '%' },
        { key: 'filterCleanDue', label: '濾網', format: 'bool', true: '該清洗了', false: '正常' },
        { key: 'lastUsedMinutes', label: '上次使用', unit: '分鐘' },
      ],
      controls: [],
    };
  }

  static initialState() {
    return { power: true, activity: 'charging', battery: 64, filterCleanDue: false, lastUsedMinutes: 12 };
  }

  /** 模擬裝置回報使用狀態（測試與未來的真實驅動事件用） */
  setInUse(inUse) {
    this.state.activity = inUse ? 'inUse' : 'charging';
    if (inUse) this.state.lastUsedMinutes = 0;
  }

  tick(seconds) {
    const s = this.state;
    if (s.activity === 'inUse') {
      s.battery = round(Math.max(0, s.battery - 0.3 * seconds));
      s.lastUsedMinutes = round(s.lastUsedMinutes + seconds / 60);
      if (s.battery === 0) s.activity = 'idle';
    } else if (s.activity === 'charging') {
      s.battery = round(Math.min(100, s.battery + 0.2 * seconds));
      if (s.battery >= 100) s.activity = 'full';
    }
  }
}

module.exports = MockLgVacuum;
