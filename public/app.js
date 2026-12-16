'use strict';

/*
 * 前端完全依後端回傳的 schema（status / controls）產生卡片，
 * 新增裝置類型不需要修改這個檔案。
 */

const ICONS = { vacuum: '🤖', styler: '👔', tv: '📺', router: '📶', purifier: '🌬️', aircon: '❄️', modem: '🐢', repeater: '📡', audio: '🎵' };
const POLL_MS = 2000;

const ALL = '全部';

const grid = document.getElementById('grid');
const roomFiltersEl = document.getElementById('room-filters');
const categoryFiltersEl = document.getElementById('category-filters');
const emptyEl = document.getElementById('empty');
const summaryEl = document.getElementById('summary');
const toastEl = document.getElementById('toast');
const dialog = document.getElementById('rooms-dialog');
const cards = new Map(); // id -> { el, device, refs }
let currentRoom = ALL;
let currentCategory = ALL;
let layout = { rooms: [], categories: [] };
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
      return el('div', { class: 'row range' },
        el('div', { class: 'row' }, el('label', { for: inputId }, ctrl.label), out),
        input);
    }
    default:
      return null;
  }
}

function buildCard(device) {
  const refs = { inputs: {}, outputs: {}, status: {}, actions: {} };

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
  refs.sub = el('p');
  refs.tags = el('div', { class: 'tags' });

  const card = el('article', { class: 'card', 'data-id': device.id },
    el('div', { class: 'card-head' },
      el('div', { class: 'icon', 'aria-hidden': 'true' }, ICONS[device.type] || '🔌'),
      el('div', { class: 'title' }, el('h2', {}, device.name), refs.sub, refs.tags),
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
  const isOn = hasPower ? Boolean(s.power) : s.online !== false;
  const online = s.online !== false;

  card.classList.toggle('is-off', !isOn);
  card.classList.toggle('is-offline', !online);
  card.hidden = !matchesFilters(device);
  refs.dot.classList.toggle('on', isOn && online);
  refs.dot.title = !online ? '離線' : isOn ? '運作中' : '關機';
  refs.sub.textContent = device.brand;
  const tagSig = `${device.room}|${device.category}`;
  if (refs.tags.dataset.sig !== tagSig) {
    refs.tags.dataset.sig = tagSig;
    refs.tags.replaceChildren(
      device.room ? el('span', { class: 'tag tag-room' }, `📍 ${device.room}`) : null,
      el('span', { class: 'tag tag-category' }, categoryLabel(device.category)),
    );
  }
  refs.error.hidden = !device.error;
  refs.error.textContent = device.error || '';

  for (const f of device.status) refs.status[f.key].textContent = formatStatus(f, device);

  const busy = s.rebooting === true;
  for (const [key, input] of Object.entries(refs.inputs)) {
    const disabled = !online || busy || (key !== 'power' && hasPower && !s.power);
    input.disabled = disabled;
    if (document.activeElement === input && input.type === 'range') continue; // 拖曳中不覆蓋
    if (input.tagName === 'SELECT') syncOptions(input, device.controls.find((c) => c.key === key));
    if (input.type === 'checkbox') input.checked = Boolean(s[key]);
    else if (s[key] !== undefined) input.value = String(s[key]);
    if (refs.outputs[key]) refs.outputs[key](s[key]);
  }
  for (const btn of Object.values(refs.actions)) {
    btn.disabled = !online || busy || (hasPower && !s.power);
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

// ---- 依地點／種類篩選 ----

function categoryLabel(key) {
  return layout.categories.find((c) => c.key === key)?.label ?? key;
}

function matchesFilters(device) {
  return (currentRoom === ALL || device.room === currentRoom)
    && (currentCategory === ALL || device.category === currentCategory);
}

function allDevices() {
  return [...cards.values()].map((e) => e.device);
}

/** 一排標籤按鈕；內容（名稱、數量）有變才重建 */
function renderTabs(container, items, current, onPick) {
  const sig = items.map((i) => `${i.value}:${i.count}`).join('|');
  if (container.dataset.sig !== sig) {
    container.dataset.sig = sig;
    container.replaceChildren(...items.map((item) => el('button', {
      type: 'button', role: 'tab', 'data-value': item.value,
      onclick: () => onPick(item.value),
    }, item.label, el('span', { class: 'count' }, String(item.count)))));
  }
  for (const b of container.children) b.setAttribute('aria-selected', String(b.dataset.value === current));
}

function renderFilters() {
  const devices = allDevices();
  // 地點／種類被刪除或改名後，原本的篩選已不存在就回到「全部」
  if (currentRoom !== ALL && !layout.rooms.includes(currentRoom)) currentRoom = ALL;
  if (currentCategory !== ALL && !devices.some((d) => d.category === currentCategory)) currentCategory = ALL;

  const roomItems = [{ value: ALL, label: ALL, count: devices.length },
    ...layout.rooms.map((r) => ({ value: r, label: r, count: devices.filter((d) => d.room === r).length }))];
  renderTabs(roomFiltersEl, roomItems, currentRoom, (v) => { currentRoom = v; applyFilters(); });

  const catItems = [{ value: ALL, label: ALL, count: devices.length },
    ...layout.categories
      .map((c) => ({ value: c.key, label: c.label, count: devices.filter((d) => d.category === c.key).length }))
      .filter((c) => c.count > 0)];
  renderTabs(categoryFiltersEl, catItems, currentCategory, (v) => { currentCategory = v; applyFilters(); });
}

/** 卡片依地點順序、再依種類排列 */
function sortCards() {
  const roomIdx = (d) => { const i = layout.rooms.indexOf(d.room); return i === -1 ? Infinity : i; };
  const catIdx = (d) => layout.categories.findIndex((c) => c.key === d.category);
  const entries = [...cards.values()].sort((a, b) => roomIdx(a.device) - roomIdx(b.device)
    || catIdx(a.device) - catIdx(b.device));
  const sig = entries.map((e) => e.device.id).join('|');
  if (grid.dataset.sig === sig) return;
  grid.dataset.sig = sig;
  grid.append(...entries.map((e) => e.el));
}

function applyFilters() {
  renderFilters();
  sortCards();
  let visible = 0;
  for (const entry of cards.values()) {
    updateCard(entry.device);
    if (!entry.el.hidden) visible += 1;
  }
  emptyEl.hidden = visible > 0 || cards.size === 0;
}

// ---- 管理地點 ----

const roomListEl = document.getElementById('room-list');
const deviceRoomsEl = document.getElementById('device-rooms');

async function saveRooms(rooms) {
  layout = { ...layout, ...(await api('/api/rooms', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rooms }),
  })) };
}

async function roomAction(fn) {
  try {
    await fn();
  } catch (err) {
    toast(err.message, true);
  }
  await refresh();
  renderRoomDialog();
}

function renderRoomDialog() {
  const devices = allDevices();
  roomListEl.replaceChildren(...layout.rooms.map((room, i) => {
    const count = devices.filter((d) => d.room === room).length;
    const input = el('input', { type: 'text', value: room, maxlength: 20, 'aria-label': `地點名稱：${room}` });
    const commit = () => {
      const to = input.value.trim();
      if (!to || to === room) { input.value = room; return; }
      roomAction(async () => {
        layout = { ...layout, ...(await api('/api/rooms/rename', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: room, to }),
        })) };
        if (currentRoom === room) currentRoom = to;
        toast(`已把「${room}」改名為「${to}」`);
      });
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    input.addEventListener('change', commit);
    const move = (delta) => roomAction(() => {
      const next = [...layout.rooms];
      [next[i], next[i + delta]] = [next[i + delta], next[i]];
      return saveRooms(next);
    });
    return el('li', {},
      input,
      el('span', { class: 'room-count' }, `${count} 台`),
      el('button', { type: 'button', 'aria-label': `把${room}往上移`, disabled: i === 0, onclick: () => move(-1) }, '↑'),
      el('button', { type: 'button', 'aria-label': `把${room}往下移`, disabled: i === layout.rooms.length - 1, onclick: () => move(1) }, '↓'),
      el('button', {
        type: 'button', class: 'danger', disabled: count > 0,
        title: count > 0 ? '請先把裝置移到其他地點' : undefined,
        onclick: () => roomAction(() => saveRooms(layout.rooms.filter((r) => r !== room))),
      }, '刪除'));
  }));

  deviceRoomsEl.replaceChildren(...devices.map((d) => {
    const selectId = `room-of-${d.id}`;
    const select = el('select', {
      id: selectId,
      onchange: (e) => roomAction(() => api(`/api/devices/${encodeURIComponent(d.id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room: e.target.value }),
      })),
    }, ...layout.rooms.map((r) => el('option', { value: r, selected: r === d.room }, r)));
    return el('li', {},
      el('label', { for: selectId }, `${ICONS[d.type] || '🔌'} ${d.name}`),
      select);
  }));
}

document.getElementById('manage-rooms').addEventListener('click', () => {
  renderRoomDialog();
  dialog.showModal();
});
document.getElementById('rooms-close').addEventListener('click', () => dialog.close());
document.getElementById('add-room').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('new-room');
  const name = input.value.trim();
  if (!name) return;
  roomAction(async () => {
    await saveRooms([...layout.rooms, name]);
    input.value = '';
    toast(`已新增地點「${name}」`);
  });
});

async function refresh() {
  try {
    const { devices, rooms, categories } = await api('/api/devices');
    layout = { rooms, categories };
    for (const d of devices) {
      if (cards.has(d.id)) cards.get(d.id).device = d;
      else updateCard(d);
    }
    applyFilters();
    const on = devices.filter((d) => (d.controls.some((c) => c.key === 'power') ? d.state.power : d.state.online !== false)).length;
    summaryEl.textContent = `${devices.length} 台裝置，${on} 台運作中`;
    document.getElementById('sim-badge').hidden = !devices.some((d) => d.simulated);
  } catch (err) {
    summaryEl.textContent = `無法連線到中樞：${err.message}`;
  }
}

refresh();
setInterval(refresh, POLL_MS);
