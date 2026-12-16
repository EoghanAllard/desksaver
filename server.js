// DeskSaver - proof of concept desk and office booking app.
// Zero dependencies: needs only Node.js 18 or newer. Run with:  node server.js
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildSpaces } = require('./spaces');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---- Booking rules (change these to suit) --------------------------------
const RULES = {
  dayStart: '08:00',
  dayEnd: '18:00',
  slots: {
    full: { label: 'Full day', start: '08:00', end: '18:00' },
    am: { label: 'Morning', start: '08:00', end: '13:00' },
    pm: { label: 'Afternoon', start: '13:00', end: '18:00' },
  },
  maxDaysAhead: 2, // staff can book today plus this many days ahead
  stepMinutes: 30, // custom times must be on the half hour
  checkIn: {
    required: true,           // people must check in when they arrive
    opensMinutesBefore: 30,   // check-in opens this long before the booking starts
    releaseAfterMinutes: 60,  // no check-in this long after the start frees the space
  },
};

const SPACES = buildSpaces();
const SPACE_BY_ID = new Map(SPACES.spaces.map((s) => [s.id, s]));

// ---- Tiny JSON "database" -------------------------------------------------
let db;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function checkPassword(user, password) {
  const { hash } = hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}

function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function newId() {
  return crypto.randomUUID();
}

const FIRST = ['Aoife', 'Ciarán', 'Niamh', 'Seán', 'Orla', 'Pádraig', 'Siobhán', 'Conor', 'Gráinne', 'Darragh', 'Eimear', 'Fionn', 'Róisín', 'Cian', 'Aisling', 'Oisín', 'Clodagh', 'Tadhg', 'Saoirse', 'Liam', 'Caoimhe', 'Eoin', 'Ciara', 'Rory', 'Sinéad', 'Declan', 'Méabh', 'Ronan', 'Ailbhe', 'Colm'];
const LAST = ['Murphy', 'Kelly', 'Byrne', 'Walsh', 'Ryan', 'O’Brien', 'Doyle', 'McCarthy', 'Lynch', 'Kennedy', 'Quinn', 'Gallagher', 'Hayes', 'Moran', 'Burke', 'Daly', 'Nolan', 'Power', 'Brennan', 'Fitzgerald'];
const plain = (t) => t.normalize('NFD').replace(/[̀-ͯ’']/g, '').toLowerCase();

function seed() {
  const demoPassword = 'Demo123!';
  const people = [
    ['admin@example.com', 'Admin User', 'admin'],
    ['staff@example.com', 'Sam Staff', 'staff'],
  ];
  const used = new Set();
  for (let i = 0; people.length < 122; i++) {
    const name = `${FIRST[(i * 7) % FIRST.length]} ${LAST[(i * 3 + Math.floor(i / FIRST.length)) % LAST.length]}`;
    if (used.has(name)) continue;
    used.add(name);
    const [f, l] = name.split(' ');
    people.push([`${plain(f)}.${plain(l)}@example.com`, name, 'staff']);
  }
  const { salt, hash } = hashPassword(demoPassword); // same demo password for everyone
  const users = people.map(([email, name, role]) => ({ id: newId(), email, name, role, salt, hash, favourites: [] }));

  // Sample bookings: 6 weeks of history (for reports) plus the bookable days ahead.
  const bookings = [];
  const fillers = users.slice(2);
  const slotKeys = ['full', 'full', 'full', 'am', 'pm', 'custom'];
  let seedNo = 7;
  const rand = () => ((seedNo = (seedNo * 9301 + 49297) % 233280) / 233280);
  const weekdayBusy = [0, 0.55, 0.8, 0.85, 0.7, 0.35, 0]; // Sun..Sat share of people who come in
  const now = new Date();
  for (let d = -42; d <= RULES.maxDaysAhead; d++) {
    const date = addDays(today(), d);
    const [y, m, dd] = date.split('-').map(Number);
    const dow = new Date(y, m - 1, dd).getDay();
    let busy = weekdayBusy[dow];
    if (d > 0) busy *= d === 1 ? 0.6 : 0.35; // future days aren't fully booked yet
    const shuffled = [...fillers].sort(() => rand() - 0.5);
    const count = Math.round(shuffled.length * busy * (0.85 + rand() * 0.3));
    for (let i = 0; i < count; i++) {
      // People prefer desks, and Building A is the most popular.
      const r = rand();
      const pool = SPACES.spaces.filter((s) => (r < 0.82 ? s.type === 'desk' : s.type === 'office'));
      const weighted = pool.filter((s) => rand() < (s.buildingId === 'A' ? 1 : s.buildingId === 'B' ? 0.75 : 0.5));
      const space = (weighted.length ? weighted : pool)[Math.floor(rand() * (weighted.length || pool.length))];
      const key = slotKeys[Math.floor(rand() * slotKeys.length)];
      const slot = key === 'custom' ? { start: '10:00', end: '15:00' } : RULES.slots[key];
      const user = shuffled[i];
      const clash = bookings.some(
        (b) => b.date === date && b.status === 'active' && (b.spaceId === space.id || b.userId === user.id) && overlaps(b, slot)
      );
      if (clash) continue;
      const b = {
        id: newId(), spaceId: space.id, date, start: slot.start, end: slot.end,
        userId: user.id, createdBy: user.id, createdAt: new Date().toISOString(),
        status: 'active', checkedInAt: null,
      };
      const startTime = new Date(y, m - 1, dd, ...slot.start.split(':').map(Number));
      if (startTime < now) {
        const roll = rand();
        if (roll < 0.07) { b.status = 'cancelled'; b.cancelledAt = startTime.toISOString(); b.cancelledBy = user.id; }
        else if (roll < 0.15 && d < 0) { b.status = 'released'; }
        else b.checkedInAt = new Date(startTime.getTime() + rand() * 40 * 60e3).toISOString();
      }
      bookings.push(b);
    }
  }
  return { users, bookings, blocks: [], audit: [] };
}

function loadDb({ reset = false } = {}) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (reset || !fs.existsSync(DB_FILE)) {
    db = seed();
    save();
    console.log(reset ? 'Database reset with demo data.' : 'Created database with demo data.');
  } else {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    // Upgrade files from the first version of the app.
    db.blocks = db.blocks || [];
    db.audit = db.audit || [];
    db.users.forEach((u) => { u.favourites = u.favourites || []; });
    db.bookings.forEach((b) => { b.status = b.status || 'active'; if (b.checkedInAt === undefined) b.checkedInAt = null; });
  }
  releaseNoShows();
}

// ---- Dates and times ------------------------------------------------------
function pad(n) { return String(n).padStart(2, '0'); }
function fmtDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function today() { return fmtDate(new Date()); }
function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return fmtDate(new Date(y, m - 1, d + n));
}
function toMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
function overlaps(a, b) { return toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end); }
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// ---- Sessions -------------------------------------------------------------
const sessions = new Map(); // token -> { userId, expires }
const SESSION_HOURS = 12;

function getUser(req) {
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)ds_session=([a-f0-9]+)/);
  if (!match) return null;
  const s = sessions.get(match[1]);
  if (!s || s.expires < Date.now()) { sessions.delete(match[1]); return null; }
  return db.users.find((u) => u.id === s.userId) || null;
}

function publicUser(u) { return { id: u.id, email: u.email, name: u.name, role: u.role }; }

// ---- HTTP helpers ---------------------------------------------------------
function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) { reject(new Error('Body too large')); req.destroy(); }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('Invalid JSON')); }
    });
  });
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon' };

function serveStatic(req, res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': (MIME[path.extname(file)] || 'application/octet-stream') + '; charset=utf-8' });
    res.end(buf);
  });
}

// ---- Booking logic --------------------------------------------------------
const isActive = (b) => b.status === 'active';
const activeOn = (date) => db.bookings.filter((b) => b.date === date && isActive(b));

function userName(id) { const u = db.users.find((x) => x.id === id); return u ? u.name : 'Unknown'; }

function audit(actor, action, detail) {
  db.audit.push({ at: new Date().toISOString(), userId: actor ? actor.id : null, userName: actor ? actor.name : 'System', action, detail });
  if (db.audit.length > 5000) db.audit = db.audit.slice(-5000);
}

function bookingView(b) {
  const u = db.users.find((x) => x.id === b.userId);
  const space = SPACE_BY_ID.get(b.spaceId);
  return {
    id: b.id, spaceId: b.spaceId, spaceName: space ? space.name : b.spaceId,
    buildingId: space ? space.buildingId : null,
    date: b.date, start: b.start, end: b.end, status: b.status, checkedInAt: b.checkedInAt,
    userId: b.userId, userName: u ? u.name : 'Unknown', userEmail: u ? u.email : '',
    createdByName: userName(b.createdBy), adminBooked: b.createdBy !== b.userId, createdAt: b.createdAt,
  };
}

function blocksOn(date) { return db.blocks.filter((k) => k.from <= date && k.to >= date); }
function blockView(k) {
  const space = SPACE_BY_ID.get(k.spaceId);
  return { ...k, spaceName: space ? space.name : k.spaceId, createdByName: userName(k.createdBy) };
}

function startDate(b) {
  const [y, m, d] = b.date.split('-').map(Number);
  const [h, mi] = b.start.split(':').map(Number);
  return new Date(y, m - 1, d, h, mi);
}

// Free up spaces where nobody checked in in time.
function releaseNoShows() {
  if (!RULES.checkIn.required) return;
  const cutoff = Date.now() - RULES.checkIn.releaseAfterMinutes * 60e3;
  let changed = 0;
  for (const b of db.bookings) {
    // Booked after the start time (e.g. a full day booked at 2pm)? The clock starts when it was booked.
    const from = Math.max(startDate(b).getTime(), Date.parse(b.createdAt) || 0);
    if (isActive(b) && !b.checkedInAt && from < cutoff) {
      b.status = 'released';
      b.releasedAt = new Date().toISOString();
      changed++;
    }
  }
  if (changed) { audit(null, 'auto-release', `${changed} booking(s) released after no check-in`); save(); }
}

function resolveTimes(body) {
  if (body.slot && body.slot !== 'custom') {
    const s = RULES.slots[body.slot];
    if (!s) throw httpError(400, 'Unknown time option.');
    return { start: s.start, end: s.end };
  }
  const { start, end } = body;
  if (!TIME_RE.test(start || '') || !TIME_RE.test(end || '')) throw httpError(400, 'Choose a start and end time.');
  if (toMin(start) >= toMin(end)) throw httpError(400, 'The end time must be after the start time.');
  if (toMin(start) < toMin(RULES.dayStart) || toMin(end) > toMin(RULES.dayEnd)) {
    throw httpError(400, `Bookings must be between ${RULES.dayStart} and ${RULES.dayEnd}.`);
  }
  if (toMin(start) % RULES.stepMinutes || toMin(end) % RULES.stepMinutes) {
    throw httpError(400, `Times must be on the ${RULES.stepMinutes}-minute mark.`);
  }
  return { start, end };
}

function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

function cancel(b, actor, reason) {
  b.status = 'cancelled';
  b.cancelledAt = new Date().toISOString();
  b.cancelledBy = actor ? actor.id : null;
  if (reason) b.cancelReason = reason;
}

function createBookings(actor, body) {
  const space = SPACE_BY_ID.get(body.spaceId);
  if (!space) throw httpError(400, 'That desk or office does not exist.');
  const dates = Array.isArray(body.dates) ? [...new Set(body.dates)] : [];
  if (!dates.length || dates.some((d) => !DATE_RE.test(d))) throw httpError(400, 'Choose at least one day.');
  const { start, end } = resolveTimes(body);
  const isAdmin = actor.role === 'admin';
  const override = isAdmin && body.override === true;

  let target = actor;
  if (body.userId && body.userId !== actor.id) {
    if (!isAdmin) throw httpError(403, 'Only admins can book for someone else.');
    target = db.users.find((u) => u.id === body.userId);
    if (!target) throw httpError(400, 'That person was not found.');
  }

  const first = today();
  const last = addDays(first, RULES.maxDaysAhead);
  const results = [];
  for (const date of dates.sort()) {
    if (date < first) { results.push({ date, ok: false, error: 'That day is in the past.' }); continue; }
    if (date > last && !isAdmin) {
      results.push({ date, ok: false, error: `You can only book up to ${RULES.maxDaysAhead} days ahead.` });
      continue;
    }
    const block = blocksOn(date).find((k) => k.spaceId === space.id);
    if (block) { results.push({ date, ok: false, error: `Not available: ${block.reason}.` }); continue; }
    if (date === first && toMin(end) <= new Date().getHours() * 60 + new Date().getMinutes()) {
      results.push({ date, ok: false, error: 'That time has already passed today.' });
      continue;
    }
    const wanted = { start, end };
    const spaceClash = activeOn(date).filter((b) => b.spaceId === space.id && overlaps(b, wanted));
    const personClash = activeOn(date).filter((b) => b.userId === target.id && b.spaceId !== space.id && overlaps(b, wanted));
    if ((spaceClash.length || personClash.length) && !override) {
      const msg = spaceClash.length
        ? `Already booked by ${userName(spaceClash[0].userId)} (${spaceClash[0].start}–${spaceClash[0].end}).`
        : `${target.id === actor.id ? 'You already have' : target.name + ' already has'} ${bookingView(personClash[0]).spaceName} booked then.`;
      results.push({ date, ok: false, error: msg });
      continue;
    }
    const removed = [...spaceClash, ...personClash];
    removed.forEach((b) => cancel(b, actor, 'Overridden by admin'));
    const booking = {
      id: newId(), spaceId: space.id, date, start, end, userId: target.id,
      createdBy: actor.id, createdAt: new Date().toISOString(), status: 'active', checkedInAt: null,
    };
    db.bookings.push(booking);
    audit(actor, removed.length ? 'override' : 'book',
      `${space.name} on ${date} ${start}–${end} for ${target.name}${removed.length ? ` (replaced ${removed.map((b) => userName(b.userId)).join(', ')})` : ''}`);
    results.push({ date, ok: true, booking: bookingView(booking), replaced: removed.map(bookingView) });
  }
  save();
  return results;
}

function checkIn(user, b) {
  if (b.userId !== user.id) throw httpError(403, 'You can only check in to your own booking.');
  if (!isActive(b)) throw httpError(400, 'This booking is no longer active.');
  if (b.checkedInAt) throw httpError(400, 'You have already checked in.');
  const opens = startDate(b).getTime() - RULES.checkIn.opensMinutesBefore * 60e3;
  if (Date.now() < opens) throw httpError(400, `Check-in opens ${RULES.checkIn.opensMinutesBefore} minutes before your booking starts.`);
  b.checkedInAt = new Date().toISOString();
  audit(user, 'check-in', `${bookingView(b).spaceName} on ${b.date}`);
  save();
}

// ---- Reports --------------------------------------------------------------
function weekday(date) { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).getDay(); }

function buildReport(from, to) {
  const inRange = db.bookings.filter((b) => b.date >= from && b.date <= to);
  const used = inRange.filter((b) => isActive(b)); // kept bookings (checked in, or still upcoming)
  const released = inRange.filter((b) => b.status === 'released');
  const cancelled = inRange.filter((b) => b.status === 'cancelled');
  const totalSpaces = SPACES.spaces.length;
  const countBy = (list, fn) => list.reduce((m, x) => { const k = fn(x); m[k] = (m[k] || 0) + 1; return m; }, {});

  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const workDays = days.filter((d) => ![0, 6].includes(weekday(d)));

  const byDay = days.map((date) => {
    const list = used.filter((b) => b.date === date);
    const spaces = new Set(list.map((b) => b.spaceId));
    const desks = [...spaces].filter((id) => SPACE_BY_ID.get(id)?.type === 'desk').length;
    return {
      date, weekday: weekday(date), bookings: list.length, desks, offices: spaces.size - desks,
      occupancyPct: Math.round((spaces.size / totalSpaces) * 100),
      noShows: released.filter((b) => b.date === date).length,
    };
  });
  const workRows = byDay.filter((r) => workDays.includes(r.date));
  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const byWeekday = [1, 2, 3, 4, 5].map((w) => ({
    weekday: names[w], avgOccupancyPct: Math.round(avg(workRows.filter((r) => r.weekday === w).map((r) => r.occupancyPct))),
  }));

  const byBuilding = SPACES.buildings.map((bl) => {
    const spaces = SPACES.spaces.filter((s) => s.buildingId === bl.id);
    const ids = new Set(spaces.map((s) => s.id));
    const daily = workDays.map((d) => new Set(used.filter((b) => b.date === d && ids.has(b.spaceId)).map((b) => b.spaceId)).size / spaces.length);
    return { building: bl.name, spaces: spaces.length, avgOccupancyPct: Math.round(avg(daily) * 100), bookings: used.filter((b) => ids.has(b.spaceId)).length };
  });

  const byType = ['desk', 'office'].map((type) => {
    const ids = new Set(SPACES.spaces.filter((s) => s.type === type).map((s) => s.id));
    const daily = workDays.map((d) => new Set(used.filter((b) => b.date === d && ids.has(b.spaceId)).map((b) => b.spaceId)).size / ids.size);
    return { type: type === 'desk' ? 'Desks' : 'Offices', spaces: ids.size, avgOccupancyPct: Math.round(avg(daily) * 100) };
  });

  const slotName = (b) => {
    const hit = Object.values(RULES.slots).find((s) => s.start === b.start && s.end === b.end);
    return hit ? hit.label : 'Custom hours';
  };
  const bySlot = Object.entries(countBy(used, slotName)).map(([slot, count]) => ({ slot, count })).sort((a, b) => b.count - a.count);

  const spaceCounts = countBy(used, (b) => b.spaceId);
  const spaceRows = SPACES.spaces.map((s) => ({
    space: s.name, building: SPACES.buildings.find((x) => x.id === s.buildingId).name, type: s.type, bookings: spaceCounts[s.id] || 0,
  }));
  const topSpaces = [...spaceRows].sort((a, b) => b.bookings - a.bookings).slice(0, 10);
  const leastUsed = [...spaceRows].sort((a, b) => a.bookings - b.bookings).slice(0, 10);

  const personCounts = countBy(used, (b) => b.userId);
  const personNoShows = countBy(released, (b) => b.userId);
  const topPeople = Object.entries(personCounts).map(([id, n]) => ({ name: userName(id), days: n, noShows: personNoShows[id] || 0 }))
    .sort((a, b) => b.days - a.days).slice(0, 10);
  const repeatNoShows = Object.entries(personNoShows).map(([id, n]) => ({ name: userName(id), noShows: n, days: personCounts[id] || 0 }))
    .filter((r) => r.noShows >= 2).sort((a, b) => b.noShows - a.noShows).slice(0, 10);

  const peak = [...workRows].sort((a, b) => b.occupancyPct - a.occupancyPct)[0] || null;
  const decided = used.length + released.length;
  return {
    from, to, totalSpaces,
    summary: {
      bookings: used.length,
      people: new Set(used.map((b) => b.userId)).size,
      avgOccupancyPct: Math.round(avg(workRows.map((r) => r.occupancyPct))),
      peakDay: peak ? { date: peak.date, occupancyPct: peak.occupancyPct } : null,
      noShowRatePct: decided ? Math.round((released.length / decided) * 100) : 0,
      noShows: released.length,
      cancellations: cancelled.length,
    },
    byDay, byWeekday, byBuilding, byType, bySlot, topSpaces, leastUsed, topPeople, repeatNoShows,
  };
}

function csvCell(v) { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

function bookingsCsv(from, to) {
  const rows = db.bookings.filter((b) => b.date >= from && b.date <= to).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const head = ['Date', 'Start', 'End', 'Space', 'Type', 'Building', 'Person', 'Email', 'Status', 'Checked in at', 'Booked by'];
  const lines = rows.map((b) => {
    const v = bookingView(b);
    const s = SPACE_BY_ID.get(b.spaceId) || {};
    const status = b.status === 'released' ? 'No-show (released)' : b.status === 'cancelled' ? 'Cancelled' : b.checkedInAt ? 'Checked in' : 'Booked';
    return [b.date, b.start, b.end, v.spaceName, s.type, SPACES.buildings.find((x) => x.id === s.buildingId)?.name, v.userName, v.userEmail, status, b.checkedInAt || '', v.createdByName].map(csvCell).join(',');
  });
  return '﻿' + [head.join(','), ...lines].join('\r\n');
}

// ---- Routes ---------------------------------------------------------------
async function handleApi(req, res, url) {
  const method = req.method;
  const p = url.pathname;
  releaseNoShows();

  if (method === 'POST' && p === '/api/login') {
    const { email, password } = await readBody(req);
    const user = db.users.find((u) => u.email.toLowerCase() === String(email || '').trim().toLowerCase());
    if (!user || !checkPassword(user, String(password || ''))) return send(res, 401, { error: 'Wrong email or password.' });
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, { userId: user.id, expires: Date.now() + SESSION_HOURS * 3600e3 });
    return send(res, 200, { user: publicUser(user) }, {
      'Set-Cookie': `ds_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_HOURS * 3600}`,
    });
  }

  const user = getUser(req);
  if (!user) return send(res, 401, { error: 'Please sign in.' });

  if (method === 'POST' && p === '/api/logout') {
    const m = (req.headers.cookie || '').match(/ds_session=([a-f0-9]+)/);
    if (m) sessions.delete(m[1]);
    return send(res, 200, { ok: true }, { 'Set-Cookie': 'ds_session=; Path=/; Max-Age=0' });
  }

  if (method === 'GET' && p === '/api/me') {
    return send(res, 200, {
      user: { ...publicUser(user), favourites: user.favourites },
      rules: { ...RULES, today: today(), lastBookable: addDays(today(), RULES.maxDaysAhead) },
    });
  }

  if (method === 'GET' && p === '/api/spaces') return send(res, 200, SPACES);

  if (method === 'GET' && p === '/api/bookings') {
    const date = url.searchParams.get('date');
    if (!DATE_RE.test(date || '')) return send(res, 400, { error: 'Missing date.' });
    const list = activeOn(date).map(bookingView);
    list.sort((a, b) => a.start.localeCompare(b.start));
    return send(res, 200, { bookings: list, blocks: blocksOn(date).map(blockView) });
  }

  if (method === 'GET' && p === '/api/my-bookings') {
    const list = db.bookings.filter((b) => b.userId === user.id && b.date >= today() && isActive(b)).map(bookingView);
    list.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    return send(res, 200, { bookings: list });
  }

  if (method === 'POST' && p === '/api/bookings') {
    const body = await readBody(req);
    return send(res, 200, { results: createBookings(user, body) });
  }

  const one = p.match(/^\/api\/bookings\/([\w-]+)(\/checkin)?$/);
  if (one) {
    const b = db.bookings.find((x) => x.id === one[1]);
    if (!b) return send(res, 404, { error: 'Booking not found.' });
    if (method === 'POST' && one[2]) { checkIn(user, b); return send(res, 200, { booking: bookingView(b) }); }
    if (method === 'DELETE' && !one[2]) {
      if (b.userId !== user.id && user.role !== 'admin') return send(res, 403, { error: 'You can only cancel your own bookings.' });
      if (!isActive(b)) return send(res, 400, { error: 'This booking is no longer active.' });
      cancel(b, user, b.userId !== user.id ? 'Cancelled by admin' : null);
      audit(user, 'cancel', `${bookingView(b).spaceName} on ${b.date} ${b.start}–${b.end} (${userName(b.userId)})`);
      save();
      return send(res, 200, { ok: true });
    }
  }

  const fav = p.match(/^\/api\/favourites\/([\w-]+)$/);
  if (method === 'POST' && fav) {
    if (!SPACE_BY_ID.has(fav[1])) return send(res, 404, { error: 'Unknown space.' });
    const i = user.favourites.indexOf(fav[1]);
    if (i >= 0) user.favourites.splice(i, 1); else user.favourites.push(fav[1]);
    save();
    return send(res, 200, { favourites: user.favourites });
  }

  // ---- Admin only ----
  if (p.startsWith('/api/admin/')) {
    if (user.role !== 'admin') return send(res, 403, { error: 'Admins only.' });

    if (method === 'GET' && p === '/api/admin/users') {
      return send(res, 200, { users: db.users.map(publicUser).sort((a, b) => a.name.localeCompare(b.name)) });
    }
    if (method === 'POST' && p === '/api/admin/users') {
      const { email, name, password, role } = await readBody(req);
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanEmail)) return send(res, 400, { error: 'Enter a valid email.' });
      if (!String(name || '').trim()) return send(res, 400, { error: 'Enter a name.' });
      if (String(password || '').length < 8) return send(res, 400, { error: 'Password must be at least 8 characters.' });
      if (db.users.some((u) => u.email.toLowerCase() === cleanEmail)) return send(res, 400, { error: 'That email already has an account.' });
      const { salt, hash } = hashPassword(String(password));
      const u = { id: newId(), email: cleanEmail, name: String(name).trim(), role: role === 'admin' ? 'admin' : 'staff', salt, hash, favourites: [] };
      db.users.push(u);
      audit(user, 'add user', `${u.name} (${u.role})`);
      save();
      return send(res, 200, { user: publicUser(u) });
    }

    if (p === '/api/admin/reports' || p === '/api/admin/reports.csv') {
      const to = url.searchParams.get('to') || today();
      const from = url.searchParams.get('from') || addDays(to, -29);
      if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) return send(res, 400, { error: 'Choose a valid date range.' });
      if (p.endsWith('.csv')) {
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="desksaver-bookings-${from}-to-${to}.csv"`,
        });
        return res.end(bookingsCsv(from, to));
      }
      return send(res, 200, buildReport(from, to));
    }

    if (method === 'GET' && p === '/api/admin/blocks') {
      const list = db.blocks.filter((k) => k.to >= today()).map(blockView).sort((a, b) => a.from.localeCompare(b.from));
      return send(res, 200, { blocks: list });
    }
    if (method === 'POST' && p === '/api/admin/blocks') {
      const { spaceId, from, to, reason } = await readBody(req);
      if (!SPACE_BY_ID.has(spaceId)) return send(res, 400, { error: 'Unknown space.' });
      if (!DATE_RE.test(from || '') || !DATE_RE.test(to || '') || from > to) return send(res, 400, { error: 'Choose a valid date range.' });
      const why = String(reason || '').trim() || 'Blocked';
      const k = { id: newId(), spaceId, from, to, reason: why.slice(0, 80), createdBy: user.id, createdAt: new Date().toISOString() };
      db.blocks.push(k);
      const hit = db.bookings.filter((b) => isActive(b) && b.spaceId === spaceId && b.date >= from && b.date <= to);
      hit.forEach((b) => cancel(b, user, `Space blocked: ${why}`));
      audit(user, 'block', `${SPACE_BY_ID.get(spaceId).name} ${from} to ${to}: ${why}${hit.length ? ` (cancelled ${hit.length} booking(s))` : ''}`);
      save();
      return send(res, 200, { block: blockView(k), cancelled: hit.map(bookingView) });
    }
    const blk = p.match(/^\/api\/admin\/blocks\/([\w-]+)$/);
    if (method === 'DELETE' && blk) {
      const k = db.blocks.find((x) => x.id === blk[1]);
      if (!k) return send(res, 404, { error: 'Not found.' });
      db.blocks = db.blocks.filter((x) => x !== k);
      audit(user, 'unblock', `${SPACE_BY_ID.get(k.spaceId)?.name} ${k.from} to ${k.to}`);
      save();
      return send(res, 200, { ok: true });
    }

    if (method === 'GET' && p === '/api/admin/audit') {
      return send(res, 200, { entries: db.audit.slice(-200).reverse() });
    }
  }

  return send(res, 404, { error: 'Not found.' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
    return serveStatic(req, res, url.pathname);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    return send(res, status, { error: status === 500 ? 'Something went wrong.' : err.message });
  }
});

loadDb({ reset: process.argv.includes('--reset') });
setInterval(releaseNoShows, 60e3);
server.listen(PORT, () => {
  console.log(`DeskSaver is running at http://localhost:${PORT}`);
  console.log('Demo sign-in: admin@example.com or staff@example.com, password Demo123!');
});
