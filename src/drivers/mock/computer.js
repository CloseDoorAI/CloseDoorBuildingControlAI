'use strict';

const { MockDriver } = require('./mock-driver');
const { CommandError } = require('../base');

/**
 * 電腦（執行面板的這台，或區網上的其他電腦）。
 * - 若 options.local 為 true 且有 LocalSystemMonitor，電量、充電、系統、CPU、開機時間都是實測值。
 * - 「網路喚醒」目前仍是模擬（尚未送出真的喚醒封包），所以按鈕維持停用。
 */
class MockComputer extends MockDriver {
  static get type() {
    return 'computer';
  }

  static get schema() {
    return {
      status: [
        { key: 'online', label: '狀態', format: 'bool', true: '在線', false: '離線' },
        { key: 'battery', label: '電量', unit: '%' },
        { key: 'charging', label: '充電', format: 'bool', true: '充電中', false: '使用電池' },
        { key: 'cpuPercent', label: 'CPU', unit: '%' },
        { key: 'uptimeHours', label: '開機', unit: '小時' },
        { key: 'os', label: '系統' },
      ],
      controls: [
        { key: 'wake', label: '網路喚醒', type: 'action' },
      ],
    };
  }

  static initialState() {
    return { power: true, online: true, os: 'Windows', connection: '有線', battery: null, charging: null, cpuPercent: null, uptimeHours: null };
  }

  get useLocal() {
    return this.options.local === true;
  }

  attachLocalSource(monitor) {
    this.localSource = monitor;
  }

  live() {
    if (!this.useLocal || !this.localSource) return null;
    return this.localSource.get();
  }

  describe() {
    const info = super.describe();
    // 有區網探測到真實識別資訊（options.probed，例如 iPad）：做成純資訊卡，
    // 只放讀得到的欄位，不放永遠讀不到的電量、CPU 與網路喚醒
    if (this.options.probed === true && !this.live()) {
      return {
        ...info,
        simulated: false,
        readOnly: true,
        status: [
          { key: 'deviceName', label: '裝置名稱' },
          { key: 'modelCode', label: '硬體型號代碼' },
          { key: 'modelText', label: '機型' },
          { key: 'macAddress', label: 'MAC 位址' },
          { key: 'services', label: '互連服務', wide: true },
        ],
        controls: [],
      };
    }
    // 區網探測到的識別資訊（mDNS）只在有設定時才顯示，不給其他電腦多一排「—」
    const extra = [
      { key: 'deviceName', label: '裝置名稱' },
      { key: 'modelCode', label: '硬體型號代碼' },
    ].filter((f) => this.state[f.key]);
    return { ...info, status: [...info.status, ...extra], simulated: !this.live() };
  }

  async applyCommand(key) {
    if (this.options.probed === true && !this.live()) throw new CommandError('這台裝置只顯示資訊，不提供遠端控制', 409);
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
    const live = this.live();
    if (live) {
      return {
        ...rest,
        online: true,
        os: live.os || rest.os,
        battery: live.hasBattery ? live.battery : null,
        charging: live.hasBattery ? live.charging : null,
        cpuPercent: live.cpuPercent,
        uptimeHours: live.uptimeHours,
        reachable: true,
        waking: wakeRemaining > 0,
        live: true,
        checkedAt: live.checkedAt,
      };
    }
    if (this.options.probed === true) {
      return { ...rest, macAddress: this.mac ? this.mac.toUpperCase() : null, reachable: true, live: true };
    }
    return { ...rest, reachable: true, waking: wakeRemaining > 0, live: false };
  }
}

module.exports = MockComputer;
