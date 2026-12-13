import express from 'express';
import crypto from 'node:crypto';
import { db, getSetting, setSetting, allSettings } from './db.js';
import * as mail from './mailer.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
if (!process.env.ADMIN_PASSWORD) console.warn('LET OP: ADMIN_PASSWORD niet ingesteld, standaardwachtwoord "admin123" wordt gebruikt.');

app.use(express.json({ limit: '20kb' }));
app.use(express.static('public'));

// ---------- rate limiting (per IP, in geheugen) ----------
const MINUTE = 60 * 1000;
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [ip, entry] of hits) if (entry.reset < now) hits.delete(ip);
  }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now();
    const current = hits.get(req.ip);
    const base = !current || current.reset < now ? { count: 0, reset: now + windowMs } : current;
    const entry = { ...base, count: base.count + 1 };
    hits.set(req.ip, entry);
    if (entry.count > max) {
      res.setHeader('Retry-After', Math.ceil((entry.reset - now) / 1000));
      return res.status(429).json({ error: 'Te veel verzoeken. Probeer het later opnieuw.' });
    }
    next();
  };
}
const postOnly = (limiter) => (req, res, next) => (req.method === 'POST' ? limiter(req, res, next) : next());
app.use('/api/admin/login', rateLimit({ windowMs: 15 * MINUTE, max: 10 }));
app.use(['/api/appointments', '/api/subscriptions'], postOnly(rateLimit({ windowMs: 15 * MINUTE, max: 20 })));
app.use('/api', rateLimit({ windowMs: MINUTE, max: 300 }));

// ---------- hulpfuncties ----------
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const localDate = (d = new Date()) => d.toLocaleDateString('sv-SE');
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return localDate(d); };
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s) => typeof s === 'string' && /^\d{2}:\d{2}$/.test(s);
const isEmail = (s) => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const clean = (s, max = 200) => String(s ?? '').trim().slice(0, max);

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Vrije starttijden op een datum voor een behandeling van `duration` minuten. */
function availableSlots(date, duration, { ignoreId = null, publicView = true } = {}) {
  if (!isDate(date)) return [];
  const today = localDate();
  if (date < today) return [];
  if (publicView && date > addDays(today, getSetting('days_ahead'))) return [];
  if (db.prepare('SELECT 1 FROM closed_days WHERE date = ?').get(date)) return [];

  const day = getSetting('schedule')[new Date(`${date}T12:00:00`).getDay()];
  if (!day || day.closed || !day.open || !day.close) return [];

  const interval = Math.max(5, Number(getSetting('slot_interval')) || 15);
  const open = toMin(day.open);
  const close = toMin(day.close);
  const busy = db.prepare(`SELECT start, end FROM appointments WHERE date = ? AND status != 'cancelled' AND id IS NOT ?`)
    .all(date, ignoreId)
    .map((a) => [toMin(a.start), toMin(a.end)]);
  if (day.breakStart && day.breakEnd) busy.push([toMin(day.breakStart), toMin(day.breakEnd)]);

  let earliest = 0;
  if (date === today) {
    const now = new Date();
    earliest = now.getHours() * 60 + now.getMinutes() + (publicView ? Number(getSetting('min_notice_minutes')) || 0 : 0);
  }

  const slots = [];
  for (let s = open; s + duration <= close; s += interval) {
    if (s < earliest) continue;
    const e = s + duration;
    if (busy.some(([bs, be]) => s < be && e > bs)) continue;
    slots.push(fromMin(s));
  }
  return slots;
}

function hasConflict(date, start, end, ignoreId = null) {
  return db.prepare(`SELECT 1 FROM appointments WHERE date = ? AND status != 'cancelled' AND id IS NOT ? AND start < ? AND end > ?`)
    .get(date, ignoreId, end, start);
}

const getAppt = (id) => db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
const getService = (id) => db.prepare('SELECT * FROM services WHERE id = ?').get(id);
const getPlan = (id) => db.prepare('SELECT * FROM plans WHERE id = ?').get(id);

// ---------- publieke API ----------
app.get('/api/info', (req, res) => {
  const s = allSettings();
  res.json({
    shop_name: s.shop_name,
    address: s.address,
    phone: s.phone,
    schedule: s.schedule,
    days_ahead: s.days_ahead,
    today: localDate(),
    closed_days: db.prepare('SELECT date FROM closed_days WHERE date >= ?').all(localDate()).map((r) => r.date),
    services: db.prepare('SELECT id, name, description, duration, price FROM services WHERE active = 1 ORDER BY sort, id').all(),
    plans: db.prepare('SELECT id, name, description, price, cuts_per_month FROM plans WHERE active = 1 ORDER BY price').all(),
  });
});

app.get('/api/availability', (req, res) => {
  const service = getService(Number(req.query.service_id));
  if (!service || !service.active) return res.json({ slots: [] });
  res.json({ slots: availableSlots(req.query.date, service.duration) });
});

app.post('/api/appointments', wrap(async (req, res) => {
  const { service_id, date, start } = req.body;
  const name = clean(req.body.name, 100);
  const email = clean(req.body.email, 200).toLowerCase();
  const phone = clean(req.body.phone, 30);
  const note = clean(req.body.note, 500);
  const service = getService(Number(service_id));
  if (!service || !service.active) throw new HttpError(400, 'Kies een geldige behandeling.');
  if (!name) throw new HttpError(400, 'Vul je naam in.');
  if (!isEmail(email)) throw new HttpError(400, 'Vul een geldig e-mailadres in.');
  if (!availableSlots(date, service.duration).includes(start)) {
    throw new HttpError(409, 'Dit tijdstip is helaas niet meer beschikbaar. Kies een ander tijdstip.');
  }
  const end = fromMin(toMin(start) + service.duration);
  const token = crypto.randomBytes(20).toString('hex');
  const { lastInsertRowid } = db.prepare(`INSERT INTO appointments
      (service_id, service_name, duration, price, date, start, end, name, email, phone, note, token)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(service.id, service.name, service.duration, service.price, date, start, end, name, email, phone, note, token);
  const appt = getAppt(lastInsertRowid);
  mail.mailConfirmation(appt);
  mail.mailBarberNew(appt);
  res.status(201).json({ token, appointment: publicAppt(appt) });
}));

const publicAppt = (a) => ({
  service_name: a.service_name, date: a.date, start: a.start, end: a.end,
  price: a.price, name: a.name, status: a.status,
});

app.get('/api/appointments/:token', (req, res) => {
  const a = db.prepare('SELECT * FROM appointments WHERE token = ?').get(req.params.token);
  if (!a) return res.status(404).json({ error: 'Afspraak niet gevonden.' });
  res.json(publicAppt(a));
});

app.post('/api/appointments/:token/cancel', (req, res) => {
  const a = db.prepare('SELECT * FROM appointments WHERE token = ?').get(req.params.token);
  if (!a) return res.status(404).json({ error: 'Afspraak niet gevonden.' });
  if (a.status === 'cancelled') return res.json(publicAppt(a));
  if (`${a.date} ${a.start}` < `${localDate()} ${fromMin(new Date().getHours() * 60 + new Date().getMinutes())}`) {
    return res.status(400).json({ error: 'Deze afspraak ligt in het verleden.' });
  }
  db.prepare(`UPDATE appointments SET status = 'cancelled' WHERE id = ?`).run(a.id);
  const updated = getAppt(a.id);
  mail.mailCancelled(updated, true);
  mail.mailBarberCancelled(updated);
  res.json(publicAppt(updated));
});

app.post('/api/subscriptions', (req, res) => {
  const plan = getPlan(Number(req.body.plan_id));
  const name = clean(req.body.name, 100);
  const email = clean(req.body.email, 200).toLowerCase();
  const phone = clean(req.body.phone, 30);
  if (!plan || !plan.active) return res.status(400).json({ error: 'Kies een geldig abonnement.' });
  if (!name) return res.status(400).json({ error: 'Vul je naam in.' });
  if (!isEmail(email)) return res.status(400).json({ error: 'Vul een geldig e-mailadres in.' });
  const { lastInsertRowid } = db.prepare('INSERT INTO subscribers (plan_id, name, email, phone) VALUES (?, ?, ?, ?)')
    .run(plan.id, name, email, phone);
  mail.mailSubscriptionRequest(db.prepare('SELECT * FROM subscribers WHERE id = ?').get(lastInsertRowid), plan);
  res.status(201).json({ ok: true });
});

// ---------- beheer: inloggen ----------
const sessions = new Map(); // token -> verloopt (ms)
const SESSION_MS = 1000 * 60 * 60 * 12;
const cookieToken = (req) => (req.headers.cookie || '').split(';').map((c) => c.trim().split('='))
  .find(([k]) => k === 'admin')?.[1];

function requireAdmin(req, res, next) {
  const t = cookieToken(req);
  const exp = t && sessions.get(t);
  if (!exp || exp < Date.now()) return res.status(401).json({ error: 'Niet ingelogd.' });
  next();
}

app.post('/api/admin/login', (req, res) => {
  const hash = (s) => crypto.createHash('sha256').update(String(s ?? '')).digest();
  if (!crypto.timingSafeEqual(hash(req.body.password), hash(ADMIN_PASSWORD))) {
    return res.status(401).json({ error: 'Onjuist wachtwoord.' });
  }
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_MS);
  res.setHeader('Set-Cookie', `admin=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${SESSION_MS / 1000}`);
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  sessions.delete(cookieToken(req));
  res.setHeader('Set-Cookie', 'admin=; HttpOnly; Path=/; Max-Age=0');
  res.json({ ok: true });
});

const admin = express.Router();
admin.use(requireAdmin);
app.use('/api/admin', admin);

admin.get('/me', (req, res) => res.json({ ok: true, mail_configured: mail.mailConfigured }));

// ---------- beheer: afspraken ----------
admin.get('/appointments', (req, res) => {
  const from = isDate(req.query.from) ? req.query.from : localDate();
  const to = isDate(req.query.to) ? req.query.to : addDays(from, 7);
  const rows = db.prepare(`
    SELECT a.*, EXISTS(SELECT 1 FROM subscribers s WHERE s.email = a.email AND s.status = 'actief') AS is_subscriber
    FROM appointments a WHERE date BETWEEN ? AND ? ORDER BY date, start`).all(from, to);
  res.json(rows);
});

admin.get('/availability', (req, res) => {
  const service = getService(Number(req.query.service_id));
  if (!service) return res.json({ slots: [] });
  res.json({ slots: availableSlots(req.query.date, service.duration, { publicView: false, ignoreId: Number(req.query.ignore_id) || null }) });
});

function apptInput(body, existing = {}) {
  const service = getService(Number(body.service_id ?? existing.service_id));
  const date = body.date ?? existing.date;
  const start = body.start ?? existing.start;
  if (!service) throw new HttpError(400, 'Kies een geldige behandeling.');
  if (!isDate(date) || !isTime(start)) throw new HttpError(400, 'Ongeldige datum of tijd.');
  const duration = Number(body.duration) > 0 ? Number(body.duration) : service.duration;
  const out = {
    service_id: service.id,
    service_name: service.name,
    duration,
    price: body.price !== undefined && body.price !== '' ? Number(body.price) : (existing.service_id === service.id ? existing.price : service.price),
    date, start,
    end: fromMin(toMin(start) + duration),
    name: clean(body.name ?? existing.name, 100),
    email: clean(body.email ?? existing.email, 200).toLowerCase(),
    phone: clean(body.phone ?? existing.phone, 30),
    note: clean(body.note ?? existing.note, 500),
    status: ['confirmed', 'cancelled', 'completed', 'no_show'].includes(body.status) ? body.status : (existing.status || 'confirmed'),
  };
  if (!out.name) throw new HttpError(400, 'Naam is verplicht.');
  if (!isEmail(out.email)) throw new HttpError(400, 'Geldig e-mailadres is verplicht.');
  return out;
}

admin.post('/appointments', (req, res) => {
  const a = apptInput(req.body);
  if (!req.body.force && hasConflict(a.date, a.start, a.end)) {
    throw new HttpError(409, 'Er staat al een afspraak op dit tijdstip.');
  }
  const token = crypto.randomBytes(20).toString('hex');
  const { lastInsertRowid } = db.prepare(`INSERT INTO appointments
      (service_id, service_name, duration, price, date, start, end, name, email, phone, note, status, token)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(a.service_id, a.service_name, a.duration, a.price, a.date, a.start, a.end, a.name, a.email, a.phone, a.note, a.status, token);
  const appt = getAppt(lastInsertRowid);
  if (req.body.notify) mail.mailConfirmation(appt);
  res.status(201).json(appt);
});

admin.put('/appointments/:id', (req, res) => {
  const existing = getAppt(Number(req.params.id));
  if (!existing) throw new HttpError(404, 'Afspraak niet gevonden.');
  const a = apptInput(req.body, existing);
  if (a.status !== 'cancelled' && !req.body.force && hasConflict(a.date, a.start, a.end, existing.id)) {
    throw new HttpError(409, 'Er staat al een afspraak op dit tijdstip.');
  }
  const timeChanged = a.date !== existing.date || a.start !== existing.start;
  db.prepare(`UPDATE appointments SET service_id=?, service_name=?, duration=?, price=?, date=?, start=?, end=?,
      name=?, email=?, phone=?, note=?, status=?, reminder_sent = CASE WHEN ? THEN 0 ELSE reminder_sent END WHERE id = ?`)
    .run(a.service_id, a.service_name, a.duration, a.price, a.date, a.start, a.end, a.name, a.email, a.phone, a.note, a.status,
      timeChanged ? 1 : 0, existing.id);
  const updated = getAppt(existing.id);
  if (req.body.notify) {
    if (updated.status === 'cancelled' && existing.status !== 'cancelled') mail.mailCancelled(updated);
    else if (updated.status === 'confirmed') mail.mailChanged(updated);
  }
  res.json(updated);
});

admin.delete('/appointments/:id', (req, res) => {
  const a = getAppt(Number(req.params.id));
  if (!a) throw new HttpError(404, 'Afspraak niet gevonden.');
  db.prepare('DELETE FROM appointments WHERE id = ?').run(a.id);
  if (req.query.notify === '1' && a.status === 'confirmed') mail.mailCancelled(a);
  res.json({ ok: true });
});

// ---------- beheer: behandelingen ----------
admin.get('/services', (req, res) => res.json(db.prepare('SELECT * FROM services ORDER BY sort, id').all()));

function serviceInput(b) {
  const s = {
    name: clean(b.name, 100), description: clean(b.description, 300),
    duration: Math.round(Number(b.duration)), price: Number(b.price) || 0,
    active: b.active === false || b.active === 0 ? 0 : 1, sort: Number(b.sort) || 0,
  };
  if (!s.name) throw new HttpError(400, 'Naam is verplicht.');
  if (!(s.duration >= 5 && s.duration <= 480)) throw new HttpError(400, 'Duur moet tussen 5 en 480 minuten liggen.');
  return s;
}

admin.post('/services', (req, res) => {
  const s = serviceInput(req.body);
  const { lastInsertRowid } = db.prepare('INSERT INTO services (name, description, duration, price, active, sort) VALUES (?, ?, ?, ?, ?, ?)')
    .run(s.name, s.description, s.duration, s.price, s.active, s.sort);
  res.status(201).json(getService(lastInsertRowid));
});

admin.put('/services/:id', (req, res) => {
  const s = serviceInput(req.body);
  db.prepare('UPDATE services SET name=?, description=?, duration=?, price=?, active=?, sort=? WHERE id=?')
    .run(s.name, s.description, s.duration, s.price, s.active, s.sort, Number(req.params.id));
  res.json(getService(Number(req.params.id)));
});

admin.delete('/services/:id', (req, res) => {
  db.prepare('DELETE FROM services WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- beheer: openingstijden & tijdvakken ----------
admin.get('/schedule', (req, res) => {
  res.json({
    schedule: getSetting('schedule'),
    slot_interval: getSetting('slot_interval'),
    days_ahead: getSetting('days_ahead'),
    min_notice_minutes: getSetting('min_notice_minutes'),
    closed_days: db.prepare('SELECT * FROM closed_days WHERE date >= ? ORDER BY date').all(localDate()),
  });
});

admin.put('/schedule', (req, res) => {
  const { schedule, slot_interval, days_ahead, min_notice_minutes } = req.body;
  if (schedule) {
    const out = {};
    for (let d = 0; d < 7; d++) {
      const day = schedule[d] || {};
      if (day.closed) { out[d] = { closed: true }; continue; }
      if (!isTime(day.open) || !isTime(day.close) || toMin(day.open) >= toMin(day.close)) {
        throw new HttpError(400, 'Controleer de openingstijden: sluitingstijd moet na openingstijd liggen.');
      }
      const hasBreak = isTime(day.breakStart) && isTime(day.breakEnd);
      if (hasBreak && toMin(day.breakStart) >= toMin(day.breakEnd)) throw new HttpError(400, 'Pauze-einde moet na pauze-begin liggen.');
      out[d] = { open: day.open, close: day.close, breakStart: hasBreak ? day.breakStart : '', breakEnd: hasBreak ? day.breakEnd : '' };
    }
    setSetting('schedule', out);
  }
  if (slot_interval !== undefined) setSetting('slot_interval', Math.min(120, Math.max(5, Number(slot_interval) || 15)));
  if (days_ahead !== undefined) setSetting('days_ahead', Math.min(365, Math.max(1, Number(days_ahead) || 30)));
  if (min_notice_minutes !== undefined) setSetting('min_notice_minutes', Math.max(0, Number(min_notice_minutes) || 0));
  res.json({ ok: true });
});

admin.post('/closed-days', (req, res) => {
  const { date } = req.body;
  if (!isDate(date)) throw new HttpError(400, 'Ongeldige datum.');
  db.prepare('INSERT OR REPLACE INTO closed_days (date, reason) VALUES (?, ?)').run(date, clean(req.body.reason, 100));
  res.status(201).json({ ok: true });
});

admin.delete('/closed-days/:date', (req, res) => {
  db.prepare('DELETE FROM closed_days WHERE date = ?').run(req.params.date);
  res.json({ ok: true });
});

// ---------- beheer: abonnementen ----------
admin.get('/plans', (req, res) => res.json(db.prepare('SELECT * FROM plans ORDER BY price').all()));

function planInput(b) {
  const p = {
    name: clean(b.name, 100), description: clean(b.description, 300), price: Number(b.price) || 0,
    cuts_per_month: Math.max(1, Math.round(Number(b.cuts_per_month) || 1)), active: b.active === false || b.active === 0 ? 0 : 1,
  };
  if (!p.name) throw new HttpError(400, 'Naam is verplicht.');
  return p;
}

admin.post('/plans', (req, res) => {
  const p = planInput(req.body);
  const { lastInsertRowid } = db.prepare('INSERT INTO plans (name, description, price, cuts_per_month, active) VALUES (?, ?, ?, ?, ?)')
    .run(p.name, p.description, p.price, p.cuts_per_month, p.active);
  res.status(201).json(getPlan(lastInsertRowid));
});

admin.put('/plans/:id', (req, res) => {
  const p = planInput(req.body);
  db.prepare('UPDATE plans SET name=?, description=?, price=?, cuts_per_month=?, active=? WHERE id=?')
    .run(p.name, p.description, p.price, p.cuts_per_month, p.active, Number(req.params.id));
  res.json(getPlan(Number(req.params.id)));
});

admin.delete('/plans/:id', (req, res) => {
  db.prepare('DELETE FROM plans WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

admin.get('/subscribers', (req, res) => {
  const monthStart = localDate().slice(0, 8) + '01';
  res.json(db.prepare(`
    SELECT s.*, p.name AS plan_name, p.price AS plan_price, p.cuts_per_month,
      (SELECT COUNT(*) FROM appointments a WHERE a.email = s.email AND a.status IN ('confirmed','completed') AND a.date >= ?) AS visits_this_month
    FROM subscribers s LEFT JOIN plans p ON p.id = s.plan_id
    ORDER BY CASE s.status WHEN 'aangevraagd' THEN 0 WHEN 'actief' THEN 1 WHEN 'gepauzeerd' THEN 2 ELSE 3 END, s.created_at DESC`).all(monthStart));
});

admin.put('/subscribers/:id', (req, res) => {
  const sub = db.prepare('SELECT * FROM subscribers WHERE id = ?').get(Number(req.params.id));
  if (!sub) throw new HttpError(404, 'Abonnee niet gevonden.');
  const status = ['aangevraagd', 'actief', 'gepauzeerd', 'gestopt'].includes(req.body.status) ? req.body.status : sub.status;
  const plan_id = req.body.plan_id ? Number(req.body.plan_id) : sub.plan_id;
  const start_date = status === 'actief' && !sub.start_date ? localDate() : sub.start_date;
  db.prepare('UPDATE subscribers SET status=?, plan_id=?, start_date=?, name=?, email=?, phone=? WHERE id=?')
    .run(status, plan_id, start_date, clean(req.body.name ?? sub.name, 100), clean(req.body.email ?? sub.email, 200).toLowerCase(),
      clean(req.body.phone ?? sub.phone, 30), sub.id);
  const updated = db.prepare('SELECT * FROM subscribers WHERE id = ?').get(sub.id);
  if (req.body.notify && status !== sub.status) mail.mailSubscriptionStatus(updated, getPlan(updated.plan_id));
  res.json(updated);
});

admin.delete('/subscribers/:id', (req, res) => {
  db.prepare('DELETE FROM subscribers WHERE id = ?').run(Number(req.params.id));
  res.json({ ok: true });
});

// ---------- beheer: instellingen & mail ----------
admin.get('/settings', (req, res) => {
  const s = allSettings();
  res.json({ shop_name: s.shop_name, address: s.address, phone: s.phone, barber_email: s.barber_email, reminder_hours: s.reminder_hours });
});

admin.put('/settings', (req, res) => {
  const b = req.body;
  if (b.shop_name !== undefined) setSetting('shop_name', clean(b.shop_name, 100) || 'Kapsalon');
  if (b.address !== undefined) setSetting('address', clean(b.address, 200));
  if (b.phone !== undefined) setSetting('phone', clean(b.phone, 30));
  if (b.barber_email !== undefined) {
    const e = clean(b.barber_email, 200);
    if (e && !isEmail(e)) throw new HttpError(400, 'Ongeldig e-mailadres.');
    setSetting('barber_email', e);
  }
  if (b.reminder_hours !== undefined) setSetting('reminder_hours', Math.max(0, Number(b.reminder_hours) || 0));
  res.json({ ok: true });
});

admin.get('/mail-log', (req, res) => res.json(db.prepare('SELECT * FROM mail_log ORDER BY id DESC LIMIT 100').all()));

admin.post('/test-mail', wrap(async (req, res) => {
  const to = clean(req.body.to, 200) || getSetting('barber_email');
  if (!isEmail(to)) throw new HttpError(400, 'Vul eerst een geldig e-mailadres in.');
  await mail.mailTest(to);
  res.json({ ok: true, configured: mail.mailConfigured });
}));

// ---------- foutafhandeling ----------
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Er ging iets mis op de server.' });
});

// ---------- herinneringen ----------
function sendReminders() {
  const hours = Number(getSetting('reminder_hours'));
  if (!hours) return;
  const now = new Date();
  const nowKey = `${localDate(now)} ${fromMin(now.getHours() * 60 + now.getMinutes())}`;
  const limit = new Date(now.getTime() + hours * 3600 * 1000);
  const limitKey = `${localDate(limit)} ${fromMin(limit.getHours() * 60 + limit.getMinutes())}`;
  const due = db.prepare(`SELECT * FROM appointments WHERE status = 'confirmed' AND reminder_sent = 0
      AND (date || ' ' || start) > ? AND (date || ' ' || start) <= ?`).all(nowKey, limitKey);
  for (const a of due) {
    db.prepare('UPDATE appointments SET reminder_sent = 1 WHERE id = ?').run(a.id);
    mail.mailReminder(a);
  }
  if (due.length) console.log(`${due.length} herinnering(en) verstuurd.`);
}
setInterval(sendReminders, 5 * 60 * 1000);
sendReminders();

app.listen(PORT, () => {
  console.log(`Kapper-site draait op http://localhost:${PORT}`);
  console.log(`Beheer: http://localhost:${PORT}/admin.html`);
  if (!mail.mailConfigured) console.log('SMTP niet ingesteld: mails worden alleen gelogd (zie Beheer → Mail).');
});
