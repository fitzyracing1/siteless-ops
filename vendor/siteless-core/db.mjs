// Local-only storage: one SQLite file on the machine running the services.
// Uses Node's built-in node:sqlite (no native dependencies, no server).
// Pattern reused from fitzyracing1/universal-social (MIT, Joshua Almeida).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';

export function dataDir(env = process.env) {
  return env.SITELESS_DATA_DIR || join(homedir(), '.siteless');
}

export function defaultDbPath(env = process.env) {
  return env.SITELESS_DB_PATH || join(dataDir(env), 'siteless.db');
}

const CORE_SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, source TEXT NOT NULL,
  from_handle TEXT NOT NULL, text TEXT NOT NULL, url TEXT, external_id TEXT,
  received_at INTEGER NOT NULL, service TEXT, ref TEXT, status TEXT NOT NULL DEFAULT 'new',
  redactions INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS inbox_external ON inbox(source, external_id) WHERE external_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT, service TEXT NOT NULL, publisher TEXT NOT NULL DEFAULT 'x', kind TEXT NOT NULL,
  text TEXT NOT NULL, to_handle TEXT, in_reply_to TEXT, ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, created_by TEXT NOT NULL,
  decided_at INTEGER, decided_by TEXT, decision_note TEXT,
  posted_at INTEGER, external_id TEXT, url TEXT, error TEXT
);
CREATE TABLE IF NOT EXISTS action_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, details TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS action_log_no_update BEFORE UPDATE ON action_log
  BEGIN SELECT RAISE(ABORT, 'action_log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS action_log_no_delete BEFORE DELETE ON action_log
  BEGIN SELECT RAISE(ABORT, 'action_log is append-only'); END;
`;

export function openDb(path = defaultDbPath(), extraSchemas = []) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(CORE_SCHEMA);
  for (const s of extraSchemas) db.exec(s);
  return db;
}

export const GENESIS = '0'.repeat(64);
export function hashEntry(prev, at, actor, action, details) {
  return createHash('sha256').update(`${prev}|${at}|${actor}|${action}|${details}`).digest('hex');
}

/** Append one entry to the hash-chained, append-only action log. */
export function logAction(db, actor, action, details = {}, now = Date.now()) {
  const last = db.prepare('SELECT hash FROM action_log ORDER BY seq DESC LIMIT 1').get();
  const prev = last ? last.hash : GENESIS;
  const d = JSON.stringify(details);
  const hash = hashEntry(prev, now, actor, action, d);
  db.prepare('INSERT INTO action_log (at, actor, action, details, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?)')
    .run(now, actor, action, d, prev, hash);
  return hash;
}

/** Re-walk the chain; returns { ok, entries, head } or { ok: false, brokenAt }. */
export function verifyLog(db) {
  let prev = GENESIS;
  let n = 0;
  for (const r of db.prepare('SELECT * FROM action_log ORDER BY seq').all()) {
    const expect = hashEntry(prev, r.at, r.actor, r.action, r.details);
    if (r.prev_hash !== prev || r.hash !== expect) return { ok: false, entries: n, brokenAt: r.seq };
    prev = r.hash;
    n++;
  }
  return { ok: true, entries: n, head: prev };
}

export function getSetting(db, key, fallback = null) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return r ? r.value : fallback;
}
export function setSetting(db, key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

/** Plain objects (node:sqlite rows have a null prototype). */
export const plain = (r) => (r ? { ...r } : r);
export const plainAll = (rows) => rows.map(plain);
