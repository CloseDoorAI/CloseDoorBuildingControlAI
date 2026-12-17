'use strict';

const { MockDriver, approach, round } = require('./mock-driver');
const { CommandError } = require('../base');

const FAN_CLEAN_RATE = { 1: 0.05, 2: 0.1, 3: 0.2, turbo: 0.4 };

/** Philips 空氣清淨機（模擬） */
class MockPhilipsPurifier extends MockDriver {
  static get type() {
    return 'purifier';
  }

  static get schema() {
    return {
      status: [
        { key: 'power', label: '電源', format: 'bool', true: '運轉中', false: '關機' },
        { key: 'pm25', label: 'PM2.5', unit: 'μg/m³' },
        { key: 'airQuality', label: '空氣品質', format: 'map', map: { good: '良好', fair: '普通', poor: '不佳' } },
        { key: 'filterLife', label: '濾網壽命', unit: '%' },
        { key: 'runtimeHours', label: '已運作時數', unit: '小時' },
      ],
      controls: [
        { key: 'power', label: '電源', type: 'toggle' },
        {
          key: 'mode',
          label: '模式',
          type: 'select',
          options: [
            { value: 'auto', label: '自動' },
            { value: 'sleep', label: '睡眠' },
            { value: 'allergen', label: '過敏原' },
            { value: 'manual', label: '手動' },
          ],
        },
        {
          key: 'fanSpeed',
          label: '風速',
          type: 'select',
          options: [
            { value: '1', label: '1 段' },
            { value: '2', label: '2 段' },
            { value: '3', label: '3 段' },
            { value: 'turbo', label: '渦輪' },
          ],
        },
        { key: 'childLock', label: '兒童鎖', type: 'toggle' },
      ],
    };
  }

  static initialState() {
    return { power: true, mode: 'auto', fanSpeed: '2', childLock: false, pm25: 18, airQuality: 'fair', filterLife: 76, runtimeHours: null };
  }

  /** 由 Hub 接上區網實測（CoAP 5683，唯讀）；有資料時卡片改為實測，控制項保留但停用 */
  attachLiveSource(monitor) {
    this.liveSource = monitor;
  }

  live() {
    return this.liveSource ? this.liveSource.lookup(this.id) : null;
  }

  describe() {
    const base = super.describe();
    return this.live() ? { ...base, simulated: false, readOnly: true } : base;
  }

  async getState() {
    const v = this.live();
    if (!v) return { ...this.state };
    return {
      online: true,
      live: true,
      checkedAt: v.checkedAt,
      power: v.power === true,
      pm25: v.pm25,
      airQuality: v.airQuality,
      filterLife: v.filterLife,
      runtimeHours: v.runtimeHours,
      childLock: v.childLock,
      mode: null, // 模式代碼對照尚未確認，不猜
      fanSpeed: null,
    };
  }

  async applyCommand(key, value) {
    if (this.live()) throw new CommandError('這台清淨機目前只能讀取，尚未開放遠端控制', 409);
    if (key !== 'power') this.requirePower();
    this.state[key] = value;
    if (key === 'fanSpeed') this.state.mode = 'manual';
  }

  effectiveFan() {
    const s = this.state;
    if (s.mode === 'sleep') return '1';
    if (s.mode === 'auto') return s.pm25 > 35 ? '3' : s.pm25 > 12 ? '2' : '1';
    if (s.mode === 'allergen') return '3';
    return s.fanSpeed;
  }

  tick(seconds) {
    const s = this.state;
    if (s.power) {
      const rate = FAN_CLEAN_RATE[this.effectiveFan()];
      s.pm25 = round(approach(s.pm25, 3, rate, seconds));
    } else {
      s.pm25 = round(approach(s.pm25, 40, 0.02, seconds));
    }
    s.airQuality = s.pm25 <= 15 ? 'good' : s.pm25 <= 35 ? 'fair' : 'poor';
  }
}

module.exports = MockPhilipsPurifier;
