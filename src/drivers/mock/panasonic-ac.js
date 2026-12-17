'use strict';

const { MockDriver, approach, round } = require('./mock-driver');
const { CommandError } = require('../base');

/** 區網讀到的代碼 → 卡片欄位（代碼對照見 src/panasonic-lan.js） */
const LIVE_MODE = { 0: 'cool', 1: 'dry', 2: 'fan', 3: 'auto', 4: 'heat', 5: 'cool' };
const MODE_TEXT = { cool: '冷氣', dry: '除濕', fan: '送風', auto: '自動', heat: '暖氣' };
// 風量：0 自動、1~5 = 20%~100%（沿用 TaiSEIA 的標示）
const LIVE_FAN_OPTIONS = [
  { value: '0', label: '自動' }, { value: '1', label: '20%' }, { value: '2', label: '40%' },
  { value: '3', label: '60%' }, { value: '4', label: '80%' }, { value: '5', label: '100%' },
];

/** 實測時可寫的項目：面板指令 → TaiSEIA 項目與值（只列已確認格式的項目） */
const MODE_CODE = { cool: 0, dry: 1, fan: 2, auto: 3, heat: 4 };
const LIVE_WRITE = {
  fanSpeed: { item: 0x02, encode: (v) => Number(v) },
  nanoe: { item: 0x08, encode: (v) => (v ? 1 : 0) },
  econavi: { item: 0x1b, encode: (v) => (v ? 1 : 0) },
  moldPrevention: { item: 0x17, encode: (v) => (v ? 1 : 0) },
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
    fanSpeed: Number.isInteger(v.fan) ? String(v.fan) : null,
    nanoe: v.nanoe === null || v.nanoe === undefined ? null : v.nanoe === 1,
    econavi: v.econavi === null || v.econavi === undefined ? null : v.econavi === 1,
    moldPrevention: v.moldPrevention === null || v.moldPrevention === undefined ? null : v.moldPrevention === 1,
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
        { key: 'econavi', label: 'ECONAVI', type: 'toggle' },
        { key: 'moldPrevention', label: '乾燥防霉', type: 'toggle' },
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
      econavi: false,
      moldPrevention: false,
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
      if (c.key === 'fanSpeed') return { ...c, options: LIVE_FAN_OPTIONS, readOnly: !Number.isInteger(live.fan) };
      // 這台冷氣不支援的開關（讀回為空）就單項停用
      if (['nanoe', 'econavi', 'moldPrevention'].includes(c.key)) return { ...c, readOnly: live[c.key] === null || live[c.key] === undefined };
      return LIVE_WRITE[c.key] ? c : { ...c, readOnly: true };
    });
    return { ...base, simulated: false, controls };
  }

  validateCommand(key, value) {
    // 實測時風量有 6 段（自動與 20%~100%），和模擬用的 4 段不同
    if (key === 'fanSpeed' && this.live()) {
      if (!LIVE_FAN_OPTIONS.some((o) => o.value === value)) throw new CommandError(`風量不接受「${value}」`);
      return value;
    }
    return super.validateCommand(key, value);
  }

  async applyCommand(key, value) {
    if (!this.live()) return super.applyCommand(key, value);
    const spec = LIVE_WRITE[key];
    const live = this.live();
    const unsupported = (['nanoe', 'econavi', 'moldPrevention'].includes(key) && (live[key] === null || live[key] === undefined))
      || (key === 'fanSpeed' && !Number.isInteger(live.fan));
    if (unsupported) throw new CommandError('這台冷氣不支援這個項目，只能讀取', 409);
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
