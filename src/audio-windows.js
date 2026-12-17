'use strict';

const { execFile } = require('node:child_process');

/**
 * Windows 音訊輸出：列出播放裝置、讀／切換「預設輸出」、讀／調主音量。
 * 全部使用 Windows 內建的 Core Audio 介面（PowerShell 的 Add-Type 內嵌 C#），
 * 不需安裝任何東西，也不連網。只會改「預設播放裝置」與「主音量」，不改其他設定。
 * 其他作業系統不提供（available 為 false，卡片維持未接上）。
 */

const CSHARP = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class HubAudio {
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}
  [ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] class PolicyConfigCom {}

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int Item(int index, out IMMDevice device);
  }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    [PreserveSig] int OpenPropertyStore(int access, out IPropertyStore store);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
  }
  [StructLayout(LayoutKind.Sequential)] struct PropertyKey { public Guid fmtid; public int pid; }
  [StructLayout(LayoutKind.Sequential)] struct PropVariant { public ushort vt; public ushort r1; public ushort r2; public ushort r3; public IntPtr p; public IntPtr p2; }
  [ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetAt(int index, out PropertyKey key);
    [PreserveSig] int GetValue(ref PropertyKey key, out PropVariant value);
  }
  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr n);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr n);
    [PreserveSig] int GetChannelCount(out int c);
    [PreserveSig] int SetMasterVolumeLevel(float db, ref Guid ctx);
    [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid ctx);
    [PreserveSig] int GetMasterVolumeLevel(out float db);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
    [PreserveSig] int SetChannelVolumeLevel(int ch, float db, ref Guid ctx);
    [PreserveSig] int SetChannelVolumeLevelScalar(int ch, float level, ref Guid ctx);
    [PreserveSig] int GetChannelVolumeLevel(int ch, out float db);
    [PreserveSig] int GetChannelVolumeLevelScalar(int ch, out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid ctx);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }
  [ComImport, Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPolicyConfig {
    [PreserveSig] int GetMixFormat(IntPtr a, IntPtr b);
    [PreserveSig] int GetDeviceFormat(IntPtr a, int b, IntPtr c);
    [PreserveSig] int ResetDeviceFormat(IntPtr a);
    [PreserveSig] int SetDeviceFormat(IntPtr a, IntPtr b, IntPtr c);
    [PreserveSig] int GetProcessingPeriod(IntPtr a, int b, IntPtr c, IntPtr d);
    [PreserveSig] int SetProcessingPeriod(IntPtr a, IntPtr b);
    [PreserveSig] int GetShareMode(IntPtr a, IntPtr b);
    [PreserveSig] int SetShareMode(IntPtr a, IntPtr b);
    [PreserveSig] int GetPropertyValue(IntPtr a, int b, IntPtr c, IntPtr d);
    [PreserveSig] int SetPropertyValue(IntPtr a, int b, IntPtr c, IntPtr d);
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
    [PreserveSig] int SetEndpointVisibility(IntPtr a, int b);
  }
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant pv);

  static string Esc(string s) {
    var sb = new StringBuilder();
    foreach (char c in s ?? "") {
      if (c == '"' || c == '\\') sb.Append('\\').Append(c);
      else if (c < 32) sb.Append(' ');
      else sb.Append(c);
    }
    return sb.ToString();
  }
  static string NameOf(IMMDevice d) {
    try {
      IPropertyStore st; if (d.OpenPropertyStore(0, out st) != 0) return "";
      PropertyKey k = new PropertyKey { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
      PropVariant pv; if (st.GetValue(ref k, out pv) != 0) return "";
      string name = pv.vt == 31 ? Marshal.PtrToStringUni(pv.p) : "";
      PropVariantClear(ref pv);
      return name;
    } catch { return ""; }
  }
  static IAudioEndpointVolume VolumeOf(IMMDevice d) {
    Guid iid = typeof(IAudioEndpointVolume).GUID; object o;
    if (d.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) return null;
    return (IAudioEndpointVolume)o;
  }

  public static string List() {
    var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
    IMMDevice def; string defId = "";
    if (en.GetDefaultAudioEndpoint(0, 1, out def) == 0) def.GetId(out defId);
    IMMDeviceCollection col; en.EnumAudioEndpoints(0, 1, out col);
    int n; col.GetCount(out n);
    var sb = new StringBuilder("{\"default\":\"" + Esc(defId) + "\",\"devices\":[");
    for (int i = 0; i < n; i++) {
      IMMDevice d; col.Item(i, out d); string id; d.GetId(out id);
      if (i > 0) sb.Append(',');
      sb.Append("{\"id\":\"" + Esc(id) + "\",\"name\":\"" + Esc(NameOf(d)) + "\"}");
    }
    sb.Append("],\"volume\":");
    float v = -1; bool mute = false;
    if (def != null) { var ev = VolumeOf(def); if (ev != null) { ev.GetMasterVolumeLevelScalar(out v); ev.GetMute(out mute); } }
    sb.Append(v < 0 ? "null" : Math.Round(v * 100).ToString());
    sb.Append(",\"muted\":" + (mute ? "true" : "false") + "}");
    return sb.ToString();
  }
  public static string SetDefault(string id) {
    var pc = (IPolicyConfig)new PolicyConfigCom();
    for (int role = 0; role < 3; role++) { int hr = pc.SetDefaultEndpoint(id, role); if (hr != 0) return "ERR " + hr; }
    return "OK";
  }
  public static string SetVolume(int percent) {
    var en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCom();
    IMMDevice def; if (en.GetDefaultAudioEndpoint(0, 1, out def) != 0) return "ERR nodevice";
    var ev = VolumeOf(def); if (ev == null) return "ERR novolume";
    Guid ctx = Guid.Empty;
    int hr = ev.SetMasterVolumeLevelScalar(Math.Max(0, Math.Min(100, percent)) / 100f, ref ctx);
    return hr == 0 ? "OK" : "ERR " + hr;
  }
}
`;

const DEVICE_ID = /^\{[0-9A-Fa-f.]+\}\.\{[0-9A-Fa-f-]+\}$/;

function buildScript(action, arg) {
  const call = action === 'list' ? '[HubAudio]::List()'
    : action === 'setDefault' ? `[HubAudio]::SetDefault('${arg}')`
      : `[HubAudio]::SetVolume(${arg})`;
  return [
    '$ErrorActionPreference = "Stop"',
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `Add-Type -TypeDefinition @'\n${CSHARP}\n'@`,
    call,
  ].join('\n');
}

function defaultExec(script, timeoutMs) {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => resolve({ ok: !err, stdout: stdout || '', stderr: stderr || '' }));
  });
}

function parseList(text) {
  const data = JSON.parse(String(text).trim());
  if (!data || !Array.isArray(data.devices)) throw new Error('音訊輸出清單格式不正確');
  return {
    defaultId: data.default || null,
    devices: data.devices.filter((d) => DEVICE_ID.test(d.id)).map((d) => ({ id: d.id, name: d.name || d.id })),
    volume: Number.isFinite(data.volume) ? data.volume : null,
    muted: data.muted === true,
  };
}

class AudioMonitor {
  constructor({ exec = defaultExec, platform = process.platform, now = () => new Date(), log = console } = {}) {
    this.exec = exec;
    this.platform = platform;
    this.now = now;
    this.log = log;
    this.result = null;
    this.running = false;
    this.timer = null;
  }

  get available() {
    return this.platform === 'win32';
  }

  async checkOnce() {
    if (!this.available || this.running) return;
    this.running = true;
    try {
      const res = await this.exec(buildScript('list'), 30000);
      if (!res.ok) throw new Error((res.stderr || '').trim().split('\n')[0] || '讀取音訊裝置失敗');
      this.result = { ...parseList(res.stdout), checkedAt: this.now().toISOString() };
    } finally {
      this.running = false;
    }
  }

  get() {
    return this.result;
  }

  async setDefault(id) {
    if (!DEVICE_ID.test(String(id))) throw new Error('音訊裝置代號格式不正確');
    if (!this.result || !this.result.devices.some((d) => d.id === id)) throw new Error('找不到這個輸出裝置（可能已拔除）');
    const res = await this.exec(buildScript('setDefault', id), 30000);
    if (!res.ok || !/^OK\b/m.test(res.stdout)) throw new Error('切換預設輸出失敗：' + (res.stdout.trim() || res.stderr.trim() || '未知錯誤'));
    await this.refresh();
  }

  async setVolume(percent) {
    const n = Number(percent);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error('音量需為 0 到 100 的整數');
    const res = await this.exec(buildScript('setVolume', String(n)), 30000);
    if (!res.ok || !/^OK\b/m.test(res.stdout)) throw new Error('調整音量失敗：' + (res.stdout.trim() || res.stderr.trim() || '未知錯誤'));
    await this.refresh();
  }

  /** 寫入後重新讀回確認（若剛好有一輪檢測在跑，就等它結束） */
  async refresh() {
    for (let i = 0; i < 50 && this.running; i += 1) await new Promise((r) => setTimeout(r, 200));
    await this.checkOnce();
  }

  start(intervalMs = 60000) {
    this.stop();
    const run = () => this.checkOnce().catch((err) => this.log.error(`音訊輸出讀取失敗：${err.message}，保留上一次結果`));
    run();
    this.timer = setInterval(run, intervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { AudioMonitor, buildScript, parseList, DEVICE_ID };
