'use strict';

const { categoryOfType } = require('../categories');

/**
 * 裝置驅動的共同介面。
 *
 * 每個驅動（模擬或真實）都要繼承 DeviceDriver，並實作：
 *   - static type / static schema：裝置類型與「狀態欄位 + 控制項」的描述
 *   - async getState()：回傳目前狀態物件
 *   - async applyCommand(key, value)：真正執行一個已驗證的指令
 *
 * 前端只依 schema 產生卡片，所以新增一種裝置不需要改前端。
 *
 * 控制項 (controls) 的 type：
 *   - toggle：布林開關，value 為 true / false
 *   - select：下拉選單，value 必須在 options 的 value 之中
 *   - range ：數值滑桿，value 介於 min ~ max，且符合 step
 *   - action：按鈕動作，沒有 value
 */
class CommandError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'CommandError';
    this.status = status;
  }
}

class DeviceDriver {
  /**
   * @param {object} config 來自 config/devices.json 的單一裝置設定
   */
  constructor(config = {}) {
    if (!config.id) throw new Error('裝置設定缺少 id');
    this.id = config.id;
    this.name = config.name || config.id;
    this.brand = config.brand || '';
    this.model = config.model || '';
    this.room = config.room || '';
    this.category = config.category || categoryOfType(this.constructor.type);
    this.options = config.options || {};
    this.driverName = config.driver;
  }

  /** 子類別覆寫：裝置類型，例如 'vacuum' */
  static get type() {
    return 'generic';
  }

  /** 子類別覆寫：{ status: [...], controls: [...] } */
  static get schema() {
    return { status: [], controls: [] };
  }

  get schema() {
    return this.constructor.schema;
  }

  /** 給前端的完整裝置描述（不含即時狀態） */
  describe() {
    return {
      id: this.id,
      name: this.name,
      brand: this.brand,
      model: this.model,
      room: this.room,
      type: this.constructor.type,
      category: this.category,
      driver: this.driverName,
      simulated: Boolean(this.constructor.simulated),
      status: this.schema.status,
      controls: this.schema.controls,
    };
  }

  // eslint-disable-next-line class-methods-use-this
  async getState() {
    throw new Error('getState() 尚未實作');
  }

  // eslint-disable-next-line class-methods-use-this, no-unused-vars
  async applyCommand(key, value) {
    throw new Error('applyCommand() 尚未實作');
  }

  /**
   * 驗證並執行指令。驗證規則全部來自 schema，驅動只需處理合法輸入。
   * @returns {Promise<object>} 執行後的最新狀態
   */
  async execute(key, value) {
    const normalized = this.validateCommand(key, value);
    await this.applyCommand(key, normalized);
    return this.getState();
  }

  validateCommand(key, value) {
    const control = this.schema.controls.find((c) => c.key === key);
    if (!control) throw new CommandError(`不支援的指令：${key}`);

    switch (control.type) {
      case 'toggle':
        if (typeof value !== 'boolean') throw new CommandError(`${control.label} 需要 true 或 false`);
        return value;
      case 'select': {
        const ok = control.options.some((o) => o.value === value);
        if (!ok) throw new CommandError(`${control.label} 不接受「${value}」`);
        return value;
      }
      case 'range': {
        const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
        if (typeof n !== 'number' || !Number.isFinite(n)) throw new CommandError(`${control.label} 需要數字`);
        if (n < control.min || n > control.max) {
          throw new CommandError(`${control.label} 必須介於 ${control.min} 到 ${control.max}`);
        }
        const step = control.step || 1;
        const steps = (n - control.min) / step;
        if (Math.abs(steps - Math.round(steps)) > 1e-9) {
          throw new CommandError(`${control.label} 的間距為 ${step}`);
        }
        return n;
      }
      case 'action':
        return undefined;
      default:
        throw new CommandError(`未知的控制項類型：${control.type}`, 500);
    }
  }
}

module.exports = { DeviceDriver, CommandError };
