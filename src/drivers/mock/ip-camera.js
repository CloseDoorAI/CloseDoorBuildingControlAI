'use strict';

const { MockDriver } = require('./mock-driver');
const { CommandError } = require('../base');

/**
 * 網路攝影機（只讀資訊卡）。
 * 型號來自區網 mDNS（_dcp 服務名稱）實測；不登入、不拉影像，所以沒有任何控制項。
 * 在線與否由面板的在線偵測（MAC／ARP）決定。
 */
class IpCamera extends MockDriver {
  static get type() {
    return 'camera';
  }

  static get simulated() {
    return false;
  }

  static get schema() {
    return {
      status: [
        { key: 'modelName', label: '型號' },
        { key: 'service', label: '串流服務' },
      ],
      controls: [],
    };
  }

  static initialState() {
    return { power: true, modelName: null, service: 'RTSP（554）' };
  }

  describe() {
    return { ...super.describe(), readOnly: true };
  }

  async applyCommand() {
    throw new CommandError('攝影機為唯讀資訊卡，不提供遠端控制', 409);
  }
}

module.exports = IpCamera;
