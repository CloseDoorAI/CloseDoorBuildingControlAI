'use strict';

const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');

/**
 * LG ThinQ Connect 官方 API 的唯讀讀取（電子衣櫥、手持吸塵器）。
 *
 * - 只送 GET：/devices（裝置清單）與 /devices/{id}/state（即時狀態），不送任何控制（POST/PUT/DELETE）。
 * - 權杖（PAT）由 .data\.cert\read-lg-token.ps1 用 Windows DPAPI 解密後經標準輸出交給本程式，
 *   只存在記憶體，不寫檔、不寫日誌。
 * - 標頭與網址依 LG 官方 pythinqconnect（Apache-2.0）：TW 屬 KIC 區，x-api-key 為該套件公開的固定值。
 * - 面板裝置與 LG 裝置用 LG 回報的 deviceType 對應（不用 IP 推測）。
 */

const API_KEY = 'v6GFvkweNo7DK7yD3ylIZ9w52aKBU0eJ7wLXkSR3';
const REGION_BY_COUNTRY = { TW: 'kic' };
const DEFAULT_READER = path.join(__dirname, '..', '.data', '.cert', 'read-lg-token.ps1');

/** 面板驅動的 type → LG deviceType */
const LG_TYPE_FOR = { styler: 'DEVICE_STYLER', vacuum: 'DEVICE_STICK_CLEANER' };

/** 執行解密腳本取得 { token, country, clientId }；未設定時回 null */
function readCredential(reader = DEFAULT_READER) {
  return new Promise((resolve, reject) => {
    execFile('pwsh', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', reader],
      { timeout: 20000, windowsHide: true }, (err, stdout) => {
        if (err) return reject(new Error('讀取 LG 權杖失敗'));
        let cred;
        try { cred = JSON.parse(String(stdout).trim()); } catch { return reject(new Error('LG 權杖格式錯誤')); }
        if (cred.error) return resolve(null);
        if (!cred.token || !cred.clientId || !cred.country) return reject(new Error('LG 權杖欄位不完整'));
        return resolve(cred);
      });
  });
}

function baseUrl(country) {
  const region = REGION_BY_COUNTRY[country];
  if (!region) throw new Error(`不支援的國家代碼：${country}`);
  return `https://api-${region}.lgthinq.com`;
}

function buildHeaders(cred) {
  return {
    Authorization: `Bearer ${cred.token}`,
    'x-country': cred.country,
    'x-message-id': crypto.randomBytes(16).toString('base64url'),
    'x-client-id': cred.clientId,
    'x-api-key': API_KEY,
    'x-service-phase': 'OP',
  };
}

/** 唯讀 GET；回 response 欄位，錯誤時丟出（訊息不含權杖） */
async function apiGet(fetchFn, cred, endpoint) {
  const res = await fetchFn(`${baseUrl(cred.country)}/${endpoint}`, { method: 'GET', headers: buildHeaders(cred) });
  let body = {};
  try { body = await res.json(); } catch { /* 非 JSON */ }
  if (!res.ok) {
    const e = new Error(`HTTP ${res.status}${body.error && body.error.code ? `（${body.error.code}）` : ''}`);
    e.status = res.status;
    throw e;
  }
  return body.response;
}

const STYLER_PHASE = {
  POWER_OFF: 'idle', INITIAL: 'idle', SLEEP: 'idle', STAY: 'idle', RESERVED: 'idle', FOTA: 'idle', DIAGNOSIS: 'idle', ERROR: 'idle',
  RUNNING: 'running', PRESTEAM: 'running', STEAM: 'running', STEAM_SOFTENING: 'running', PREHEAT: 'running', DRYING: 'running',
  COOLING: 'running', NIGHT_DRY: 'running', STERILIZE: 'running',
  PAUSE: 'paused',
  COMPLETE: 'done', RUNNING_END: 'done', END_COOLING: 'done', END: 'done',
};

/** 詳細運轉階段（LG runState.currentState）的中文名稱 */
const STYLER_STAGE_TEXT = {
  POWER_OFF: '關機', INITIAL: '待機', SLEEP: '待機', STAY: '待機', RESERVED: '已預約', FOTA: '韌體更新中', DIAGNOSIS: '診斷中', ERROR: '錯誤',
  RUNNING: '運轉中', PRESTEAM: '蒸氣前置', STEAM: '蒸氣', STEAM_SOFTENING: '蒸氣柔順', PREHEAT: '預熱', DRYING: '烘乾',
  COOLING: '冷卻', END_COOLING: '冷卻', NIGHT_DRY: '夜間乾燥', STERILIZE: '除菌', PAUSE: '暫停',
  COMPLETE: '完成', RUNNING_END: '完成', END: '完成',
};

/** LG 回報的錯誤碼 → 中文警示（沒對到的就原樣顯示代碼，不猜） */
const STYLER_ALERT_TEXT = {
  NEED_WATER_REPLENISHMENT: '需加水', NEED_WATER_DRAIN: '需倒水', WATER_LEAKS_ERROR: '漏水',
  DOOR_OPEN_ERROR: '門未關好', DOOR_CLOSE_ERROR: '門未關好',
  STEAM_HEAT_ERROR: '蒸氣加熱錯誤', TEMPERATURE_SENSOR_ERROR: '溫度感測器錯誤', WATER_LEVEL_SENSOR_ERROR: '水位感測器錯誤',
};

function stylerAlerts(err) {
  if (err == null) return null;
  const codes = [];
  const collect = (v) => {
    if (typeof v === 'string') codes.push(v);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  collect(err);
  const real = codes.filter((c) => c && !/^(NO_ERROR|NONE|OFF|NORMAL)$/i.test(c));
  return real.length ? [...new Set(real.map((c) => STYLER_ALERT_TEXT[c] || c))].join('、') : '無';
}

/** 衣櫥狀態 → 卡片欄位（沿用既有欄位名稱，另加階段、總時間、預約、警示） */
function stylerFromState(st = {}) {
  const current = st.runState && st.runState.currentState;
  const t = st.timer || {};
  const remain = Number.isFinite(t.remainHour) || Number.isFinite(t.remainMinute)
    ? (t.remainHour || 0) * 60 + (t.remainMinute || 0) : null;
  const total = Number.isFinite(t.totalHour) || Number.isFinite(t.totalMinute)
    ? (t.totalHour || 0) * 60 + (t.totalMinute || 0) : null;
  const stop = (Number.isFinite(t.relativeHourToStop) || Number.isFinite(t.relativeMinuteToStop))
    ? (t.relativeHourToStop || 0) * 60 + (t.relativeMinuteToStop || 0) : null;
  return {
    rawState: current || null,
    power: Boolean(current) && current !== 'POWER_OFF',
    phase: STYLER_PHASE[current] || 'idle',
    stageText: current ? (STYLER_STAGE_TEXT[current] || current) : null,
    remainingMinutes: remain,
    totalMinutes: total,
    reservedText: stop === null ? null : stop > 0 ? `${stop} 分鐘後完成` : '無預約',
    alert: stylerAlerts(st.error),
    doorOpen: null, // LG 未提供
    remoteControl: st.remoteControlEnable ? st.remoteControlEnable.remoteControlEnabled === true : null,
  };
}

/** 吸塵器狀態 → 卡片欄位（沿用既有欄位名稱） */
function vacuumFromState(st = {}) {
  const current = st.runState && st.runState.currentState;
  const job = st.stickCleanerJobMode && st.stickCleanerJobMode.currentJobMode;
  let activity = 'idle';
  if (current === 'CHARGING_COMPLETE') activity = 'full';
  else if (current === 'CHARGING') activity = 'charging';
  else if ((job && job !== 'OFF') || current === 'WORKING' || current === 'RUNNING') activity = 'inUse';
  const b = st.battery || {};
  const battery = Number.isFinite(b.batteryPercent) ? b.batteryPercent : null;
  // 這台（HWWA9S_F2U）的 profile：battery.level 只有 HIGH／MID／LOW／WARNING 四級，沒有百分比
  const batteryLevel = typeof b.level === 'string' ? b.level : null;
  return { rawState: current || null, power: true, activity, battery, batteryLevel, cleanMode: job || null, filterCleanDue: null, lastUsedMinutes: null };
}

/**
 * 定時讀取 LG 裝置。lookup(panelType) 回傳該類型的最新狀態（含 modelName、alias、checkedAt）。
 * 同一類型若 LG 帳號下有多台，無法唯一對應，就不提供（避免猜錯）。
 */
class ThinqMonitor {
  constructor({ fetchFn = globalThis.fetch, credentialFn = readCredential, now = () => new Date(), log = console } = {}) {
    this.fetchFn = fetchFn;
    this.credentialFn = credentialFn;
    this.now = now;
    this.log = log;
    this.cred = null;
    this.values = new Map(); // panelType -> status
    this.types = new Set(); // 面板上有接的 type
    this.running = false;
    this.timer = null;
  }

  async checkOnce() {
    if (this.running) return;
    this.running = true;
    try {
      if (!this.cred) this.cred = await this.credentialFn();
      if (!this.cred) return; // 尚未設定權杖
      let list;
      try {
        list = await apiGet(this.fetchFn, this.cred, 'devices');
      } catch (err) {
        if (err.status === 401 || err.status === 403) this.cred = null; // 下次重新讀權杖
        throw err;
      }
      for (const type of this.types) {
        const lgType = LG_TYPE_FOR[type];
        const matches = (list || []).filter((d) => d.deviceInfo && d.deviceInfo.deviceType === lgType);
        if (matches.length !== 1) continue;
        const d = matches[0];
        const st = await apiGet(this.fetchFn, this.cred, `devices/${encodeURIComponent(d.deviceId)}/state`);
        const mapped = type === 'styler' ? stylerFromState(st) : vacuumFromState(st);
        this.values.set(type, { ...mapped, modelName: d.deviceInfo.modelName, alias: d.deviceInfo.alias, checkedAt: this.now().toISOString() });
      }
    } finally {
      this.running = false;
    }
  }

  lookup(type) {
    return this.values.get(type) || null;
  }

  start(intervalMs = 120000) {
    this.stop();
    const run = () => this.checkOnce().catch((err) => this.log.error(`LG ThinQ 讀取失敗：${err.message}，保留上一次結果`));
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { ThinqMonitor, readCredential, buildHeaders, baseUrl, stylerFromState, vacuumFromState, STYLER_PHASE, LG_TYPE_FOR, API_KEY };
