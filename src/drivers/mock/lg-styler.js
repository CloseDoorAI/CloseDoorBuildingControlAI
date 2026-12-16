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
    return { power: false, phase: 'idle', course: 'standard', remainingMinutes: 0, doorOpen: false };
  }

  async applyCommand(key, value) {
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
