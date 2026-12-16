'use strict';

const { MockDriver } = require('./mock-driver');
const { CommandError } = require('../base');

/** 電腦／筆電（模擬）：顯示是否在線，離線時可用網路喚醒 */
class MockComputer extends MockDriver {
  static get type() {
    return 'computer';
  }

  static get schema() {
    return {
      status: [
        { key: 'online', label: '狀態', format: 'bool', true: '在線', false: '離線' },
        { key: 'os', label: '系統' },
        { key: 'connection', label: '連線方式' },
      ],
      controls: [
        { key: 'wake', label: '網路喚醒', type: 'action' },
      ],
    };
  }

  static initialState() {
    return { power: true, online: true, os: 'Windows', connection: '有線' };
  }

  async applyCommand(key) {
    if (key === 'wake') {
      if (this.state.online) throw new CommandError('這台電腦已經在線', 409);
      this.state.wakeRemaining = 15;
    }
  }

  tick(seconds) {
    if (this.state.wakeRemaining > 0) {
      this.state.wakeRemaining -= seconds;
      if (this.state.wakeRemaining <= 0) {
        delete this.state.wakeRemaining;
        this.state.online = true;
      }
    }
  }

  async getState() {
    const { wakeRemaining, ...rest } = this.state;
    // 離線不代表驅動故障，所以 online 只作為狀態顯示；卡片控制仍可用（才能喚醒）
    return { ...rest, reachable: true, waking: wakeRemaining > 0 };
  }
}

module.exports = MockComputer;
