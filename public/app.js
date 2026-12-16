'use strict';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const SVGNS = 'http://www.w3.org/2000/svg';

const state = {
  me: null, rules: null, layout: null,
  days: [],            // bookable day options (YYYY-MM-DD)
  selectedDays: new Set(),
  slot: 'full', start: '08:00', end: '18:00',
  type: 'all', building: null, selectedSpace: null,
  bookings: {},        // date -> [booking]
  users: [],
  lastResults: null,
};

// ---------- helpers ----------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') { showLogin(); throw new Error(data.error || 'Please sign in.'); }
  if (!res.ok) throw new Error(data.error || 'Request failed.');
  return data;
}
let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}
function dayLabel(dateStr, long = false) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const txt = dt.toLocaleDateString('en-IE', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
  if (dateStr === state.rules.today) return 'Today, ' + txt;
  if (dateStr === addDays(state.rules.today, 1)) return 'Tomorrow, ' + txt;
  return txt;
}
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const overlaps = (a, b) => toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);
function window_() {
  if (state.slot === 'custom') return { start: state.start, end: state.end };
  const s = state.rules.slots[state.slot];
  return { start: s.start, end: s.end };
}
const sortedDays = () => [...state.selectedDays].sort();

// ---------- auth ----------
function showLogin() {
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
  $('#login-email').focus();
}
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#login-error').textContent = '';
  try {
    await api('/api/login', { method: 'POST', body: { email: $('#login-email').value, password: $('#login-password').value } });
    $('#login-password').value = '';
    await start();
  } catch (err) { $('#login-error').textContent = err.message; }
});
$('#logout').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  state.me = null;
  state.selectedSpace = null;
  state.lastResults = null;
  $('#toast').classList.add('hidden');
  showLogin();
});

// ---------- startup ----------
async function start() {
  const me = await api('/api/me');
  state.me = me.user;
  state.rules = me.rules;
  state.layout = state.layout || await api('/api/spaces');
  state.building = state.building || state.layout.buildings[0].id;

  state.days = [];
  for (let d = state.rules.today; d <= state.rules.lastBookable; d = addDays(d, 1)) state.days.push(d);
  state.selectedDays = new Set([state.rules.today]);

  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  $('#me-name').textContent = state.me.name;
  $('#me-role').textContent = state.me.role;
  $('#me-role').className = 'badge' + (state.me.role === 'admin' ? ' admin' : '');
  $$('.admin-only').forEach((el) => el.classList.toggle('hidden', state.me.role !== 'admin'));
  $('#admin-date').min = state.rules.today;

  if (state.me.role === 'admin') state.users = (await api('/api/admin/users')).users;

  buildTimeSelects();
  renderDayChips();
  renderSlot();
  await loadBookings();
  showView('map');
}

// ---------- controls ----------
function renderDayChips() {
  const box = $('#day-chips');
  box.innerHTML = '';
  for (const d of state.days) {
    const b = document.createElement('button');
    b.className = 'chip' + (state.selectedDays.has(d) ? ' on' : '');
    b.textContent = dayLabel(d);
    b.onclick = async () => {
      if (state.selectedDays.has(d)) { if (state.selectedDays.size > 1) state.selectedDays.delete(d); }
      else state.selectedDays.add(d);
      renderDayChips();
      await loadBookings();
    };
    box.appendChild(b);
  }
  const who = $('#who-date');
  const keep = who.value;
  who.innerHTML = state.days.map((d) => `<option value="${d}">${esc(dayLabel(d, true))}</option>`).join('');
  if (keep && state.days.includes(keep)) who.value = keep;
}
$('#admin-date').addEventListener('change', async (e) => {
  const d = e.target.value;
  if (!d || d < state.rules.today) return;
  if (!state.days.includes(d)) { state.days.push(d); state.days.sort(); }
  state.selectedDays.add(d);
  e.target.value = '';
  renderDayChips();
  await loadBookings();
});

function buildTimeSelects() {
  const opts = [];
  for (let m = toMin(state.rules.dayStart); m <= toMin(state.rules.dayEnd); m += state.rules.stepMinutes) {
    const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    opts.push(`<option>${t}</option>`);
  }
  $('#start-time').innerHTML = opts.slice(0, -1).join('');
  $('#end-time').innerHTML = opts.slice(1).join('');
  $('#start-time').value = '09:00';
  $('#end-time').value = '12:00';
}
function renderSlot() {
  $$('#slot-seg button').forEach((b) => b.classList.toggle('active', b.dataset.slot === state.slot));
  $('#custom-times').classList.toggle('hidden', state.slot !== 'custom');
  if (state.slot === 'custom') { state.start = $('#start-time').value; state.end = $('#end-time').value; }
  const w = window_();
  $('#time-summary').textContent = state.slot === 'custom' ? '' : `${w.start}–${w.end}`;
}
$('#slot-seg').addEventListener('click', (e) => {
  if (!e.target.dataset.slot) return;
  state.slot = e.target.dataset.slot;
  renderSlot();
  render();
});
['#start-time', '#end-time'].forEach((id) => $(id).addEventListener('change', () => {
  if (toMin($('#start-time').value) >= toMin($('#end-time').value)) {
    toast('The end time must be after the start time.', true);
  }
  renderSlot();
  render();
}));
$('#type-seg').addEventListener('click', (e) => {
  if (!e.target.dataset.type) return;
  state.type = e.target.dataset.type;
  $$('#type-seg button').forEach((b) => b.classList.toggle('active', b === e.target));
  render();
});

// ---------- views ----------
function showView(name) {
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  $$('.view').forEach((v) => v.classList.add('hidden'));
  $('#view-' + name).classList.remove('hidden');
  $('#controls').classList.toggle('hidden', name !== 'map');
  if (name === 'who') renderWho();
  if (name === 'mine') renderMine();
  if (name === 'users') renderUsers();
}
$$('.tab-btn').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

// ---------- data ----------
async function loadBookings() {
  const days = new Set([...state.selectedDays, ...state.days]);
  await Promise.all([...days].map(async (d) => {
    state.bookings[d] = (await api('/api/bookings?date=' + d)).bookings;
  }));
  render();
}

function spaceStatus(space) {
  const w = window_();
  const days = sortedDays();
  let anyOther = false, booked = false, mineDays = 0;
  const lines = [];
  for (const d of days) {
    let mineToday = false;
    for (const b of (state.bookings[d] || []).filter((x) => x.spaceId === space.id)) {
      lines.push({ ...b });
      if (overlaps(b, w)) { if (b.userId === state.me.id) mineToday = true; else booked = true; }
      else anyOther = true;
    }
    if (mineToday) mineDays++;
  }
  // "Yours" only when you hold it on every chosen day; otherwise it still has free days.
  const status = booked ? 'booked' : mineDays === days.length ? 'mine' : (anyOther || mineDays) ? 'partial' : 'free';
  return { status, lines };
}

// ---------- map ----------
function render() {
  if (!state.me) return;
  renderBuildingTabs();
  renderMap();
  renderPanel();
}

function renderBuildingTabs() {
  const box = $('#building-tabs');
  box.innerHTML = '';
  for (const b of state.layout.buildings) {
    const spaces = state.layout.spaces.filter((s) => s.buildingId === b.id && (state.type === 'all' || s.type === state.type));
    const free = spaces.filter((s) => ['free', 'partial'].includes(spaceStatus(s).status)).length;
    const btn = document.createElement('button');
    btn.className = b.id === state.building ? 'active' : '';
    btn.innerHTML = `${esc(b.name)}<small>${free} of ${spaces.length} free</small>`;
    btn.onclick = () => { state.building = b.id; state.selectedSpace = null; render(); };
    box.appendChild(btn);
  }
}

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
}

function renderMap() {
  const svg = $('#map');
  const b = state.layout.buildings.find((x) => x.id === state.building);
  svg.setAttribute('viewBox', `0 0 ${b.width} ${b.height}`);
  svg.innerHTML = '';
  if (b.floorPlan) el('image', { href: b.floorPlan, x: 0, y: 0, width: b.width, height: b.height }, svg);
  else el('rect', { class: 'floor', x: 5, y: 5, width: b.width - 10, height: b.height - 10, rx: 10 }, svg);

  for (const f of state.layout.features.filter((x) => x.buildingId === b.id)) {
    const g = el('g', { class: 'feature' }, svg);
    el('rect', { x: f.x, y: f.y, width: f.w, height: f.h, rx: 6 }, g);
    const t = el('text', { x: f.x + f.w / 2, y: f.y + f.h / 2 + 5, 'text-anchor': 'middle' }, g);
    t.textContent = f.label;
  }

  for (const s of state.layout.spaces.filter((x) => x.buildingId === b.id)) {
    const { status, lines } = spaceStatus(s);
    const dim = state.type !== 'all' && s.type !== state.type;
    const g = el('g', { class: `space ${s.type} ${status}${dim ? ' dim' : ''}${state.selectedSpace === s.id ? ' selected' : ''}`, tabindex: 0 }, svg);
    el('rect', { x: s.x, y: s.y, width: s.w, height: s.h, rx: s.type === 'office' ? 8 : 6 }, g);
    const t = el('text', { x: s.x + s.w / 2, y: s.y + s.h / 2 + 4, 'text-anchor': 'middle' }, g);
    t.textContent = s.type === 'office' ? 'Office ' + s.id.split('-O')[1] : s.id.split('-D')[1];
    g.addEventListener('click', () => { state.selectedSpace = s.id; state.lastResults = null; render(); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.selectedSpace = s.id; render(); } });
    g.addEventListener('mousemove', (e) => showTip(e, s, status, lines));
    g.addEventListener('mouseleave', () => $('#tooltip').classList.add('hidden'));
  }
}

function showTip(e, s, status, lines) {
  const tip = $('#tooltip');
  const wrap = $('.map-wrap').getBoundingClientRect();
  const multi = state.selectedDays.size > 1;
  const who = lines.length
    ? lines.map((l) => `${esc(l.userName)} · ${multi ? esc(dayLabel(l.date)) + ' ' : ''}${l.start}–${l.end}`).join('<br>')
    : 'No bookings';
  tip.innerHTML = `<b>${esc(s.name)}</b><br>${who}`;
  tip.style.left = (e.clientX - wrap.left + 14) + 'px';
  tip.style.top = (e.clientY - wrap.top + 14) + 'px';
  tip.classList.remove('hidden');
}

const STATUS_TEXT = {
  free: 'Free for your chosen time',
  partial: 'Free for your chosen time (booked at other times)',
  booked: 'Booked for some or all of your chosen time',
  mine: 'You have this booked',
};

function renderPanel() {
  const panel = $('#panel');
  const s = state.layout.spaces.find((x) => x.id === state.selectedSpace);
  if (!s) {
    panel.innerHTML = '<p class="muted">Pick a desk or office on the map to see who has booked it and to book it yourself.</p>';
    return;
  }
  const { status, lines } = spaceStatus(s);
  const isAdmin = state.me.role === 'admin';
  const w = window_();
  const days = sortedDays();

  let html = `<h3>${esc(s.name)}</h3><div class="muted">${s.type === 'office' ? 'Private office' : 'Hot desk'} · ${esc(state.layout.buildings.find((b) => b.id === s.buildingId).name)}</div>`;
  html += `<div class="status ${status}">${STATUS_TEXT[status]}</div>`;

  for (const d of days) {
    const dayLines = lines.filter((l) => l.date === d);
    html += `<h4>${esc(dayLabel(d))}</h4>`;
    if (!dayLines.length) { html += '<p class="muted" style="margin:0">Nobody has booked it.</p>'; continue; }
    html += '<ul>' + dayLines.map((l) => {
      const canCancel = l.userId === state.me.id || isAdmin;
      const note = l.adminBooked ? ` <span class="muted">(by ${esc(l.createdByName)})</span>` : '';
      return `<li><span><b>${esc(l.userName)}</b>${note}<br><span class="muted">${l.start}–${l.end}</span></span>${canCancel ? `<button class="danger" data-cancel="${l.id}">Cancel</button>` : ''}</li>`;
    }).join('') + '</ul>';
  }

  const validTime = toMin(w.start) < toMin(w.end);
  html += '<div class="book-box">';
  if (isAdmin) {
    html += `<div class="admin-box"><b>Admin</b>
      <label>Book for <select id="book-for">${state.users.map((u) => `<option value="${u.id}" ${u.id === state.me.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label><input type="checkbox" id="override"> Override: cancel any clashing bookings</label></div>`;
  }
  const canBook = validTime && (status === 'free' || status === 'partial' || isAdmin);
  html += `<button class="primary" id="book-btn" ${canBook ? '' : 'disabled'}>Book ${days.length > 1 ? `${days.length} days` : esc(dayLabel(days[0]))}, ${w.start}–${w.end}</button>`;
  if (!validTime) html += '<p class="error">The end time must be after the start time.</p>';
  html += '</div>';

  if (state.lastResults) {
    html += '<h4>Result</h4><ul class="results">' + state.lastResults.map((r) =>
      `<li><span>${esc(dayLabel(r.date))}</span><span style="color:var(--${r.ok ? 'free' : 'booked'})">${r.ok ? 'Booked' + (r.replaced.length ? ` (replaced ${r.replaced.length})` : '') : esc(r.error)}</span></li>`).join('') + '</ul>';
  }
  panel.innerHTML = html;

  panel.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => cancelBooking(b.dataset.cancel)));
  const bookBtn = $('#book-btn');
  if (bookBtn) bookBtn.addEventListener('click', () => book(s));
}

async function book(space) {
  const body = { spaceId: space.id, dates: sortedDays(), slot: state.slot, ...window_() };
  if (state.me.role === 'admin') {
    body.userId = $('#book-for').value;
    body.override = $('#override').checked;
  }
  try {
    const { results } = await api('/api/bookings', { method: 'POST', body });
    state.lastResults = results;
    const ok = results.filter((r) => r.ok).length;
    toast(ok === results.length ? `Booked ${space.name}.` : `${ok} of ${results.length} days booked. See details.`, ok < results.length);
    await loadBookings();
  } catch (err) { toast(err.message, true); }
}

async function cancelBooking(id) {
  if (!window.confirm('Cancel this booking?')) return;
  try {
    await api('/api/bookings/' + id, { method: 'DELETE' });
    toast('Booking cancelled.');
    state.lastResults = null;
    await loadBookings();
    if (!$('#view-mine').classList.contains('hidden')) renderMine();
    if (!$('#view-who').classList.contains('hidden')) renderWho();
  } catch (err) { toast(err.message, true); }
}

// ---------- who's in ----------
function buildingName(id) { const b = state.layout.buildings.find((x) => x.id === id); return b ? b.name : ''; }
async function renderWho() {
  const d = $('#who-date').value || state.rules.today;
  state.bookings[d] = (await api('/api/bookings?date=' + d)).bookings;
  const q = $('#who-search').value.trim().toLowerCase();
  const rows = state.bookings[d]
    .filter((b) => !q || [b.userName, b.spaceName, buildingName(b.buildingId)].join(' ').toLowerCase().includes(q))
    .sort((a, b) => a.userName.localeCompare(b.userName));
  $('#who-body').innerHTML = rows.length ? rows.map((b) => `<tr><td>${esc(b.userName)}</td><td>${esc(b.spaceName)}</td><td>${esc(buildingName(b.buildingId))}</td><td>${b.start}–${b.end}</td>
    <td>${b.userId === state.me.id || state.me.role === 'admin' ? `<button class="danger" data-cancel="${b.id}">Cancel</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="5" class="muted">Nobody has booked yet.</td></tr>';
  $$('#who-body [data-cancel]').forEach((b) => b.addEventListener('click', () => cancelBooking(b.dataset.cancel)));
}
$('#who-date').addEventListener('change', renderWho);
$('#who-search').addEventListener('input', renderWho);

// ---------- my bookings ----------
async function renderMine() {
  const { bookings } = await api('/api/my-bookings');
  $('#mine-body').innerHTML = bookings.length ? bookings.map((b) => `<tr><td>${esc(dayLabel(b.date))}</td><td>${esc(b.spaceName)}</td><td>${esc(buildingName(b.buildingId))}</td><td>${b.start}–${b.end}</td>
    <td><button class="danger" data-cancel="${b.id}">Cancel</button></td></tr>`).join('')
    : '<tr><td colspan="5" class="muted">You have no upcoming bookings.</td></tr>';
  $$('#mine-body [data-cancel]').forEach((b) => b.addEventListener('click', () => cancelBooking(b.dataset.cancel)));
}

// ---------- admin users ----------
async function renderUsers() {
  state.users = (await api('/api/admin/users')).users;
  $('#users-body').innerHTML = state.users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td><span class="badge ${u.role === 'admin' ? 'admin' : ''}">${u.role}</span></td></tr>`).join('');
}
$('#user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    await api('/api/admin/users', { method: 'POST', body: Object.fromEntries(f) });
    e.target.reset();
    toast('User added.');
    renderUsers();
  } catch (err) { toast(err.message, true); }
});

// ---------- go ----------
start().catch(() => showLogin());
