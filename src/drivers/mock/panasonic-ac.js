'use strict';

const { MockDriver, approach, round } = require('./mock-driver');

/** Panasonic 冷氣（模擬） */
class MockPanasonicAc extends MockDriver {
  static get type() {
    return 'aircon';
  }

  static get schema() {
    return {
      status: [
        { key: 'roomTemp', label: '室內溫度', unit: '°C' },
        { key: 'roomHumidity', label: '室內濕度', unit: '%' },
        { key: 'outdoorTemp', label: '室外溫度', unit: '°C' },
      ],
      controls: [
        { key: 'power', label: '電源', type: 'toggle' },
        {
          key: 'mode',
          label: '運轉模式',
          type: 'select',
          options: [
            { value: 'cool', label: '冷氣' },
            { value: 'heat', label: '暖氣' },
            { value: 'dry', label: '除濕' },
            { value: 'fan', label: '送風' },
            { value: 'auto', label: '自動' },
          ],
        },
        { key: 'targetTemp', label: '設定溫度', type: 'range', min: 16, max: 30, step: 0.5, unit: '°C' },
        {
          key: 'fanSpeed',
          label: '風量',
          type: 'select',
          options: [
            { value: 'auto', label: '自動' },
            { value: 'low', label: '弱' },
            { value: 'mid', label: '中' },
            { value: 'high', label: '強' },
          ],
        },
        { key: 'nanoe', label: 'nanoe™ X', type: 'toggle' },
      ],
    };
  }

  static initialState() {
    return {
      power: false,
      mode: 'cool',
      targetTemp: 26,
      fanSpeed: 'auto',
      nanoe: true,
      roomTemp: 28.5,
      roomHumidity: 68,
      outdoorTemp: 31,
    };
  }

  tick(seconds) {
    const s = this.state;
    const rate = 0.02; // 每秒 0.02°C
    let target = s.outdoorTemp - 2; // 關機時室溫漂向接近室外
    if (s.power) {
      // 冷氣 / 暖氣 / 自動：室溫往設定溫度靠近；除濕與送風不調溫
      target = ['cool', 'heat', 'auto'].includes(s.mode) ? s.targetTemp : s.roomTemp;
      if (s.mode === 'dry' || s.mode === 'cool') {
        s.roomHumidity = round(approach(s.roomHumidity, 50, 0.05, seconds));
      }
    } else {
      s.roomHumidity = round(approach(s.roomHumidity, 70, 0.02, seconds));
    }
    s.roomTemp = round(approach(s.roomTemp, target, rate, seconds), 2);
  }

  async getState() {
    return { ...this.state, roomTemp: round(this.state.roomTemp, 1) };
  }
}

module.exports = MockPanasonicAc;
