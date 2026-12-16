'use strict';

const { execFile } = require('node:child_process');

/**
 * 真實的藍牙狀態（唯讀）：在 Windows 上用內建 PowerShell 的 Get-PnpDevice／Get-PnpDeviceProperty
 * 讀取已配對藍牙裝置的「是否連線」與「電量」。不需安裝任何東西，也不改任何設定。
 * 其他作業系統不偵測（available 為 false，卡片維持模擬資料）。
 */

const KEY_CONNECTED = '{83DA6326-97A6-4088-9453-A1923F573B29} 15';
const KEY_BATTERY = '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2';

const SCRIPT = [
  '$ErrorActionPreference = "SilentlyContinue"',
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  `$c = '${KEY_CONNECTED}'`,
  `$b = '${KEY_BATTERY}'`,
  '$list = @(Get-PnpDevice -Class Bluetooth | ForEach-Object {',
  '  $p = Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName $c, $b',
  '  [pscustomobject]@{',
  '    name = $_.FriendlyName',
  '    connected = ($p | Where-Object KeyName -eq $c).Data',
  '    battery = ($p | Where-Object KeyName -eq $b).Data',
  '  }',
  '})',
  'ConvertTo-Json -InputObject $list -Compress',
].join('\n');

function defaultExec(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
      resolve({ ok: !err, stdout: stdout || '' });
    });
  });
}

/** 解析 PowerShell 輸出；同名的多個節點合併（任一連線即算連線，電量取有值者） */
function parseBluetoothJson(text) {
  let raw;
  try {
    raw = JSON.parse(String(text).trim() || '[]');
  } catch {
    return [];
  }
  const items = Array.isArray(raw) ? raw : [raw];
  const byName = new Map();
  for (const it of items) {
    if (!it || typeof it.name !== 'string' || !it.name.trim()) continue;
    const name = it.name.trim();
    const prev = byName.get(name) || { name, connected: null, battery: null };
    if (typeof it.connected === 'boolean') prev.connected = prev.connected === true || it.connected;
    if (Number.isFinite(it.battery) && it.battery >= 0 && it.battery <= 100) {
      prev.battery = prev.battery === null ? it.battery : Math.max(prev.battery, it.battery);
    }
    byName.set(name, prev);
  }
  return [...byName.values()];
}

class BluetoothMonitor {
  constructor(opts = {}) {
    this.exec = opts.exec || defaultExec;
    this.platform = opts.platform || process.platform;
    this.now = opts.now || (() => new Date());
    this.devices = [];
    this.checkedAt = null;
    this.timer = null;
  }

  get available() {
    return this.checkedAt !== null;
  }

  async checkOnce() {
    if (this.platform !== 'win32') return;
    const res = await this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], 20000);
    if (!res.ok) return;
    this.devices = parseBluetoothJson(res.stdout);
    this.checkedAt = this.now().toISOString();
  }

  /** 依名稱（不分大小寫、部分符合）找裝置 */
  lookup(match) {
    if (!match || !this.available) return null;
    const m = match.toLowerCase();
    const found = this.devices.find((d) => d.name.toLowerCase().includes(m));
    return found ? { ...found, checkedAt: this.checkedAt } : null;
  }

  start(intervalMs = 30000) {
    this.stop();
    const run = () => this.checkOnce().catch((err) => console.error('藍牙偵測失敗：', err.message));
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { BluetoothMonitor, parseBluetoothJson, SCRIPT };
