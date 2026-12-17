'use strict';

const { MockDriver, round } = require('./mock-driver');
const { CommandError } = require('../base');

/** 實測資訊卡顯示的欄位（UPnP 描述檔＋設定檔的 MAC，皆不需登入） */
const INFO_FIELDS = [
  { key: 'modelName', label: '型號' },
  { key: 'serialNumber', label: '序號' },
  { key: 'macAddress', label: 'MAC 位址' },
  { key: 'modelDescription', label: '說明', wide: true },
];

/** WiFi 分享器（模擬） */
class MockWifiRouter extends MockDriver {
  static get type() {
    return 'router';
  }

  static get schema() {
    return {
      status: [
        { key: 'internet', label: '網際網路', format: 'bool', true: '已連線', false: '中斷' },
        { key: 'clients', label: '連線裝置', unit: '台' },
        { key: 'downloadMbps', label: '下載', unit: 'Mbps' },
        { key: 'uptimeHours', label: '運作時間', unit: '小時' },
        { key: 'modelName', label: '型號' },
        { key: 'serialNumber', label: '序號' },
        { key: 'modelDescription', label: '說明', wide: true },
      ],
      controls: [
        { key: 'wifi', label: 'WiFi 無線網路', type: 'toggle' },
        { key: 'guestWifi', label: '訪客網路', type: 'toggle' },
        { key: 'reboot', label: '重新啟動', type: 'action', confirm: '確定要重新啟動分享器嗎？家中所有裝置會暫時斷線。' },
      ],
    };
  }

  static initialState() {
    return {
      power: true,
      internet: true,
      wifi: true,
      guestWifi: false,
      clients: 14,
      downloadMbps: 85.3,
      uptimeHours: 312,
      modelName: null,
      serialNumber: null,
      modelDescription: null,
    };
  }

  /** 由 Hub 接上 UPnP 描述檔讀取（不需登入）；有資料時卡片改為實測、只讀 */
  attachLiveSource(monitor) {
    this.liveSource = monitor;
  }

  live() {
    return this.liveSource ? this.liveSource.lookup(this.id) : null;
  }

  describe() {
    const base = super.describe();
    if (!this.live()) return base;
    // 實測時是「資訊卡」：只顯示裝置公開、真的讀得到的資訊；需要登入才有的欄位與控制項不顯示（使用者要求）
    return {
      ...base,
      simulated: false,
      readOnly: true,
      status: INFO_FIELDS,
      controls: [],
    };
  }

  async applyCommand(key, value) {
    if (this.live()) throw new CommandError('這台分享器目前只能顯示資訊，不開放遠端控制', 409);
    const s = this.state;
    if (s.rebootRemaining > 0) throw new CommandError('分享器重新啟動中，請稍候', 409);
    if (key === 'reboot') {
      s.rebootRemaining = 30;
      s.internet = false;
      s.clients = 0;
      s.downloadMbps = 0;
      s.uptimeHours = 0;
      return;
    }
    s[key] = value;
    if (key === 'wifi' && !value) s.clients = 2; // 只剩有線裝置
  }

  tick(seconds) {
    const s = this.state;
    if (s.rebootRemaining > 0) {
      s.rebootRemaining -= seconds;
      if (s.rebootRemaining <= 0) {
        delete s.rebootRemaining;
        s.internet = true;
        s.clients = s.wifi ? 12 : 2;
      }
      return;
    }
    if (s.internet) {
      s.uptimeHours = round(s.uptimeHours + seconds / 3600, 2);
      s.downloadMbps = round(Math.max(0, 60 + Math.random() * 60));
    }
  }

  async getState() {
    const v = this.live();
    if (v) {
      // 只有裝置自己公開的資訊是實測；連線裝置數、流量等需要登入才讀得到，維持空白
      return {
        online: true, live: true, checkedAt: v.checkedAt, power: true,
        internet: null, clients: null, downloadMbps: null, uptimeHours: null,
        wifi: null, guestWifi: null,
        modelName: v.modelName, serialNumber: v.serialNumber, modelDescription: v.modelDescription,
        macAddress: this.mac ? this.mac.toUpperCase() : null,
      };
    }
    const { rebootRemaining, ...rest } = this.state;
    return { ...rest, rebooting: rebootRemaining > 0 };
  }
}

module.exports = MockWifiRouter;
