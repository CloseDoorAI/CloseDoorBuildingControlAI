'use strict';

const { MockDriver, approach, round } = require('./mock-driver');
const { CommandError } = require('../base');

/** 區網讀到的代碼 → 卡片欄位（代碼對照見 src/panasonic-lan.js） */
const LIVE_MODE = { 0: 'cool', 1: 'dry', 2: 'fan', 3: 'auto', 4: 'heat', 5: 'cool' };
const MODE_TEXT = { cool: '冷氣', dry: '除濕', fan: '送風', auto: '自動', heat: '暖氣' };
const LIVE_FAN = { 0: 'auto', 1: 'low', 2: 'low', 3: 'mid', 4: 'high', 5: 'high' };

/** 實測時可寫的項目：面板指令 → TaiSEIA 項目與值（只列已確認格式的項目） */
const MODE_CODE = { cool: 0, dry: 1, fan: 2, auto: 3, heat: 4 };
const LIVE_WRITE = {
  power: { item: 0x00, encode: (v) => (v ? 1 : 0) },
  mode: { item: 0x01, encode: (v) => MODE_CODE[v] },
  targetTemp: { item: 0x03, encode: (v) => Math.round(Number(v)) },
};

function liveToState(v) {
  return {
    online: true,
    live: true,
    checkedAt: v.checkedAt,
    power: v.power === 1,
    mode: LIVE_MODE[v.mode] ?? null,
    modeText: MODE_TEXT[LIVE_MODE[v.mode]] ?? '未知',
    fanSpeed: LIVE_FAN[v.fan] ?? null,
    targetTemp: v.targetTemp,
    roomTemp: v.roomTemp,
    roomHumidity: null, // 此機型區網不提供濕度
    outdoorTemp: v.outdoorTemp,
  };
}

/** Panasonic 冷氣（區網實測；無實測時為模擬） */
class MockPanasonicAc extends MockDriver {
  static get type() {
    return 'aircon';
  }

  static get schema() {
    return {
      status: [
        { key: 'power', label: '電源', format: 'bool', true: '運轉中', false: '關機' },
        { key: 'modeText', label: '模式' },
        { key: 'targetTemp', label: '設定溫度', unit: '°C' },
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
      modeText: '冷氣',
      targetTemp: 26,
      fanSpeed: 'auto',
      nanoe: true,
      roomTemp: 28.5,
      roomHumidity: 68,
      outdoorTemp: 31,
    };
  }

  /** 由 Hub 接上區網實測（TaiSEIA 57223）；有資料時卡片改為實測、不可操作 */
  attachLiveSource(monitor) {
    this.liveSource = monitor;
  }

  live() {
    return this.liveSource ? this.liveSource.lookup(this.id) : null;
  }

  describe() {
    const live = this.live();
    const base = super.describe();
    if (!live) return base;
    // 控制項全部保留（版面不變）：電源、模式、設定溫度可寫，其餘（風量、nanoe）尚未確認寫入格式，單項停用
    const controls = base.controls.map((c) => {
      if (c.key === 'targetTemp') return { ...c, step: 1 }; // 冷氣只收整數度
      return LIVE_WRITE[c.key] ? c : { ...c, readOnly: true };
    });
    return { ...base, simulated: false, controls };
  }

  async applyCommand(key, value) {
    if (!this.live()) return super.applyCommand(key, value);
    const spec = LIVE_WRITE[key];
    if (!spec || !this.liveSource || typeof this.liveSource.write !== 'function') {
      throw new CommandError('這個項目目前只能讀取，尚未開放控制', 409);
    }
    try {
      await this.liveSource.write(this.id, spec.item, spec.encode(value));
    } catch (err) {
      throw new CommandError(`冷氣控制失敗：${err.message}`, 502);
    }
    return undefined;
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
    const live = this.live();
    if (live) return liveToState(live);
    return { ...this.state, roomTemp: round(this.state.roomTemp, 1), modeText: MODE_TEXT[this.state.mode] ?? '未知' };
  }
}

module.exports = MockPanasonicAc;
