'use strict';

const { execFile } = require('node:child_process');
const os = require('node:os');

/** 所有核心的累計 CPU 時間（idle 與總和），用兩次快照相減算出這段期間的平均使用率 */
function cpuSnapshot() {
  return os.cpus().reduce((a, c) => {
    const t = c.times;
    a.idle += t.idle;
    a.total += t.user + t.nice + t.sys + t.idle + t.irq;
    return a;
  }, { idle: 0, total: 0 });
}

/** 兩次快照之間的 CPU 使用率（%），資料不足時回 null */
function cpuPercentBetween(a, b) {
  if (!a || !b) return null;
  const total = b.total - a.total;
  if (total <= 0) return null;
  return Math.round(Math.max(0, Math.min(100, 100 * (1 - (b.idle - a.idle) / total))));
}

/**
 * 這台電腦的真實狀態（唯讀）：電量、充電狀態、系統版本、CPU 負載、開機時間。
 * 在 Windows 上用內建 PowerShell 的 CIM 查詢，不需安裝、不改任何設定。
 */

const SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  '$b = Get-CimInstance Win32_Battery | Select-Object -First 1',
  '$os = Get-CimInstance Win32_OperatingSystem',
  '$cpu = Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average',
  '[pscustomobject]@{',
  '  battery = if ($b) { $b.EstimatedChargeRemaining } else { $null }',
  '  batteryStatus = if ($b) { $b.BatteryStatus } else { $null }',
  '  os = $os.Caption',
  '  osVersion = $os.Version',
  '  cpuPercent = [math]::Round($cpu.Average)',
  '  uptimeHours = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)',
  '} | ConvertTo-Json -Compress',
].join('\n');

// Win32_Battery.BatteryStatus：1 使用電池；2 接電源；3 已充飽；6–9 充電中（各種情況）
const CHARGING = new Set([2, 3, 6, 7, 8, 9]);
const FULL = new Set([3]);

function defaultExec(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      resolve({ ok: !err, stdout: stdout || '' });
    });
  });
}

/** 解析 PowerShell 的 JSON 輸出；欄位缺少或格式錯誤就回傳 null */
function parseLocalSystem(text) {
  let raw;
  try {
    raw = JSON.parse(String(text).trim());
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const battery = Number.isFinite(raw.battery) ? Math.max(0, Math.min(100, raw.battery)) : null;
  const status = Number.isFinite(raw.batteryStatus) ? raw.batteryStatus : null;
  return {
    battery,
    hasBattery: battery !== null,
    charging: status === null ? null : CHARGING.has(status),
    fullyCharged: status === null ? null : FULL.has(status),
    os: typeof raw.os === 'string' ? raw.os.trim() : null,
    osVersion: typeof raw.osVersion === 'string' ? raw.osVersion : null,
    cpuPercent: Number.isFinite(raw.cpuPercent) ? raw.cpuPercent : null,
    uptimeHours: Number.isFinite(raw.uptimeHours) ? raw.uptimeHours : null,
  };
}

class LocalSystemMonitor {
  constructor(opts = {}) {
    this.exec = opts.exec || defaultExec;
    this.platform = opts.platform || process.platform;
    this.now = opts.now || (() => new Date());
    this.timeoutMs = opts.timeoutMs || 30000;
    // CPU 負載改由 Node 直接量測：這台電腦的 Windows 效能計數器損壞，Win32_Processor.LoadPercentage 永遠回 0
    this.cpuSnapshot = opts.cpuSnapshot || cpuSnapshot;
    this.lastCpu = this.cpuSnapshot();
    this.data = null;
    this.checkedAt = null;
    this.running = false;
    this.timer = null;
  }

  get available() {
    return this.checkedAt !== null;
  }

  async checkOnce() {
    if (this.platform !== 'win32' || this.running) return;
    this.running = true;
    try {
      const res = await this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], this.timeoutMs);
      const parsed = res.ok ? parseLocalSystem(res.stdout) : null;
      if (!parsed) {
        console.error('本機系統資訊讀取失敗或逾時，本次維持上一次結果');
        return;
      }
      // CPU：取上次讀取到這次之間的平均使用率（不是瞬間值）
      const cpuNow = this.cpuSnapshot();
      const measured = cpuPercentBetween(this.lastCpu, cpuNow);
      this.lastCpu = cpuNow;
      if (measured !== null) parsed.cpuPercent = measured;
      this.data = parsed;
      this.checkedAt = this.now().toISOString();
    } finally {
      this.running = false;
    }
  }

  get() {
    return this.available ? { ...this.data, checkedAt: this.checkedAt } : null;
  }

  start(intervalMs = 60000) {
    this.stop();
    const run = () => this.checkOnce().catch((err) => console.error('本機系統資訊讀取失敗：', err.message));
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { LocalSystemMonitor, parseLocalSystem, SCRIPT, cpuPercentBetween };
