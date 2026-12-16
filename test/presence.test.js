'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PresenceMonitor, parseArpTable } = require('../src/presence');

const WINDOWS_ARP = `
介面: 192.168.1.107 --- 0x7
  網際網路網址          實體位址              類型
  192.168.1.1           a4-97-33-24-3d-d0     動態
  192.168.1.120         e8-c7-cf-55-85-38     動態
  192.168.1.255         ff-ff-ff-ff-ff-ff     靜態
  224.0.0.22            01-00-5e-00-00-16     靜態
`;

test('解析 Windows 的 arp -a（含中文介面），略過廣播與群播', () => {
  const t = parseArpTable(WINDOWS_ARP);
  assert.equal(t.get('a4:97:33:24:3d:d0'), '192.168.1.1');
  assert.equal(t.get('e8:c7:cf:55:85:38'), '192.168.1.120');
  assert.equal(t.size, 2);
});

test('解析 Linux／macOS 格式', () => {
  const t = parseArpTable('? (192.168.1.113) at 68:79:c4:9f:e4:92 [ether] on eth0');
  assert.equal(t.get('68:79:c4:9f:e4:92'), '192.168.1.113');
});

test('依 MAC 判斷在線，DHCP 換 IP 也找得到；ping 沒回且不在 ARP 表就是離線', async () => {
  const calls = [];
  const exec = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd === 'arp') return { ok: true, stdout: WINDOWS_ARP };
    // 冷氣不回 ping；筆電（只有 IP）回 ping
    if (args.includes('192.168.1.107')) return { ok: true, stdout: 'Reply from 192.168.1.107: bytes=32 time<1ms TTL=128' };
    return { ok: false, stdout: 'Request timed out.' };
  };
  const devices = new Map([
    ['ac-1', { id: 'ac-1', address: '192.168.1.102', mac: 'E8-C7-CF-55-85-38' }],
    ['ac-2', { id: 'ac-2', address: '192.168.1.104', mac: 'e8:c7:cf:75:93:47' }],
    ['pc', { id: 'pc', address: '192.168.1.107', mac: '' }],
    ['tv', { id: 'tv', address: '', mac: '' }],
  ]);
  const m = new PresenceMonitor(devices, { exec, platform: 'win32', now: () => new Date('2026-12-16T00:00:00Z') });
  await m.checkOnce();
  assert.deepEqual(m.get('ac-1'), { online: true, ip: '192.168.1.120', checkedAt: '2026-12-16T00:00:00.000Z', method: 'mac' });
  assert.equal(m.get('ac-2').online, false);
  assert.equal(m.get('pc').online, true);
  assert.equal(m.get('tv'), null, '沒有 IP 也沒有 MAC 的裝置不偵測');
  assert.ok(calls.some((c) => c.join(' ') === 'ping -n 1 -w 800 192.168.1.102'), 'Windows 用 -n／-w 參數');
  assert.ok(!calls.some((c) => c.includes('')), '不會帶空字串參數');
});

test('不合法的 IP 不會被拿去執行指令', async () => {
  const calls = [];
  const exec = async (cmd, args) => { calls.push(args); return { ok: true, stdout: '' }; };
  const m = new PresenceMonitor(new Map([['x', { id: 'x', address: '1.2.3.4 & calc', mac: '' }]]), { exec });
  await m.checkOnce();
  assert.equal(calls.length, 1, '只有 arp -a');
});
