'use strict';

const { MockDriver, approach, round } = require('./mock-driver');

const FAN_CLEAN_RATE = { 1: 0.05, 2: 0.1, 3: 0.2, turbo: 0.4 };

/** Philips 空氣清淨機（模擬） */
class MockPhilipsPurifier extends MockDriver {
  static get type() {
    return 'purifier';
  }

  static get schema() {
    return {
      status: [
        { key: 'pm25', label: 'PM2.5', unit: 'μg/m³' },
        { key: 'airQuality', label: '空氣品質', format: 'map', map: { good: '良好', fair: '普通', poor: '不佳' } },
        { key: 'filterLife', label: '濾網壽命', unit: '%' },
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
    return { power: true, mode: 'auto', fanSpeed: '2', childLock: false, pm25: 18, airQuality: 'fair', filterLife: 76 };
  }

  async applyCommand(key, value) {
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
