'use strict';

const { MockDriver } = require('./mock-driver');
const { CommandError } = require('../base');

const COURSES = [
  { value: 'standard', label: '標準', minutes: 39 },
  { value: 'quick', label: '快速', minutes: 20 },
  { value: 'sanitize', label: '除菌', minutes: 99 },
  { value: 'dry', label: '烘乾', minutes: 60 },
  { value: 'pants', label: '褲線', minutes: 48 },
];

const PHASE = { idle: '待機', running: '運轉中', paused: '暫停', done: '完成' };

/** LG 電子衣櫥 Styler（模擬） */
class MockLgStyler extends MockDriver {
  static get type() {
    return 'styler';
  }

  static get schema() {
    return {
      status: [
        { key: 'phase', label: '狀態', format: 'map', map: PHASE },
        { key: 'remainingMinutes', label: '剩餘時間', unit: '分鐘' },
        { key: 'doorOpen', label: '門', format: 'bool', true: '開啟', false: '關閉' },
        { key: 'remoteControl', label: '遠端控制', format: 'bool', true: '已開啟', false: '未開啟（需在機器上開啟）' },
        { key: 'stageText', label: '運轉階段' },
        { key: 'totalMinutes', label: '總行程時間', unit: '分鐘' },
        { key: 'reservedText', label: '預約完成' },
        { key: 'alert', label: '警示' },
      ],
      controls: [
        { key: 'power', label: '電源', type: 'toggle' },
        {
          key: 'course',
          label: '行程',
          type: 'select',
          options: COURSES.map(({ value, label }) => ({ value, label })),
        },
        { key: 'start', label: '開始', type: 'action' },
        { key: 'pause', label: '暫停', type: 'action' },
      ],
    };
  }

  static initialState() {
    return { power: false, phase: 'idle', course: 'standard', remainingMinutes: 0, doorOpen: false, remoteControl: true, stageText: null, totalMinutes: null, reservedText: null, alert: null };
  }

  /** 由 Hub 接上 LG ThinQ 實測（唯讀）；有資料時卡片改為實測，控制項保留但停用 */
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
      power: v.power,
      phase: v.phase,
      course: null, // 行程代碼對照尚未確認，不猜
      remainingMinutes: v.remainingMinutes,
      doorOpen: v.doorOpen,
      remoteControl: v.remoteControl,
      stageText: v.stageText,
      totalMinutes: v.totalMinutes,
      reservedText: v.reservedText,
      alert: v.alert,
    };
  }

  async applyCommand(key, value) {
    if (this.live()) throw new CommandError('這台電子衣櫥目前只能讀取，尚未開放遠端控制', 409);
    const s = this.state;
    if (key === 'power') {
      s.power = value;
      if (!value) {
        s.phase = 'idle';
        s.remainingMinutes = 0;
      }
      return;
    }
    this.requirePower();
    switch (key) {
      case 'course':
        if (s.phase === 'running') throw new CommandError('運轉中無法更換行程，請先暫停', 409);
        s.course = value;
        if (s.phase === 'paused') {
          s.phase = 'idle';
          s.remainingMinutes = 0;
        }
        break;
      case 'start':
        if (s.doorOpen) throw new CommandError('請先關上門', 409);
        if (s.phase !== 'paused') {
          s.remainingMinutes = COURSES.find((c) => c.value === s.course).minutes;
        }
        s.phase = 'running';
        break;
      case 'pause':
        if (s.phase !== 'running') throw new CommandError('目前沒有在運轉', 409);
        s.phase = 'paused';
        break;
      default:
        s[key] = value;
    }
  }

  /** 為了展示效果，模擬時間 1 秒 = 1 分鐘 */
  tick(seconds) {
    const s = this.state;
    if (s.phase !== 'running') return;
    s.remainingMinutes = Math.max(0, s.remainingMinutes - seconds);
    if (s.remainingMinutes === 0) s.phase = 'done';
  }
}

module.exports = MockLgStyler;
