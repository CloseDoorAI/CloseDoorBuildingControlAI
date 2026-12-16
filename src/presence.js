'use strict';

const { execFile } = require('node:child_process');

/**
 * 真實的「在線偵測」：在執行面板的電腦上，用作業系統內建的 ping 與 arp 指令，
 * 依 MAC 位址判斷裝置是否在區網上。不需安裝任何東西。
 *
 * 很多家電不回 ping，但只要電腦對它送過 ping，作業系統就會做 ARP 查詢；
 * 裝置有回 ARP，就會出現在 `arp -a` 的表裡。所以判斷方式是：
 *   先 ping 已知 IP（喚起 ARP）→ 讀 ARP 表 → MAC 出現在表上（或 ping 有回）就算在線。
 * DHCP 換了 IP 也沒關係：以 MAC 在 ARP 表中找到的 IP 為準。
 */

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;

function isIpv4(ip) {
  const m = IPV4.exec(ip || '');
  return Boolean(m) && m.slice(1).every((n) => Number(n) <= 255);
}

function normalizeMac(mac) {
  if (!mac || !MAC.test(mac)) return null;
  return mac.toLowerCase().replace(/-/g, ':');
}

/** 解析 `arp -a` 輸出（Windows 與 Linux/macOS 格式都支援），回傳 Map<mac, ip> */
function parseArpTable(text) {
  const table = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const ip = (line.match(/(\d{1,3}(?:\.\d{1,3}){3})/) || [])[1];
    const mac = (line.match(/([0-9a-f]{2}(?:[:-][0-9a-f]{2}){5})/i) || [])[1];
    if (!ip || !mac || !isIpv4(ip)) continue;
    const norm = normalizeMac(mac);
    if (norm === 'ff:ff:ff:ff:ff:ff' || norm.startsWith('01:00:5e')) continue; // 廣播／群播
    table.set(norm, ip);
  }
  return table;
}

function defaultExec(cmd, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      resolve({ ok: !err, stdout: stdout || '' });
    });
  });
}

class PresenceMonitor {
  /**
   * @param {Map<string, object>} devices Hub 的裝置（需有 address 或 mac）
   * @param {{ exec?: Function, platform?: string, now?: Function }} [opts]
   */
  constructor(devices, opts = {}) {
    this.devices = devices;
    this.exec = opts.exec || defaultExec;
    this.platform = opts.platform || process.platform;
    this.now = opts.now || (() => new Date());
    this.results = new Map(); // id -> { online, ip, checkedAt }
    this.timer = null;
    this.running = false;
  }

  /** 有 MAC 或 IP 的裝置才偵測 */
  targets() {
    return [...this.devices.values()]
      .map((d) => ({ id: d.id, mac: normalizeMac(d.mac), ip: isIpv4(d.address) ? d.address : null }))
      .filter((t) => t.mac || t.ip);
  }

  pingArgs(ip) {
    return this.platform === 'win32' ? ['-n', '1', '-w', '800', ip] : ['-c', '1', '-W', '1', ip];
  }

  async checkOnce() {
    if (this.running) return;
    this.running = true;
    try {
      const targets = this.targets();
      const pinged = new Map();
      await Promise.all(targets.filter((t) => t.ip).map(async (t) => {
        const res = await this.exec('ping', this.pingArgs(t.ip), 3000);
        // Windows 對「目的地無法連線」也可能回傳 0，所以要確認有 TTL 字樣
        pinged.set(t.id, res.ok && /ttl=/i.test(res.stdout));
      }));
      const arp = await this.exec('arp', ['-a'], 5000);
      const table = arp.ok ? parseArpTable(arp.stdout) : new Map();
      const checkedAt = this.now().toISOString();
      for (const t of targets) {
        const arpIp = t.mac ? table.get(t.mac) : null;
        const online = Boolean(arpIp) || pinged.get(t.id) === true;
        this.results.set(t.id, { online, ip: arpIp || t.ip, checkedAt, method: t.mac ? 'mac' : 'ip' });
      }
    } finally {
      this.running = false;
    }
  }

  get(id) {
    return this.results.get(id) || null;
  }

  start(intervalMs = 30000) {
    this.stop();
    this.checkOnce().catch((err) => console.error('在線偵測失敗：', err.message));
    this.timer = setInterval(() => {
      this.checkOnce().catch((err) => console.error('在線偵測失敗：', err.message));
    }, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { PresenceMonitor, parseArpTable, normalizeMac, isIpv4 };
