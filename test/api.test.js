// Start de echte server met een lege database in een tijdelijke map en test de API van buitenaf.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = 3900 + Math.floor(Math.random() * 100);
const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'test-wachtwoord';
const LOGIN_LIMIT = 10;
let server;
let dataDir;

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kapper-test-'));
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, ADMIN_PASSWORD: PASSWORD, SMTP_HOST: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server start niet binnen 10s')), 10_000);
    server.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('draait op')) { clearTimeout(timer); resolve(); }
    });
    server.on('exit', (code) => reject(new Error(`Server stopte met code ${code}`)));
  });
});

after(async () => {
  const exited = new Promise((resolve) => server.once('exit', resolve));
  server.kill();
  await exited;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function call(method, url, body, cookie) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null), headers: res.headers };
}

/** Eerstvolgende dag (vanaf morgen) waarop de salon open is. */
async function nextOpenDay() {
  const { data } = await call('GET', '/api/info');
  for (let i = 1; i <= data.days_ahead; i++) {
    const d = new Date(`${data.today}T12:00:00`);
    d.setDate(d.getDate() + i);
    const date = d.toLocaleDateString('sv-SE');
    if (!data.schedule[d.getDay()]?.closed && !data.closed_days.includes(date)) return date;
  }
  throw new Error('Geen open dag gevonden');
}

const booking = (date, start, extra = {}) =>
  ({ service_id: 1, date, start, name: 'Test Klant', email: 'klant@example.com', ...extra });

test('serves shop info with the seeded services and plans', async () => {
  const { status, data } = await call('GET', '/api/info');

  assert.equal(status, 200);
  assert.ok(data.services.length > 0);
  assert.ok(data.plans.length > 0);
});

test('books a free slot and then refuses the same slot', async () => {
  const date = await nextOpenDay();
  const { data: before } = await call('GET', `/api/availability?date=${date}&service_id=1`);
  const start = before.slots[0];

  const first = await call('POST', '/api/appointments', booking(date, start));
  const second = await call('POST', '/api/appointments', booking(date, start, { email: 'ander@example.com' }));
  const { data: afterBooking } = await call('GET', `/api/availability?date=${date}&service_id=1`);

  assert.equal(first.status, 201);
  assert.match(first.data.token, /^[0-9a-f]{40}$/);
  assert.equal(second.status, 409);
  assert.ok(!afterBooking.slots.includes(start));
});

test('rejects a booking with an invalid e-mail address', async () => {
  const date = await nextOpenDay();

  const { status, data } = await call('POST', '/api/appointments', booking(date, '15:00', { email: 'geen-mail' }));

  assert.equal(status, 400);
  assert.match(data.error, /e-mailadres/);
});

test('rejects a booking in the past', async () => {
  const { status } = await call('POST', '/api/appointments', booking('2000-01-04', '10:00'));

  assert.equal(status, 409);
});

test('lets a customer cancel via the token and frees the slot', async () => {
  const date = await nextOpenDay();
  const { data: avail } = await call('GET', `/api/availability?date=${date}&service_id=1`);
  const start = avail.slots.at(-1);
  const { data: booked } = await call('POST', '/api/appointments', booking(date, start));

  const cancel = await call('POST', `/api/appointments/${booked.token}/cancel`);
  const { data: afterCancel } = await call('GET', `/api/availability?date=${date}&service_id=1`);

  assert.equal(cancel.status, 200);
  assert.equal(cancel.data.status, 'cancelled');
  assert.ok(afterCancel.slots.includes(start));
});

test('returns 404 for an unknown appointment token', async () => {
  const { status } = await call('GET', '/api/appointments/bestaat-niet');

  assert.equal(status, 404);
});

test('blocks admin endpoints without login', async () => {
  const { status } = await call('GET', '/api/admin/appointments');

  assert.equal(status, 401);
});

test('logs in with the right password and can use admin endpoints', async () => {
  const login = await call('POST', '/api/admin/login', { password: PASSWORD });
  const cookie = login.headers.get('set-cookie').split(';')[0];

  const appts = await call('GET', '/api/admin/appointments', null, cookie);

  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /HttpOnly/);
  assert.equal(appts.status, 200);
  assert.ok(Array.isArray(appts.data));
});

test('rejects a wrong password', async () => {
  const { status } = await call('POST', '/api/admin/login', { password: 'fout' });

  assert.equal(status, 401);
});

// Moet als laatste: hierna is inloggen vanaf dit IP 15 minuten geblokkeerd.
test('rate-limits login attempts', async () => {
  const statuses = [];
  for (let i = 0; i < LOGIN_LIMIT + 1; i++) {
    statuses.push((await call('POST', '/api/admin/login', { password: 'fout' })).status);
  }

  assert.equal(statuses.at(-1), 429);
});
