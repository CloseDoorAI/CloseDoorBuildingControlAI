'use strict';

/*
 * 前端完全依後端回傳的 schema（status / controls）產生卡片，
 * 新增裝置類型不需要修改這個檔案。
 */

const ICONS = { vacuum: '🤖', styler: '👔', tv: '📺', router: '📶', purifier: '🌬️', aircon: '❄️', modem: '🐢', repeater: '📡', audio: '🎵' };
const POLL_MS = 2000;

const grid = document.getElementById('grid');
const filtersEl = document.getElementById('filters');
const summaryEl = document.getElementById('summary');
const toastEl = document.getElementById('toast');
const cards = new Map(); // id -> { el, device, refs }
let currentRoom = '全部';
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

  const card = el('article', { class: 'card', 'data-id': device.id },
    el('div', { class: 'card-head' },
      el('div', { class: 'icon', 'aria-hidden': 'true' }, ICONS[device.type] || '🔌'),
      el('div', { class: 'title' }, el('h2', {}, device.name), refs.sub),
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
  card.hidden = currentRoom !== '全部' && device.room !== currentRoom;
  refs.dot.classList.toggle('on', isOn && online);
  refs.dot.title = !online ? '離線' : isOn ? '運作中' : '關機';
  refs.sub.textContent = [device.brand, device.room].filter(Boolean).join(' · ');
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

function renderFilters(devices) {
  const rooms = ['全部', ...new Set(devices.map((d) => d.room).filter(Boolean))];
  if (filtersEl.childElementCount === rooms.length) return;
  filtersEl.replaceChildren(...rooms.map((room) => el('button', {
    type: 'button', role: 'tab', 'aria-selected': String(room === currentRoom),
    onclick: () => {
      currentRoom = room;
      for (const b of filtersEl.children) b.setAttribute('aria-selected', String(b.textContent === room));
      for (const entry of cards.values()) updateCard(entry.device);
    },
  }, room)));
}

async function refresh() {
  try {
    const { devices } = await api('/api/devices');
    renderFilters(devices);
    for (const d of devices) updateCard(d);
    const on = devices.filter((d) => (d.controls.some((c) => c.key === 'power') ? d.state.power : d.state.online !== false)).length;
    summaryEl.textContent = `${devices.length} 台裝置，${on} 台運作中`;
    document.getElementById('sim-badge').hidden = !devices.some((d) => d.simulated);
  } catch (err) {
    summaryEl.textContent = `無法連線到中樞：${err.message}`;
  }
}

refresh();
setInterval(refresh, POLL_MS);
