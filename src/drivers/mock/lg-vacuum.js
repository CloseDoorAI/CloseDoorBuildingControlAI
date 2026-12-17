'use strict';

const { MockDriver, round } = require('./mock-driver');

const ACTIVITY = {
  charging: '充電中',
  full: '已充飽',
  inUse: '使用中',
  idle: '未充電',
};

/** LG ThinQ 回報的電量等級與吸力模式（實測時才有值） */
const BATTERY_LEVEL = { HIGH: '高', MID: '中', LOW: '低', WARNING: '電量不足' };
const CLEAN_MODE = { OFF: '未使用', NORMAL: '一般', HIGH: '強', TURBO: '渦輪', MOP: '拖地', AUTO: '自動' };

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
        { key: 'batteryLevel', label: '電量等級', format: 'map', map: BATTERY_LEVEL },
        { key: 'cleanMode', label: '吸力模式', format: 'map', map: CLEAN_MODE },
        { key: 'filterCleanDue', label: '濾網', format: 'bool', true: '該清洗了', false: '正常' },
        { key: 'lastUsedMinutes', label: '上次使用', unit: '分鐘' },
      ],
      controls: [],
    };
  }

  static initialState() {
    return { power: true, activity: 'charging', battery: 64, batteryLevel: null, cleanMode: null, filterCleanDue: false, lastUsedMinutes: 12 };
  }

  /** 由 Hub 接上 LG ThinQ 實測（唯讀）；有資料時卡片改為實測 */
  attachThinqSource(monitor) {
    this.thinqSource = monitor;
  }

  live() {
    return this.thinqSource ? this.thinqSource.lookup(this.constructor.type) : null;
  }

  describe() {
    const base = super.describe();
    const v = this.live();
    if (!v) return base;
    const model = [v.modelName, base.model && base.model !== v.modelName ? base.model : null].filter(Boolean).join(' · ');
    return { ...base, model, simulated: false, readOnly: true };
  }

  async getState() {
    const v = this.live();
    if (!v) return { ...this.state };
    return {
      online: true,
      live: true,
      checkedAt: v.checkedAt,
      power: true,
      activity: v.activity,
      battery: v.battery,
      batteryLevel: v.batteryLevel,
      cleanMode: v.cleanMode,
      filterCleanDue: v.filterCleanDue,
      lastUsedMinutes: v.lastUsedMinutes,
    };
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
