'use strict';

const { execFile } = require('node:child_process');

/**
 * 真實的藍牙狀態（唯讀）：在 Windows 上用內建 PowerShell 的 Get-PnpDevice／Get-PnpDeviceProperty
 * 讀取已配對藍牙裝置的「是否連線」與「電量」。不需安裝任何東西，也不改任何設定。
 * 其他作業系統不偵測（available 為 false，卡片維持模擬資料）。
 */

const KEY_CONNECTED = '{83DA6326-97A6-4088-9453-A1923F573B29} 15';
const KEY_BATTERY = '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2';

/** PowerShell 單引號字串：' 要寫成 '' */
function psQuote(text) {
  return `'${String(text).replace(/'/g, "''")}'`;
}

/**
 * 產生查詢腳本。讀屬性每個節點約 3 秒，所以先依名稱只挑面板用到的裝置，
 * 不要對全部藍牙節點逐一讀取（實測 20 個節點要 64 秒，篩選後約 13 秒）。
 */
function buildScript(matches = []) {
  const filter = matches.length
    ? `$m = @(${matches.map(psQuote).join(', ')})\n`
      + '$devs = @(Get-PnpDevice -Class Bluetooth | Where-Object { $n = $_.FriendlyName; $m | Where-Object { $n -like "*$_*" } })'
    : '$devs = @(Get-PnpDevice -Class Bluetooth)';
  return [
  '$ErrorActionPreference = "SilentlyContinue"',
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
  `$c = '${KEY_CONNECTED}'`,
  `$b = '${KEY_BATTERY}'`,
  filter,
  '$list = @($devs | ForEach-Object {',
  '  $p = Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName $c, $b',
  '  [pscustomobject]@{',
  '    name = $_.FriendlyName',
  '    connected = ($p | Where-Object KeyName -eq $c).Data',
  '    battery = ($p | Where-Object KeyName -eq $b).Data',
  '  }',
  '})',
  // 無線滑鼠／鍵盤也可能是 USB 線連線（例如 Logitech G913），這種連線不在藍牙清單裡，要另外查 USB 節點
  '$usbList = @()',
  matches.length ? '$usbList = @(Get-PnpDevice -PresentOnly -Class USB | Where-Object { $_.Status -eq "OK" } | Where-Object { $n = $_.FriendlyName; $m | Where-Object { $n -like "*$_*" } } | ForEach-Object { [pscustomobject]@{ name = $_.FriendlyName; connected = $null; battery = $null; usb = $true } })' : '',
  'ConvertTo-Json -InputObject (@($list) + @($usbList)) -Compress',
  ].join('\n');
}

const SCRIPT = buildScript();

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
    if (it.usb === true) prev.usb = true;
    if (typeof it.connected === 'boolean') prev.connected = prev.connected === true || it.connected;
    if (Number.isFinite(it.battery) && it.battery >= 0 && it.battery <= 100) {
      prev.battery = prev.battery === null ? it.battery : Math.max(prev.battery, it.battery);
    }
    byName.set(name, prev);
  }
  return [...byName.values()];
}

class BluetoothMonitor {
  /**
   * @param {{ matches?: string[], exec?: Function, platform?: string, timeoutMs?: number }} [opts]
   *   matches：要查的裝置名稱（部分符合）
   */
  constructor(opts = {}) {
    this.matches = opts.matches || [];
    this.timeoutMs = opts.timeoutMs || 60000;
    this.running = false;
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
    if (this.platform !== 'win32' || this.running) return;
    this.running = true;
    try {
      const script = buildScript(this.matches);
      const res = await this.exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], this.timeoutMs);
      if (!res.ok) {
        console.error(`藍牙偵測失敗或逾時（${this.timeoutMs / 1000} 秒），本次維持上一次結果`);
        return;
      }
      this.devices = parseBluetoothJson(res.stdout);
      this.checkedAt = this.now().toISOString();
    } finally {
      this.running = false;
    }
  }

  /** 依名稱（不分大小寫、部分符合）找裝置 */
  lookup(match) {
    if (!match || !this.available) return null;
    const m = match.toLowerCase();
    const found = this.devices.filter((d) => d.name.toLowerCase().includes(m));
    if (found.length === 0) return null;
    // 同一台裝置可能同時出現在藍牙與 USB 清單：任一種連線就算連線
    const bt = found.some((d) => d.connected === true);
    const usb = found.some((d) => d.usb === true);
    const battery = found.reduce((best, d) => (d.battery === null ? best : Math.max(best ?? 0, d.battery)), null);
    const via = usb && !bt ? 'USB 有線' : bt && usb ? '藍牙與 USB' : bt ? '藍牙' : null;
    return { name: found[0].name, connected: bt || usb, battery, via, checkedAt: this.checkedAt };
  }

  start(intervalMs = 60000) {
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

module.exports = { BluetoothMonitor, parseBluetoothJson, buildScript, SCRIPT };
