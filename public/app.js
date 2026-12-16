'use strict';

/*
 * 前端完全依後端回傳的 schema（status / controls）產生卡片，
 * 新增裝置類型不需要修改這個檔案。
 */

const BT_ICONS = { speaker: '🔊', keyboard: '⌨️', mouse: '🖱️' };
const ICONS = { computer: '💻', vacuum: '🧹', styler: '👔', tv: '📺', router: '📶', purifier: '🌬️', aircon: '❄️', modem: '🐢', repeater: '📡', audio: '🎵', camera: '📹' };
const DEFAULT_POLL_SEC = 2;
const POLL_KEY = 'homehub.pollSeconds';
function loadPollSeconds() {
  const n = Number(localStorage.getItem(POLL_KEY));
  return Number.isInteger(n) && n >= 1 && n <= 600 ? n : DEFAULT_POLL_SEC;
}
let pollSeconds = loadPollSeconds();
let pollTimer = null;
let refreshing = false;

const grid = document.getElementById('grid');
const roomFiltersEl = document.getElementById('room-filters');
const categoryFiltersEl = document.getElementById('category-filters');
const roomDialog = document.getElementById('room-dialog');
const nameDialog = document.getElementById('name-dialog');
const nameForm = document.getElementById('name-form');
const roomsDialog = document.getElementById('rooms-dialog');
const summaryEl = document.getElementById('summary');
const toastEl = document.getElementById('toast');
const cards = new Map(); // id -> { el, device, refs }
const ALL = '全部';
let currentRoom = ALL;
let currentCategory = ALL;
let knownRooms = [];
let editingDeviceId = null;
let toastTimer;

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c !== null && c !== undefined) node.append(c);
  return node;
}

function toast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle('error', isError);
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3000);
}

async function api(path, options) {
  const res = await fetch(path, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

function formatStatus(field, device) {
  const v = device.state[field.key];
  if (v === undefined || v === null) return '—';
  if (field.format === 'map') return field.map[v] ?? v;
  if (field.format === 'bool') return v ? field.true : field.false;
  if (field.format === 'list') return v.length ? v.join('\n') : '無';
  if (field.format === 'option') {
    const ctrl = device.controls.find((c) => c.key === field.control);
    return ctrl?.options.find((o) => o.value === v)?.label ?? v;
  }
  return field.unit ? `${v} ${field.unit}` : String(v);
}

async function sendCommand(id, key, value) {
  const entry = cards.get(id);
  entry.el.setAttribute('aria-busy', 'true');
  try {
    const updated = await api(`/api/devices/${encodeURIComponent(id)}/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(value === undefined ? { key } : { key, value }),
    });
    updateCard(updated);
  } catch (err) {
    toast(`${entry.device.name}：${err.message}`, true);
    updateCard(entry.device); // 還原畫面上的值
  } finally {
    entry.el.removeAttribute('aria-busy');
  }
}

function buildControl(device, ctrl, refs) {
  const id = device.id;
  const inputId = `${id}-${ctrl.key}`;
  switch (ctrl.type) {
    case 'toggle': {
      const input = el('input', {
        type: 'checkbox', id: inputId, role: 'switch',
        onchange: (e) => sendCommand(id, ctrl.key, e.target.checked),
      });
      refs.inputs[ctrl.key] = input;
      return el('div', { class: 'row' },
        el('label', { for: inputId }, ctrl.label),
        el('span', { class: 'switch' }, input, el('span')));
    }
    case 'select': {
      const select = el('select', {
        id: inputId,
        onchange: (e) => sendCommand(id, ctrl.key, e.target.value),
      }, ...ctrl.options.map((o) => el('option', { value: o.value }, o.label)));
      refs.inputs[ctrl.key] = select;
      return el('div', { class: 'row' }, el('label', { for: inputId }, ctrl.label), select);
    }
    case 'range': {
      const out = el('output', { for: inputId });
      const unit = ctrl.unit ? ` ${ctrl.unit}` : '';
      const input = el('input', {
        type: 'range', id: inputId, min: ctrl.min, max: ctrl.max, step: ctrl.step || 1,
        oninput: (e) => { out.textContent = `${e.target.value}${unit}`; },
        onchange: (e) => sendCommand(id, ctrl.key, Number(e.target.value)),
      });
      refs.inputs[ctrl.key] = input;
      refs.outputs[ctrl.key] = (v) => { out.textContent = `${v}${unit}`; };
      refs.outEls[ctrl.key] = out;
      return el('div', { class: 'row range' },
        el('div', { class: 'row' }, el('label', { for: inputId }, ctrl.label), out),
        input);
    }
    default:
      return null;
  }
}

function buildCard(device) {
  const refs = { inputs: {}, outputs: {}, outEls: {}, status: {}, actions: {} };

  const statusList = el('dl', { class: 'status' },
    ...device.status.map((f) => {
      const dd = el('dd');
      refs.status[f.key] = dd;
      return el('div', { class: f.wide ? 'wide' : undefined }, el('dt', {}, f.label), dd);
    }));

  const controls = device.controls.filter((c) => c.type !== 'action');
  const actions = device.controls.filter((c) => c.type === 'action');
  const actionBar = actions.length
    ? el('div', { class: 'actions' }, ...actions.map((a) => {
      const btn = el('button', {
        type: 'button',
        onclick: () => {
          if (a.confirm && !window.confirm(a.confirm)) return;
          sendCommand(device.id, a.key);
        },
      }, a.label);
      refs.actions[a.key] = btn;
      return btn;
    }))
    : null;

  refs.dot = el('span', { class: 'dot', title: '' });
  refs.error = el('p', { class: 'err', hidden: true });
  refs.brand = el('span');
  refs.roomBtn = el('button', {
    type: 'button', class: 'room-btn', title: '變更地點',
    onclick: () => openRoomDialog(device.id),
  });
  refs.nameEl = el('h2', {}, device.name);
  refs.nameBtn = el('button', {
    type: 'button', class: 'name-btn', title: '修改名稱', 'aria-label': '修改名稱',
    onclick: () => openNameDialog(device.id),
  }, '✎');
  refs.catTag = el('span', { class: 'cat-tag' });
  refs.simTag = el('span', { class: 'sim-tag', hidden: true }, '尚未接上實測');
  refs.roTag = el('span', { class: 'ro-tag', hidden: true, title: '狀態是實測，但目前尚未開放從面板控制' }, '實測・僅讀取');
  refs.sub = el('p', { class: 'meta' }, refs.brand, refs.roomBtn, refs.catTag, refs.simTag, refs.roTag);
  refs.net = el('p', { class: 'net' });

  const card = el('article', { class: 'card', 'data-id': device.id },
    el('div', { class: 'card-head' },
      el('div', { class: 'icon', 'aria-hidden': 'true' }, (device.type === 'bluetooth' ? BT_ICONS[device.kind] : ICONS[device.type]) || '🔌'),
      el('div', { class: 'title' }, el('div', { class: 'name-row' }, refs.nameEl, refs.nameBtn), refs.sub, refs.net),
      refs.dot),
    statusList,
    el('div', { class: 'controls' }, ...controls.map((c) => buildControl(device, c, refs))),
    actionBar,
    refs.error);

  return { el: card, refs, device };
}

function updateCard(device) {
  let entry = cards.get(device.id);
  if (!entry) {
    entry = buildCard(device);
    cards.set(device.id, entry);
    grid.append(entry.el);
  }
  entry.device = device;
  const { refs, el: card } = entry;
  const s = device.state;
  const hasPower = device.controls.some((c) => c.key === 'power');
  // 電腦這類裝置：online 是它本身的狀態，reachable 才代表驅動能不能操作它
  const online = s.reachable !== undefined ? s.reachable !== false : s.online !== false;
  const isOn = hasPower ? Boolean(s.power) : s.online !== false;

  card.classList.toggle('is-off', !isOn);
  card.classList.toggle('is-offline', !online);
  // 模擬裝置：整張卡片反灰、控制項全部停用，讓人一眼看出哪些不是真的
  const sim = device.simulated === true;
  card.classList.toggle('is-sim', sim);
  refs.simTag.hidden = !sim;
  const readOnly = device.readOnly === true;
  const partial = !readOnly && !sim && device.controls.some((c) => c.readOnly === true);
  refs.roTag.hidden = !(readOnly || partial);
  refs.roTag.textContent = partial ? '實測・部分項目僅讀取' : '實測・僅讀取';
  card.hidden = (currentRoom !== ALL && device.room !== currentRoom)
    || (currentCategory !== ALL && device.categoryLabel !== currentCategory);
  refs.dot.classList.toggle('on', isOn && online);
  refs.dot.title = !online ? '離線' : isOn ? '運作中' : '關機';
  refs.brand.textContent = [device.brand, device.model].filter(Boolean).join(' ');
  refs.nameEl.textContent = device.name;
  refs.roomBtn.textContent = `📍 ${device.room || '未分配'} ✎`;
  refs.catTag.textContent = device.categoryLabel || '';
  renderNet(refs.net, device);
  refs.error.hidden = !device.error;
  refs.error.textContent = device.error || '';

  // 尚未接上實測的裝置：不顯示任何假數字，一律「—」
  for (const f of device.status) refs.status[f.key].textContent = sim ? '—' : formatStatus(f, device);

  const busy = s.rebooting === true || s.waking === true;
  for (const [key, input] of Object.entries(refs.inputs)) {
    const ctrl = device.controls.find((c) => c.key === key);
    const disabled = sim || readOnly || (ctrl && ctrl.readOnly === true) || !online || busy || (key !== 'power' && hasPower && !s.power);
    input.disabled = disabled;
    if (sim) {
      if (input.type === 'checkbox') input.checked = false;
      if (refs.outEls[key]) refs.outEls[key].textContent = '—';
      continue;
    }
    if (document.activeElement === input && input.type === 'range') continue; // 拖曳中不覆蓋
    if (input.tagName === 'SELECT') syncOptions(input, device.controls.find((c) => c.key === key));
    if (input.type === 'checkbox') input.checked = Boolean(s[key]);
    else if (s[key] !== undefined) input.value = String(s[key]);
    if (refs.outputs[key]) refs.outputs[key](s[key]);
  }
  for (const btn of Object.values(refs.actions)) {
    btn.disabled = sim || readOnly || !online || busy || (hasPower && !s.power);
  }
}

/** 選項可能隨裝置狀態變動（例如藍牙喇叭連線後多一個輸出），有變才重建 */
function syncOptions(select, ctrl) {
  if (!ctrl) return;
  const sig = ctrl.options.map((o) => `${o.value}=${o.label}`).join('|');
  if (select.dataset.sig === sig) return;
  select.dataset.sig = sig;
  select.replaceChildren(...ctrl.options.map((o) => el('option', { value: o.value }, o.label)));
}

/** 網路在線狀態：有實測結果就顯示實測，否則註明未偵測 */
function renderNet(node, device) {
  if (device.type === 'bluetooth') {
    const st = device.state;
    if (st.live) {
      const time = new Date(st.checkedAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
      node.replaceChildren('藍牙：', el('span', { class: st.connected ? 'real' : 'real down' }, st.connected ? '已連線' : '未連線'), `（實測 ${time}）`);
    } else {
      node.textContent = '藍牙：尚未取得實測資料';
    }
    return;
  }
  const p = device.presence;
  const addr = p?.ip || device.address;
  if (p) {
    const time = new Date(p.checkedAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
    node.replaceChildren(
      '網路：',
      el('span', { class: p.online ? 'real' : 'real down' }, p.online ? '在線' : '離線'),
      `（實測 ${time}）${addr ? ` · ${addr}` : ''}`,
    );
  } else {
    node.textContent = addr ? `網路：${addr}（未偵測）` : '網路：未設定位址';
  }
}

/** 篩選按鈕列：選項有變才重建 */
function renderChips(container, values, current, onPick) {
  const sig = values.join('|');
  if (container.dataset.sig !== sig) {
    container.dataset.sig = sig;
    container.replaceChildren(...values.map((v) => el('button', {
      type: 'button', role: 'tab', onclick: () => onPick(v),
    }, v)));
  }
  for (const b of container.children) b.setAttribute('aria-selected', String(b.textContent === current));
}

function rerenderAll() {
  for (const entry of cards.values()) updateCard(entry.device);
}

function renderFilters(devices, rooms) {
  knownRooms = rooms;
  if (currentRoom !== ALL && !rooms.includes(currentRoom)) currentRoom = ALL;
  renderChips(roomFiltersEl, [ALL, ...rooms], currentRoom, (v) => {
    currentRoom = v;
    renderFilters(devices, rooms);
    rerenderAll();
  });
  const cats = [...new Set(devices.map((d) => d.categoryLabel).filter(Boolean))];
  renderChips(categoryFiltersEl, [ALL, ...cats], currentCategory, (v) => {
    currentCategory = v;
    renderFilters(devices, rooms);
    rerenderAll();
  });
}

/* ---- 地點編輯 ---- */

function fillRoomOptions() {
  document.getElementById('room-options').replaceChildren(...knownRooms.map((r) => el('option', { value: r })));
}

function openNameDialog(id) {
  const { device } = cards.get(id);
  editingDeviceId = id;
  const input = document.getElementById('name-input');
  input.value = device.name || '';
  nameDialog.showModal();
  input.select();
}

nameForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('name-input').value;
  try {
    const updated = await api(`/api/devices/${encodeURIComponent(editingDeviceId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    nameDialog.close();
    updateCard(updated);
    toast(`已將名稱改為「${updated.name}」`);
    refresh();
  } catch (err) {
    toast(err.message, true);
  }
});

function openRoomDialog(id) {
  const { device } = cards.get(id);
  editingDeviceId = id;
  document.getElementById('room-dialog-title').textContent = `變更「${device.name}」的地點`;
  const input = document.getElementById('room-input');
  input.value = device.room || '';
  fillRoomOptions();
  roomDialog.showModal();
  input.select();
}

document.getElementById('room-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const room = document.getElementById('room-input').value;
  try {
    const updated = await api(`/api/devices/${encodeURIComponent(editingDeviceId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room }),
    });
    roomDialog.close();
    updateCard(updated);
    toast(`已將「${updated.name}」移到 ${updated.room}`);
    refresh();
  } catch (err) {
    toast(err.message, true);
  }
});

function renderRoomsList() {
  const counts = new Map();
  for (const { device } of cards.values()) counts.set(device.room, (counts.get(device.room) || 0) + 1);
  document.getElementById('rooms-list').replaceChildren(...knownRooms.map((room) => {
    const input = el('input', { value: room, maxlength: 20, 'aria-label': `${room} 的新名稱` });
    const save = el('button', {
      type: 'button', class: 'secondary',
      onclick: async () => {
        if (input.value.trim() === room) return;
        try {
          const res = await api('/api/rooms/rename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ from: room, to: input.value }),
          });
          if (currentRoom === room) currentRoom = input.value.trim();
          toast(`已將「${room}」改為「${input.value.trim()}」（${res.changed} 台裝置）`);
          await refresh();
          renderRoomsList();
        } catch (err) {
          toast(err.message, true);
        }
      },
    }, '改名');
    return el('li', {}, input, el('span', { class: 'count' }, `${counts.get(room) || 0} 台`), save);
  }));
}

document.getElementById('add-room').addEventListener('click', async () => {
  const input = document.getElementById('new-room-input');
  const name = input.value.trim();
  if (!name) return toast('請輸入地點名稱', true);
  try {
    await api('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    input.value = '';
    toast(`已新增地點「${name}」`);
    await refresh();
    renderRoomsList();
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById('manage-rooms').addEventListener('click', () => {
  renderRoomsList();
  roomsDialog.showModal();
});

for (const btn of document.querySelectorAll('dialog [data-close]')) {
  btn.addEventListener('click', () => btn.closest('dialog').close());
}

async function refresh() {
  if (refreshing) return; // 上一輪還沒回來就不重疊；等結果齊了才一次更新卡片
  refreshing = true;
  try {
    const { devices, rooms } = await api('/api/devices');
    renderFilters(devices, rooms);
    for (const d of devices) updateCard(d);
    const simCount = devices.filter((d) => d.simulated).length;
    const checked = devices.filter((d) => d.presence);
    const netOnline = checked.filter((d) => d.presence.online).length;
    summaryEl.textContent = `${devices.length} 台裝置，${simCount} 台尚未接上實測資料（只顯示「—」，無法操作）`
      + (checked.length ? `｜網路實測 ${netOnline}/${checked.length} 台在線` : '');
    const badge = document.getElementById('sim-badge');
    badge.hidden = !devices.some((d) => d.simulated);
    badge.textContent = '部分裝置尚未接上實測';
    badge.title = '標示「尚未接上實測」的卡片不顯示數值；「網路」那一行的在線狀態是實測。';
  } catch (err) {
    summaryEl.textContent = `無法連線到中樞：${err.message}`;
  } finally {
    refreshing = false;
  }
}

function schedulePolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(refresh, pollSeconds * 1000);
}

const settingsDialog = document.getElementById('settings-dialog');
const pollInput = document.getElementById('poll-input');
document.getElementById('open-settings').addEventListener('click', () => {
  pollInput.value = String(pollSeconds);
  settingsDialog.showModal();
});
document.getElementById('settings-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = Number(pollInput.value);
  if (!Number.isInteger(n) || n < 1 || n > 600) return toast('請輸入 1 到 600 的整數秒數', true);
  pollSeconds = n;
  localStorage.setItem(POLL_KEY, String(n));
  schedulePolling();
  settingsDialog.close();
  toast(`已改成每 ${n} 秒更新一次`);
});

refresh();
schedulePolling();
