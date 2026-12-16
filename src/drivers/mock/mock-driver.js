'use strict';

const { DeviceDriver, CommandError } = require('../base');

/**
 * 模擬驅動的共同基底：狀態放在記憶體，並用 tick(秒數) 推進模擬時間
 * （例如電量下降、室溫逐漸接近設定溫度）。
 */
class MockDriver extends DeviceDriver {
  static get simulated() {
    return true;
  }

  constructor(config) {
    super(config);
    this.state = { online: true, ...this.constructor.initialState(), ...(this.options.initialState || {}) };
  }

  /** 子類別覆寫：初始狀態 */
  static initialState() {
    return {};
  }

  async getState() {
    return { ...this.state };
  }

  /** 子類別覆寫：推進模擬時間 */
  // eslint-disable-next-line class-methods-use-this, no-unused-vars
  tick(seconds) {}

  requirePower() {
    if (!this.state.power) throw new CommandError(`${this.name} 尚未開機`, 409);
  }

  async applyCommand(key, value) {
    if (key !== 'power') this.requirePower();
    this.state[key] = value;
  }
}

/** 讓數值朝目標逐步靠近，每秒最多變化 rate */
function approach(current, target, rate, seconds) {
  const delta = target - current;
  const maxStep = rate * seconds;
  if (Math.abs(delta) <= maxStep) return target;
  return current + Math.sign(delta) * maxStep;
}

function round(n, digits = 1) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

module.exports = { MockDriver, approach, round };
