import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(process.env.DATA_DIR || 'data');
fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, 'kapper.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    duration INTEGER NOT NULL,
    price REAL NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY,
    service_id INTEGER,
    service_name TEXT NOT NULL,
    duration INTEGER NOT NULL,
    price REAL NOT NULL DEFAULT 0,
    date TEXT NOT NULL,
    start TEXT NOT NULL,
    end TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'confirmed',
    token TEXT NOT NULL UNIQUE,
    reminder_sent INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_appt_date ON appointments(date);

  CREATE TABLE IF NOT EXISTS plans (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price REAL NOT NULL DEFAULT 0,
    cuts_per_month INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS subscribers (
    id INTEGER PRIMARY KEY,
    plan_id INTEGER REFERENCES plans(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'aangevraagd',
    start_date TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS closed_days (
    date TEXT PRIMARY KEY,
    reason TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS mail_log (
    id INTEGER PRIMARY KEY,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const DEFAULT_SETTINGS = {
  shop_name: 'Barbershop De Schaar',
  address: 'Hoofdstraat 1, 1234 AB Amsterdam',
  phone: '020-1234567',
  barber_email: '',
  reminder_hours: 24,
  slot_interval: 15,
  days_ahead: 30,
  min_notice_minutes: 60,
  // 0 = zondag ... 6 = zaterdag
  schedule: {
    0: { closed: true },
    1: { closed: true },
    2: { open: '09:00', close: '18:00', breakStart: '12:30', breakEnd: '13:00' },
    3: { open: '09:00', close: '18:00', breakStart: '12:30', breakEnd: '13:00' },
    4: { open: '09:00', close: '21:00', breakStart: '12:30', breakEnd: '13:00' },
    5: { open: '09:00', close: '18:00', breakStart: '12:30', breakEnd: '13:00' },
    6: { open: '08:30', close: '16:00', breakStart: '', breakEnd: '' },
  },
};

const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
  insertSetting.run(key, JSON.stringify(value));
}

if (db.prepare('SELECT COUNT(*) AS n FROM services').get().n === 0) {
  const ins = db.prepare('INSERT INTO services (name, description, duration, price, sort) VALUES (?, ?, ?, ?, ?)');
  ins.run('Knippen', 'Wassen, knippen en stylen', 30, 25, 1);
  ins.run('Knippen + baard', 'Volledige behandeling inclusief baard trimmen', 45, 35, 2);
  ins.run('Baard trimmen', 'Baard in model brengen met hot towel', 20, 15, 3);
  ins.run('Kinderen (t/m 12 jaar)', 'Knippen voor de jongste klanten', 20, 17.5, 4);
}

if (db.prepare('SELECT COUNT(*) AS n FROM plans').get().n === 0) {
  const ins = db.prepare('INSERT INTO plans (name, description, price, cuts_per_month) VALUES (?, ?, ?, ?)');
  ins.run('Basic', '1x per maand knippen', 22, 1);
  ins.run('Fresh', '2x per maand knippen + 10% korting op producten', 40, 2);
  ins.run('Premium', 'Onbeperkt knippen en baard trimmen', 65, 99);
}

export function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : DEFAULT_SETTINGS[key];
}

export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}

export function allSettings() {
  const out = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) out[key] = getSetting(key);
  return out;
}
