// Wann Barber's: website + booking API. Bookings are saved in bookings.json.
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN = process.env.ADMIN_PASSWORD || '';
const FILE = path.join(process.env.DATA_DIR || __dirname, 'bookings.json');

// Shop rules live here. Nairobi is UTC+3 all year, and servers usually run in UTC.
const TZ_OFFSET = 3 * 3600e3;
const OPEN = 9 * 60, CLOSE = 18 * 60, STEP = 30;          // 9:00 to 18:00, 30-minute steps
const SERVICES = { cut: 30, beard: 30, combo: 60, shave: 30, kids: 30 };  // minutes each
const BARBERS = ['wann', 'brian', 'kevin'];

let bookings;
try { bookings = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { bookings = []; }
const save = () => { fs.writeFileSync(FILE + '.tmp', JSON.stringify(bookings, null, 2)); fs.renameSync(FILE + '.tmp', FILE); };

const fail = (res, code, error) => res.status(code).json({ error });
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fmt = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
const shopNow = () => new Date(Date.now() + TZ_OFFSET);
const shopToday = () => shopNow().toISOString().slice(0, 10);
const nowMin = () => shopNow().getUTCHours() * 60 + shopNow().getUTCMinutes();
const asDate = d => new Date(d + 'T00:00:00Z');
const validDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(asDate(d)) && asDate(d).toISOString().slice(0, 10) === d;
const isSunday = d => asDate(d).getUTCDay() === 0;
const daysAhead = d => Math.round((asDate(d) - asDate(shopToday())) / 864e5);

function check({ date, barber, service }) {
  if (!SERVICES[service]) return 'Pick a service.';
  if (!BARBERS.includes(barber)) return 'Pick a barber.';
  if (!validDate(date)) return 'Pick a valid date.';
  const n = daysAhead(date);
  if (n < 0) return 'That date has passed.';
  if (n > 60) return 'Bookings open up to 60 days ahead.';
  return null;
}

// Start times that fit the service, are in the future, and do not overlap another booking.
function freeTimes(date, barber, service) {
  const len = SERVICES[service], out = [];
  const taken = bookings.filter(b => b.date === date && b.barber === barber)
    .map(b => [toMin(b.time), toMin(b.time) + b.mins]);
  for (let s = OPEN; s + len <= CLOSE; s += STEP) {
    if (date === shopToday() && s <= nowMin()) continue;
    if (taken.some(([a, b]) => s < b && s + len > a)) continue;
    out.push(fmt(s));
  }
  return out;
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- customers ----------
app.get('/api/slots', (req, res) => {
  const e = check(req.query); if (e) return fail(res, 400, e);
  if (isSunday(req.query.date)) return res.json({ times: [], closed: true });
  res.json({ times: freeTimes(req.query.date, req.query.barber, req.query.service) });
});

app.post('/api/book', (req, res) => {
  const b = req.body || {};
  const f = { service: String(b.service), barber: String(b.barber), date: String(b.date), time: String(b.time) };
  const name = String(b.name || '').trim().slice(0, 60), phone = String(b.phone || '').trim().slice(0, 20);
  const e = check(f); if (e) return fail(res, 400, e);
  if (isSunday(f.date)) return fail(res, 400, 'We are closed on Sundays.');
  if (!name) return fail(res, 400, 'Enter your name.');
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return fail(res, 400, 'Enter a valid phone number.');
  const upcoming = bookings.filter(x => x.phone.replace(/\D/g, '') === digits && x.date >= shopToday()).length;
  if (upcoming >= 3) return fail(res, 400, 'This number already has 3 upcoming bookings. Please call the shop.');
  if (!freeTimes(f.date, f.barber, f.service).includes(f.time)) return fail(res, 409, 'Sorry, that time was just taken. Please pick another.');
  bookings.push({ id: crypto.randomBytes(6).toString('hex'), ...f, mins: SERVICES[f.service], name, phone, created: new Date().toISOString() });
  save();
  res.status(201).json({ ok: true });
});

// ---------- owner ----------
const fails = {};
function admin(req, res, next) {
  if (!ADMIN) return fail(res, 503, 'Admin is not set up. Add an ADMIN_PASSWORD setting on the server.');
  const rec = fails[req.ip] || { n: 0, until: 0 };
  if (rec.until > Date.now()) return fail(res, 429, 'Too many attempts. Try again in 15 minutes.');
  const hash = s => crypto.createHash('sha256').update(s).digest();
  const given = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!crypto.timingSafeEqual(hash(given), hash(ADMIN))) {
    rec.n++; if (rec.n >= 10) { rec.until = Date.now() + 15 * 60e3; rec.n = 0; }
    fails[req.ip] = rec;
    return fail(res, 401, 'Wrong password.');
  }
  delete fails[req.ip];
  next();
}
app.get('/api/admin/bookings', admin, (req, res) => {
  const t = shopToday();
  res.json(bookings.filter(b => b.date >= t).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)));
});
app.delete('/api/admin/bookings/:id', admin, (req, res) => {
  const n = bookings.length;
  bookings = bookings.filter(b => b.id !== req.params.id);
  if (bookings.length === n) return fail(res, 404, 'Booking not found.');
  save(); res.json({ ok: true });
});

app.listen(PORT, () => console.log(`Wann Barber’s running at http://localhost:${PORT}`));
