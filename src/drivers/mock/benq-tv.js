'use strict';

const { MockDriver } = require('./mock-driver');

/** BenQ 電視（模擬） */
class MockBenqTv extends MockDriver {
  static get type() {
    return 'tv';
  }

  static get schema() {
    return {
      status: [
        { key: 'input', label: '訊號源', format: 'option', control: 'input' },
        { key: 'volume', label: '音量' },
        { key: 'muted', label: '靜音', format: 'bool', true: '是', false: '否' },
      ],
      controls: [
        { key: 'power', label: '電源', type: 'toggle' },
        {
          key: 'input',
          label: '訊號源',
          type: 'select',
          options: [
            { value: 'hdmi1', label: 'HDMI 1' },
            { value: 'hdmi2', label: 'HDMI 2' },
            { value: 'hdmi3', label: 'HDMI 3' },
            { value: 'tv', label: '數位電視' },
            { value: 'android', label: 'Google TV 主畫面' },
          ],
        },
        { key: 'volume', label: '音量', type: 'range', min: 0, max: 100, step: 1 },
        { key: 'muted', label: '靜音', type: 'toggle' },
      ],
    };
  }

  static initialState() {
    return { power: false, input: 'hdmi1', volume: 20, muted: false };
  }

  async applyCommand(key, value) {
    if (key !== 'power') this.requirePower();
    this.state[key] = value;
    if (key === 'volume' && value > 0) this.state.muted = false;
  }
}

module.exports = MockBenqTv;
