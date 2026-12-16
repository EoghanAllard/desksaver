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

function seed() {
  const demoPassword = 'Demo123!';
  const people = [
    ['admin@example.com', 'Admin User', 'admin'],
    ['staff@example.com', 'Sam Staff', 'staff'],
    ['aoife.murphy@example.com', 'Aoife Murphy'],
    ['ciaran.kelly@example.com', 'Ciarán Kelly'],
    ['niamh.byrne@example.com', 'Niamh Byrne'],
    ['sean.walsh@example.com', 'Seán Walsh'],
    ['orla.ryan@example.com', 'Orla Ryan'],
    ['padraig.obrien@example.com', 'Pádraig O’Brien'],
    ['siobhan.doyle@example.com', 'Siobhán Doyle'],
    ['conor.mccarthy@example.com', 'Conor McCarthy'],
    ['grainne.lynch@example.com', 'Gráinne Lynch'],
    ['darragh.kennedy@example.com', 'Darragh Kennedy'],
    ['eimear.quinn@example.com', 'Eimear Quinn'],
    ['fionn.gallagher@example.com', 'Fionn Gallagher'],
    ['roisin.hayes@example.com', 'Róisín Hayes'],
    ['cian.moran@example.com', 'Cian Moran'],
    ['aisling.burke@example.com', 'Aisling Burke'],
    ['oisin.daly@example.com', 'Oisín Daly'],
    ['clodagh.nolan@example.com', 'Clodagh Nolan'],
    ['tadhg.power@example.com', 'Tadhg Power'],
  ];
  const users = people.map(([email, name, role = 'staff']) => {
    const { salt, hash } = hashPassword(demoPassword);
    return { id: newId(), email, name, role, salt, hash };
  });

  // Sprinkle some sample bookings over the next three days so the map looks lived in.
  const bookings = [];
  const fillers = users.slice(2);
  const slotKeys = ['full', 'full', 'am', 'pm'];
  let seedNo = 7;
  const rand = () => ((seedNo = (seedNo * 9301 + 49297) % 233280) / 233280);
  for (let d = 0; d <= RULES.maxDaysAhead; d++) {
    const date = addDays(today(), d);
    const shuffled = [...fillers].sort(() => rand() - 0.5);
    const count = 12 - d * 3;
    for (let i = 0; i < count; i++) {
      const space = SPACES.spaces[Math.floor(rand() * SPACES.spaces.length)];
      const slot = RULES.slots[slotKeys[Math.floor(rand() * slotKeys.length)]];
      const user = shuffled[i];
      const clash = bookings.some(
        (b) => b.date === date && (b.spaceId === space.id || b.userId === user.id) && overlaps(b, slot)
      );
      if (clash) continue;
      bookings.push({
        id: newId(), spaceId: space.id, date, start: slot.start, end: slot.end,
        userId: user.id, createdBy: user.id, createdAt: new Date().toISOString(),
      });
    }
  }
  return { users, bookings };
}

function loadDb({ reset = false } = {}) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (reset || !fs.existsSync(DB_FILE)) {
    db = seed();
    save();
    console.log(reset ? 'Database reset with demo data.' : 'Created database with demo data.');
  } else {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  }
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
function bookingView(b) {
  const u = db.users.find((x) => x.id === b.userId);
  const by = db.users.find((x) => x.id === b.createdBy);
  const space = SPACE_BY_ID.get(b.spaceId);
  return {
    id: b.id, spaceId: b.spaceId, spaceName: space ? space.name : b.spaceId,
    buildingId: space ? space.buildingId : null,
    date: b.date, start: b.start, end: b.end,
    userId: b.userId, userName: u ? u.name : 'Unknown', userEmail: u ? u.email : '',
    createdByName: by ? by.name : '', adminBooked: b.createdBy !== b.userId,
  };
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
    const wanted = { start, end };
    const spaceClash = db.bookings.filter((b) => b.date === date && b.spaceId === space.id && overlaps(b, wanted));
    const personClash = db.bookings.filter(
      (b) => b.date === date && b.userId === target.id && b.spaceId !== space.id && overlaps(b, wanted)
    );
    if ((spaceClash.length || personClash.length) && !override) {
      const msg = spaceClash.length
        ? `Already booked by ${bookingView(spaceClash[0]).userName} (${spaceClash[0].start}–${spaceClash[0].end}).`
        : `${target.id === actor.id ? 'You already have' : target.name + ' already has'} ${bookingView(personClash[0]).spaceName} booked then.`;
      results.push({ date, ok: false, error: msg });
      continue;
    }
    // Admin override: remove anything in the way.
    const removed = [...spaceClash, ...personClash];
    if (removed.length) db.bookings = db.bookings.filter((b) => !removed.includes(b));
    const booking = {
      id: newId(), spaceId: space.id, date, start, end, userId: target.id,
      createdBy: actor.id, createdAt: new Date().toISOString(),
    };
    db.bookings.push(booking);
    results.push({ date, ok: true, booking: bookingView(booking), replaced: removed.map(bookingView) });
  }
  save();
  return results;
}

// ---- Routes ---------------------------------------------------------------
async function handleApi(req, res, url) {
  const method = req.method;
  const p = url.pathname;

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
      user: publicUser(user),
      rules: { ...RULES, today: today(), lastBookable: addDays(today(), RULES.maxDaysAhead) },
    });
  }

  if (method === 'GET' && p === '/api/spaces') return send(res, 200, SPACES);

  if (method === 'GET' && p === '/api/bookings') {
    const date = url.searchParams.get('date');
    if (!DATE_RE.test(date || '')) return send(res, 400, { error: 'Missing date.' });
    const list = db.bookings.filter((b) => b.date === date).map(bookingView);
    list.sort((a, b) => a.start.localeCompare(b.start));
    return send(res, 200, { bookings: list });
  }

  if (method === 'GET' && p === '/api/my-bookings') {
    const list = db.bookings.filter((b) => b.userId === user.id && b.date >= today()).map(bookingView);
    list.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    return send(res, 200, { bookings: list });
  }

  if (method === 'POST' && p === '/api/bookings') {
    const body = await readBody(req);
    return send(res, 200, { results: createBookings(user, body) });
  }

  const del = p.match(/^\/api\/bookings\/([\w-]+)$/);
  if (method === 'DELETE' && del) {
    const b = db.bookings.find((x) => x.id === del[1]);
    if (!b) return send(res, 404, { error: 'Booking not found.' });
    if (b.userId !== user.id && user.role !== 'admin') return send(res, 403, { error: 'You can only cancel your own bookings.' });
    db.bookings = db.bookings.filter((x) => x !== b);
    save();
    return send(res, 200, { ok: true });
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
      const u = { id: newId(), email: cleanEmail, name: String(name).trim(), role: role === 'admin' ? 'admin' : 'staff', salt, hash };
      db.users.push(u);
      save();
      return send(res, 200, { user: publicUser(u) });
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
server.listen(PORT, () => {
  console.log(`DeskSaver is running at http://localhost:${PORT}`);
  console.log('Demo sign-in: admin@example.com or staff@example.com, password Demo123!');
});
