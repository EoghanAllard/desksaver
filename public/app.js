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
  needs: new Set(),    // equipment filters
  bookings: {},        // date -> [booking]
  blocks: {},          // date -> [block]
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
const matchesFilters = (s) => (state.type === 'all' || s.type === state.type) && [...state.needs].every((n) => (s.features || []).includes(n));
const isFav = (id) => (state.me.favourites || []).includes(id);
const featureLabel = (k) => (state.layout.equipment || {})[k] || k;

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
  renderNeedChips();
  renderDayChips();
  renderSlot();
  await loadBookings();
  showView('map');
  renderBanner();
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

function renderNeedChips() {
  const box = $('#need-chips');
  box.innerHTML = '';
  for (const [key, label] of Object.entries(state.layout.equipment || {})) {
    const b = document.createElement('button');
    b.className = 'chip need' + (state.needs.has(key) ? ' on' : '');
    b.textContent = label;
    b.onclick = () => {
      if (state.needs.has(key)) state.needs.delete(key); else state.needs.add(key);
      renderNeedChips();
      render();
    };
    box.appendChild(b);
  }
}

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
  if (name === 'reports') renderReports();
  if (name === 'admin') renderAdmin();
}
$$('.tab-btn').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

// ---------- data ----------
async function loadBookings() {
  const days = new Set([...state.selectedDays, ...state.days]);
  await Promise.all([...days].map(async (d) => {
    const r = await api('/api/bookings?date=' + d);
    state.bookings[d] = r.bookings;
    state.blocks[d] = r.blocks;
  }));
  render();
  renderBanner();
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
  const blocks = days.flatMap((d) => (state.blocks[d] || []).filter((k) => k.spaceId === space.id).map((k) => ({ ...k, date: d })));
  // "Yours" only when you hold it on every chosen day; otherwise it still has free days.
  const status = blocks.length ? 'blocked' : booked ? 'booked' : mineDays === days.length ? 'mine' : (anyOther || mineDays) ? 'partial' : 'free';
  return { status, lines, blocks };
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
    const spaces = state.layout.spaces.filter((s) => s.buildingId === b.id && matchesFilters(s));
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
    const { status, lines, blocks } = spaceStatus(s);
    const dim = !matchesFilters(s);
    const g = el('g', { class: `space ${s.type} ${status}${dim ? ' dim' : ''}${state.selectedSpace === s.id ? ' selected' : ''}`, tabindex: 0 }, svg);
    el('rect', { x: s.x, y: s.y, width: s.w, height: s.h, rx: s.type === 'office' ? 8 : 6 }, g);
    const t = el('text', { x: s.x + s.w / 2, y: s.y + s.h / 2 + 4, 'text-anchor': 'middle' }, g);
    t.textContent = s.type === 'office' ? 'Office ' + s.id.split('-O')[1] : s.id.split('-D')[1];
    if (isFav(s.id)) { const st = el('text', { class: 'star', x: s.x + s.w - 8, y: s.y + 13, 'text-anchor': 'middle' }, g); st.textContent = '★'; }
    g.addEventListener('click', () => { state.selectedSpace = s.id; state.lastResults = null; render(); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.selectedSpace = s.id; render(); } });
    g.addEventListener('mousemove', (e) => showTip(e, s, status, lines, blocks));
    g.addEventListener('mouseleave', () => $('#tooltip').classList.add('hidden'));
  }
}

function showTip(e, s, status, lines, blocks = []) {
  const tip = $('#tooltip');
  const wrap = $('.map-wrap').getBoundingClientRect();
  const multi = state.selectedDays.size > 1;
  const who = lines.length
    ? lines.map((l) => `${esc(l.userName)} · ${multi ? esc(dayLabel(l.date)) + ' ' : ''}${l.start}–${l.end}`).join('<br>')
    : 'No bookings';
  const feats = (s.features || []).map(featureLabel).join(', ');
  const blk = blocks.length ? `<br>Unavailable: ${esc(blocks[0].reason)}` : '';
  tip.innerHTML = `<b>${esc(s.name)}</b>${feats ? `<br><span style="opacity:.75">${esc(feats)}</span>` : ''}${blk}<br>${who}`;
  tip.style.left = (e.clientX - wrap.left + 14) + 'px';
  tip.style.top = (e.clientY - wrap.top + 14) + 'px';
  tip.classList.remove('hidden');
}

const STATUS_TEXT = {
  free: 'Free for your chosen time',
  partial: 'Free for your chosen time (booked at other times)',
  booked: 'Booked for some or all of your chosen time',
  mine: 'You have this booked',
  blocked: 'Unavailable',
};

function renderPanel() {
  const panel = $('#panel');
  const s = state.layout.spaces.find((x) => x.id === state.selectedSpace);
  if (!s) {
    const favs = (state.me.favourites || []).map((id) => state.layout.spaces.find((x) => x.id === id)).filter(Boolean);
    let h = '<p class="muted">Pick a desk or office on the map to see who has booked it and to book it yourself.</p>';
    h += '<h4>Your favourites</h4>';
    h += favs.length
      ? '<ul class="fav-list">' + favs.map((f) => { const st = spaceStatus(f).status; return `<li data-fav="${f.id}"><span>★ ${esc(f.name)}</span><span class="status ${st}" style="margin:0">${st === 'free' || st === 'partial' ? 'Free' : st === 'mine' ? 'Yours' : st === 'blocked' ? 'Unavailable' : 'Booked'}</span></li>`; }).join('') + '</ul>'
      : '<p class="muted small">Star a desk you like and it will show here for quick booking.</p>';
    panel.innerHTML = h;
    panel.querySelectorAll('[data-fav]').forEach((li) => li.addEventListener('click', () => {
      const f = state.layout.spaces.find((x) => x.id === li.dataset.fav);
      state.building = f.buildingId; state.selectedSpace = f.id; state.lastResults = null; render();
    }));
    return;
  }
  const { status, lines, blocks } = spaceStatus(s);
  const isAdmin = state.me.role === 'admin';
  const w = window_();
  const days = sortedDays();

  let html = `<button class="fav-btn ${isFav(s.id) ? 'on' : ''}" id="fav-btn" title="${isFav(s.id) ? 'Remove from favourites' : 'Add to favourites'}">★</button>`;
  html += `<h3>${esc(s.name)}</h3><div class="muted">${s.type === 'office' ? `Office${s.capacity ? ` for ${s.capacity}` : ''}` : 'Hot desk'} · ${esc(state.layout.buildings.find((b) => b.id === s.buildingId).name)}</div>`;
  if ((s.features || []).length) html += '<div style="margin-top:6px">' + s.features.map((f) => `<span class="tag">${esc(featureLabel(f))}</span>`).join('') + '</div>';
  html += `<div class="status ${status}">${STATUS_TEXT[status]}</div>`;
  for (const k of blocks) {
    html += `<p class="small" style="margin:0 0 8px">${esc(dayLabel(k.date))}: <b>${esc(k.reason)}</b> <span class="muted">(blocked by ${esc(k.createdByName)})</span></p>`;
  }

  for (const d of days) {
    const dayLines = lines.filter((l) => l.date === d);
    html += `<h4>${esc(dayLabel(d))}</h4>`;
    if (!dayLines.length) { html += '<p class="muted" style="margin:0">Nobody has booked it.</p>'; continue; }
    html += '<ul>' + dayLines.map((l) => {
      const canCancel = l.userId === state.me.id || isAdmin;
      const note = l.adminBooked ? ` <span class="muted">(by ${esc(l.createdByName)})</span>` : '';
      const inTag = l.checkedInAt ? ' <span class="pill in">Checked in</span>' : '';
      return `<li><span><b>${esc(l.userName)}</b>${note}${inTag}<br><span class="muted">${l.start}–${l.end}</span></span>${canCancel ? `<button class="danger" data-cancel="${l.id}">Cancel</button>` : ''}</li>`;
    }).join('') + '</ul>';
  }

  const validTime = toMin(w.start) < toMin(w.end);
  html += '<div class="book-box">';
  if (isAdmin) {
    html += `<div class="admin-box"><b>Admin</b>
      <label>Book for <select id="book-for">${state.users.map((u) => `<option value="${u.id}" ${u.id === state.me.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>
      <label><input type="checkbox" id="override"> Override: cancel any clashing bookings</label></div>`;
  }
  const canBook = validTime && status !== 'blocked' && (status === 'free' || status === 'partial' || isAdmin);
  html += `<button class="primary" id="book-btn" ${canBook ? '' : 'disabled'}>Book ${days.length > 1 ? `${days.length} days` : esc(dayLabel(days[0]))}, ${w.start}–${w.end}</button>`;
  if (!validTime) html += '<p class="error">The end time must be after the start time.</p>';
  html += '</div>';
  if (isAdmin) {
    html += `<details style="margin-top:14px"><summary class="small">Make unavailable…</summary>
      <div class="admin-box" style="margin-top:8px">
        <label>From <input type="date" id="blk-from" value="${days[0]}"></label>
        <label>To <input type="date" id="blk-to" value="${days[days.length - 1]}"></label>
        <input id="blk-reason" placeholder="Reason (e.g. Broken monitor)" maxlength="80">
        <button class="secondary" id="blk-btn">Block this space</button>
        <span class="muted small">Bookings in this range will be cancelled.</span>
      </div></details>`;
  }

  if (state.lastResults) {
    html += '<h4>Result</h4><ul class="results">' + state.lastResults.map((r) =>
      `<li><span>${esc(dayLabel(r.date))}</span><span style="color:var(--${r.ok ? 'free' : 'booked'})">${r.ok ? 'Booked' + (r.replaced.length ? ` (replaced ${r.replaced.length})` : '') : esc(r.error)}</span></li>`).join('') + '</ul>';
  }
  panel.innerHTML = html;

  panel.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => cancelBooking(b.dataset.cancel)));
  const bookBtn = $('#book-btn');
  if (bookBtn) bookBtn.addEventListener('click', () => book(s));
  $('#fav-btn').addEventListener('click', async () => {
    state.me.favourites = (await api('/api/favourites/' + s.id, { method: 'POST' })).favourites;
    toast(isFav(s.id) ? `${s.name} added to favourites.` : `${s.name} removed from favourites.`);
    render();
  });
  const blkBtn = $('#blk-btn');
  if (blkBtn) blkBtn.addEventListener('click', () => blockSpace(s.id, $('#blk-from').value, $('#blk-to').value, $('#blk-reason').value));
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

async function blockSpace(spaceId, from, to, reason) {
  try {
    const r = await api('/api/admin/blocks', { method: 'POST', body: { spaceId, from, to, reason } });
    toast(`Blocked ${r.block.spaceName}${r.cancelled.length ? ` and cancelled ${r.cancelled.length} booking(s)` : ''}.`);
    await loadBookings();
    if (!$('#view-admin').classList.contains('hidden')) renderAdmin();
  } catch (err) { toast(err.message, true); }
}

// ---------- check-in ----------
function checkInState(b) {
  if (b.checkedInAt) return 'in';
  const ci = state.rules.checkIn;
  if (!ci.required || b.date !== state.rules.today) return 'expected';
  const now = new Date();
  const [h, m] = b.start.split(':').map(Number);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
  if (now < new Date(start.getTime() - ci.opensMinutesBefore * 60e3)) return 'expected';
  return 'open';
}
function releaseTime(b) {
  const made = b.createdAt ? new Date(b.createdAt) : null;
  const madeMin = made && b.date === state.rules.today ? made.getHours() * 60 + made.getMinutes() : 0;
  const t = Math.max(toMin(b.start), madeMin) + state.rules.checkIn.releaseAfterMinutes;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
async function doCheckIn(id) {
  try {
    await api(`/api/bookings/${id}/checkin`, { method: 'POST' });
    toast('Checked in. Have a good day!');
    await loadBookings();
    if (!$('#view-mine').classList.contains('hidden')) renderMine();
  } catch (err) { toast(err.message, true); }
}
async function renderBanner() {
  const banner = $('#checkin-banner');
  if (!state.me || !state.rules.checkIn.required) return banner.classList.add('hidden');
  const mine = (state.bookings[state.rules.today] || []).filter((b) => b.userId === state.me.id);
  const open = mine.find((b) => checkInState(b) === 'open');
  const done = mine.find((b) => b.checkedInAt);
  if (open) {
    banner.className = 'banner';
    banner.innerHTML = `<span>You're booked at <b>${esc(open.spaceName)}</b> today, ${open.start}–${open.end}. Check in by <b>${releaseTime(open)}</b> or it will be released for someone else.</span><button class="primary" id="banner-ci">Check in</button>`;
    $('#banner-ci').onclick = () => doCheckIn(open.id);
  } else if (done) {
    banner.className = 'banner ok';
    banner.innerHTML = `<span>You're checked in at <b>${esc(done.spaceName)}</b> today.</span>`;
  } else banner.classList.add('hidden');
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
  const pill = (b) => b.checkedInAt ? '<span class="pill in">Checked in</span>' : '<span class="pill expected">Expected</span>';
  $('#who-body').innerHTML = rows.length ? rows.map((b) => `<tr><td>${esc(b.userName)}</td><td>${esc(b.spaceName)}</td><td>${esc(buildingName(b.buildingId))}</td><td>${b.start}–${b.end}</td><td>${pill(b)}</td>
    <td>${b.userId === state.me.id || state.me.role === 'admin' ? `<button class="danger" data-cancel="${b.id}">Cancel</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="6" class="muted">Nobody has booked yet.</td></tr>';
  $$('#who-body [data-cancel]').forEach((b) => b.addEventListener('click', () => cancelBooking(b.dataset.cancel)));
}
$('#who-date').addEventListener('change', renderWho);
$('#who-search').addEventListener('input', renderWho);

// ---------- my bookings ----------
async function renderMine() {
  const { bookings } = await api('/api/my-bookings');
  const status = (b) => {
    const st = checkInState(b);
    if (st === 'in') return '<span class="pill in">Checked in</span>';
    if (st === 'open') return `<button class="primary" style="padding:4px 10px;font-size:13px" data-checkin="${b.id}">Check in</button> <span class="muted small">by ${releaseTime(b)}</span>`;
    return '<span class="pill expected">Booked</span>';
  };
  $('#mine-body').innerHTML = bookings.length ? bookings.map((b) => `<tr><td>${esc(dayLabel(b.date))}</td><td>${esc(b.spaceName)}</td><td>${esc(buildingName(b.buildingId))}</td><td>${b.start}–${b.end}</td><td>${status(b)}</td>
    <td><button class="danger" data-cancel="${b.id}">Cancel</button></td></tr>`).join('')
    : '<tr><td colspan="6" class="muted">You have no upcoming bookings.</td></tr>';
  $$('#mine-body [data-checkin]').forEach((b) => b.addEventListener('click', () => doCheckIn(b.dataset.checkin)));
  const ci = state.rules.checkIn;
  $('#checkin-help').textContent = ci.required
    ? `Check in when you arrive: it opens ${ci.opensMinutesBefore} minutes before your booking starts. If you haven't checked in ${ci.releaseAfterMinutes} minutes after the start, the space is released for someone else.`
    : '';
  $$('#mine-body [data-cancel]').forEach((b) => b.addEventListener('click', () => cancelBooking(b.dataset.cancel)));
}

// ---------- admin ----------
async function renderAdmin() {
  const [{ users }, { blocks }, { entries }] = await Promise.all([api('/api/admin/users'), api('/api/admin/blocks'), api('/api/admin/audit')]);
  state.users = users;
  $('#users-body').innerHTML = users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td><span class="badge ${u.role === 'admin' ? 'admin' : ''}">${u.role}</span></td></tr>`).join('');
  const sel = $('#block-space');
  if (!sel.options.length) {
    sel.innerHTML = state.layout.buildings.map((b) => `<optgroup label="${esc(b.name)}">${state.layout.spaces.filter((s) => s.buildingId === b.id).map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</optgroup>`).join('');
    const f = $('#block-form');
    f.from.value = state.rules.today; f.to.value = state.rules.today; f.from.min = state.rules.today; f.to.min = state.rules.today;
  }
  $('#blocks-body').innerHTML = blocks.length ? blocks.map((k) => `<tr><td>${esc(k.spaceName)}</td><td>${esc(dayLabel(k.from))}</td><td>${esc(dayLabel(k.to))}</td><td>${esc(k.reason)}</td><td>${esc(k.createdByName)}</td><td><button class="danger" data-unblock="${k.id}">Remove</button></td></tr>`).join('')
    : '<tr><td colspan="6" class="muted">All spaces are available.</td></tr>';
  $$('#blocks-body [data-unblock]').forEach((b) => b.addEventListener('click', async () => {
    try { await api('/api/admin/blocks/' + b.dataset.unblock, { method: 'DELETE' }); toast('Space is available again.'); renderAdmin(); loadBookings(); }
    catch (err) { toast(err.message, true); }
  }));
  $('#audit-body').innerHTML = entries.length ? entries.map((e) => `<tr><td>${esc(new Date(e.at).toLocaleString('en-IE', { dateStyle: 'short', timeStyle: 'short' }))}</td><td>${esc(e.userName)}</td><td>${esc(e.action)}</td><td>${esc(e.detail)}</td></tr>`).join('')
    : '<tr><td colspan="4" class="muted">Nothing yet.</td></tr>';
}
$('#user-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    await api('/api/admin/users', { method: 'POST', body: Object.fromEntries(f) });
    e.target.reset();
    toast('User added.');
    renderAdmin();
  } catch (err) { toast(err.message, true); }
});
$('#block-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  blockSpace(f.spaceId.value, f.from.value, f.to.value, f.reason.value).then(() => { f.reason.value = ''; });
});

// ---------- reports ----------
const report = { from: null, to: null };
function setRange(r) {
  const t = state.rules.today;
  if (r === 'ahead') { report.from = t; report.to = state.rules.lastBookable; }
  else { report.to = t; report.from = addDays(t, -(Number(r) - 1)); }
  $('#rep-from').value = report.from; $('#rep-to').value = report.to;
  $$('#range-seg button').forEach((b) => b.classList.toggle('active', b.dataset.range === String(r)));
}
$('#range-seg').addEventListener('click', (e) => { if (e.target.dataset.range) { setRange(e.target.dataset.range); renderReports(); } });
['#rep-from', '#rep-to'].forEach((id) => $(id).addEventListener('change', () => {
  report.from = $('#rep-from').value; report.to = $('#rep-to').value;
  $$('#range-seg button').forEach((b) => b.classList.remove('active'));
  renderReports();
}));

function shortDate(d) { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd).toLocaleDateString('en-IE', { day: 'numeric', month: 'short' }); }

// Single-series column chart (one brand colour, no legend needed) with hover tooltips.
function columnChart(rows, { value, label, tip, max = 100, unit = '%', weekendKey, W = 900, H = 230 }) {
  const L = 36, B = 26, T = 8;
  const plotW = W - L - 6, plotH = H - B - T;
  const n = rows.length || 1;
  const step = plotW / n, bw = Math.max(3, Math.min(34, step - 4));
  const y = (v) => T + plotH - (v / max) * plotH;
  let g = '';
  const tick = max <= 50 ? 10 : 20;
  for (let v = 0; v <= max; v += tick) {
    g += `<line class="grid" x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}${unit}</text>`;
  }
  const every = Math.ceil(n / 12);
  rows.forEach((r, i) => {
    const v = value(r), x = L + i * step + (step - bw) / 2, h = Math.max(v > 0 ? 2 : 0, (v / max) * plotH);
    const weekend = weekendKey && weekendKey(r);
    g += `<g><title>${esc(tip(r))}</title><rect class="hit" x="${L + i * step}" y="${T}" width="${step}" height="${plotH}"/>`;
    g += `<path class="bar${weekend ? ' weekend' : ''}" d="M${x},${T + plotH} v${-(h - Math.min(4, h))} q0,-${Math.min(4, h)} ${Math.min(4, h)},-${Math.min(4, h)} h${bw - 2 * Math.min(4, h)} q${Math.min(4, h)},0 ${Math.min(4, h)},${Math.min(4, h)} v${h - Math.min(4, h)} z"/></g>`;
    if (i % every === 0) g += `<text class="axis" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(label(r))}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}
function hbars(rows, labelKey, valueKey, unit = '%', max = 100) {
  return rows.map((r) => `<div class="hbar"><span>${esc(r[labelKey])}</span><div class="track"><div class="fill" style="width:${Math.min(100, (r[valueKey] / (max || 1)) * 100)}%"></div></div><span class="num">${r[valueKey]}${unit}</span></div>`).join('');
}
function table(rows, cols) {
  return `<table><thead><tr>${cols.map(([h, , n]) => `<th class="${n ? 'n' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cols.map(([, k, n]) => `<td class="${n ? 'n' : ''}">${esc(typeof k === 'function' ? k(r) : r[k])}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}" class="muted">None</td></tr>`}</tbody></table>`;
}

async function renderReports() {
  if (!report.from) setRange(30);
  $('#csv-link').href = `/api/admin/reports.csv?from=${report.from}&to=${report.to}`;
  let r;
  try { r = await api(`/api/admin/reports?from=${report.from}&to=${report.to}`); }
  catch (err) { $('#report').innerHTML = `<p class="error">${esc(err.message)}</p>`; return; }
  const s = r.summary;
  const niceMax = (vals) => { const m = Math.max(10, ...vals); return m <= 50 ? Math.ceil(m / 10) * 10 : Math.min(100, Math.ceil(m / 20) * 20); };
  const maxDay = niceMax(r.byDay.map((d) => d.occupancyPct));
  const maxWd = niceMax(r.byWeekday.map((d) => d.avgOccupancyPct));
  const slotTotal = r.bySlot.reduce((a, b) => a + b.count, 0) || 1;
  $('#report').innerHTML = `
    <div class="kpis">
      <div class="kpi"><div class="k">Average occupancy</div><div class="v">${s.avgOccupancyPct}%</div><div class="s">of ${r.totalSpaces} spaces, weekdays</div></div>
      <div class="kpi"><div class="k">Busiest day</div><div class="v">${s.peakDay ? s.peakDay.occupancyPct + '%' : '–'}</div><div class="s">${s.peakDay ? esc(dayLabel(s.peakDay.date)) : 'No bookings'}</div></div>
      <div class="kpi"><div class="k">Bookings</div><div class="v">${s.bookings.toLocaleString()}</div><div class="s">by ${s.people} people</div></div>
      <div class="kpi"><div class="k">No-show rate</div><div class="v">${s.noShowRatePct}%</div><div class="s">${s.noShows} released, not checked in</div></div>
      <div class="kpi"><div class="k">Cancellations</div><div class="v">${s.cancellations}</div><div class="s">in this period</div></div>
    </div>
    <div class="rgrid">
      <div class="rcard wide"><h3>Daily occupancy</h3><div class="sub">Share of all desks and offices in use each day. Hover a bar for details.</div>
        ${columnChart(r.byDay, { value: (d) => d.occupancyPct, label: (d) => shortDate(d.date), tip: (d) => `${dayLabel(d.date)}: ${d.occupancyPct}% (${d.desks} desks, ${d.offices} offices, ${d.noShows} no-shows)`, max: maxDay, weekendKey: (d) => d.weekday === 0 || d.weekday === 6 })}
        <details class="table-view"><summary>Show as table</summary>${table(r.byDay, [['Date', (d) => dayLabel(d.date)], ['Desks', 'desks', 1], ['Offices', 'offices', 1], ['Occupancy', (d) => d.occupancyPct + '%', 1], ['No-shows', 'noShows', 1]])}</details>
      </div>
      <div class="rcard"><h3>Average by weekday</h3><div class="sub">Helps plan cleaning, catering and heating.</div>
        ${columnChart(r.byWeekday, { value: (d) => d.avgOccupancyPct, label: (d) => d.weekday.slice(0, 3), tip: (d) => `${d.weekday}: ${d.avgOccupancyPct}% on average`, max: maxWd, W: 440, H: 260 })}
      </div>
      <div class="rcard"><h3>By building and type</h3><div class="sub">Average weekday occupancy.</div>
        ${hbars(r.byBuilding, 'building', 'avgOccupancyPct')}
        ${hbars(r.byType, 'type', 'avgOccupancyPct')}
        <h3 style="margin-top:14px">Booking length</h3><div class="sub">Share of bookings.</div>
        ${hbars(r.bySlot.map((x) => ({ ...x, pct: Math.round((x.count / slotTotal) * 100) })), 'slot', 'pct')}
      </div>
      <div class="rcard"><h3>Most booked spaces</h3>${table(r.topSpaces, [['Space', 'space'], ['Building', 'building'], ['Bookings', 'bookings', 1]])}</div>
      <div class="rcard"><h3>Least used spaces</h3><div class="sub">Candidates to remove, move or improve.</div>${table(r.leastUsed, [['Space', 'space'], ['Building', 'building'], ['Bookings', 'bookings', 1]])}</div>
      <div class="rcard"><h3>Most days in the office</h3>${table(r.topPeople, [['Person', 'name'], ['Days', 'days', 1], ['No-shows', 'noShows', 1]])}</div>
      <div class="rcard"><h3>Repeat no-shows</h3><div class="sub">People who didn't check in 2 or more times.</div>${table(r.repeatNoShows, [['Person', 'name'], ['No-shows', 'noShows', 1], ['Days in', 'days', 1]])}</div>
    </div>`;
}

// ---------- go ----------
start().catch(() => showLogin());
