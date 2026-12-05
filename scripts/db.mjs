// scripts/db.mjs — SQLite open, migrate and repositories for jobapply.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const DEFAULT_HOME = process.env.JOBAPPLY_HOME || path.join(os.homedir(), '.jobapply');

/** Default database file: $JOBAPPLY_HOME/queue.db (or ~/.jobapply/queue.db). */
export function defaultDbPath() {
  return path.join(DEFAULT_HOME, 'queue.db');
}

/**
 * Open the queue database. `dbPath` is a full path; defaults to
 * `$JOBAPPLY_HOME/queue.db`. Pass ':memory:' for tests.
 */
export function openDb(dbPath = defaultDbPath()) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS applications (
  id             TEXT PRIMARY KEY,
  tsenta_job_id  TEXT,
  url            TEXT NOT NULL,
  canonical_url  TEXT,
  company        TEXT NOT NULL,
  title          TEXT NOT NULL,
  location       TEXT,
  ats            TEXT,
  resume_variant TEXT,
  status         TEXT NOT NULL DEFAULT 'QUEUED',
  attempts       INTEGER NOT NULL DEFAULT 0,
  confirmation   TEXT,
  parked_reason  TEXT,
  sent_at        TEXT,
  submit_clicked INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_applications_canonical_url
  ON applications (canonical_url);
CREATE INDEX IF NOT EXISTS idx_applications_company_title
  ON applications (company, title);
CREATE INDEX IF NOT EXISTS idx_applications_status
  ON applications (status);
CREATE INDEX IF NOT EXISTS idx_applications_created_at
  ON applications (created_at);

CREATE TABLE IF NOT EXISTS answers (
  question_norm TEXT PRIMARY KEY,
  answer        TEXT NOT NULL,
  source        TEXT,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  host       TEXT PRIMARY KEY,
  email      TEXT,
  note       TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS host_stats (
  host              TEXT PRIMARY KEY,
  captcha_seen      INTEGER NOT NULL DEFAULT 0,
  captcha_passed    INTEGER NOT NULL DEFAULT 0,
  last_seen_at      TEXT,
  avg_wait_seconds  REAL
);

CREATE TABLE IF NOT EXISTS runs (
  id              TEXT PRIMARY KEY,
  app_id          TEXT NOT NULL,
  step            TEXT NOT NULL,
  detail          TEXT,
  screenshot_path TEXT,
  at              TEXT NOT NULL,
  FOREIGN KEY (app_id) REFERENCES applications (id)
);

CREATE INDEX IF NOT EXISTS idx_runs_app_id ON runs (app_id);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

/** Add a column to an existing table when a migration has not run yet. */
function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((entry) => entry.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/** Create tables and indexes, and add later columns to older databases. */
export function migrate(db) {
  db.exec(SCHEMA);
  ensureColumn(db, 'applications', 'sent_at', 'TEXT');
  ensureColumn(db, 'applications', 'submit_clicked', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'accounts', 'status', "TEXT NOT NULL DEFAULT 'unknown'");
  ensureColumn(db, 'accounts', 'created_at', 'TEXT');
  ensureColumn(db, 'accounts', 'last_used_at', 'TEXT');
}

function now() {
  return new Date().toISOString();
}

const APPLICATION_FIELDS = {
  tsentaJobId: 'tsenta_job_id',
  url: 'url',
  canonicalUrl: 'canonical_url',
  company: 'company',
  title: 'title',
  location: 'location',
  ats: 'ats',
  resumeVariant: 'resume_variant',
  status: 'status',
  attempts: 'attempts',
  confirmation: 'confirmation',
  parkedReason: 'parked_reason',
  sentAt: 'sent_at',
  submitClicked: 'submit_clicked',
};

function toApplication(row) {
  if (!row) return undefined;
  return {
    id: row.id,
    tsentaJobId: row.tsenta_job_id,
    url: row.url,
    canonicalUrl: row.canonical_url,
    company: row.company,
    title: row.title,
    location: row.location,
    ats: row.ats,
    resumeVariant: row.resume_variant,
    status: row.status,
    attempts: row.attempts,
    confirmation: row.confirmation,
    parkedReason: row.parked_reason,
    sentAt: row.sent_at ?? null,
    submitClicked: Boolean(row.submit_clicked),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Insert a queued application and return the stored row. */
export function addApplication(db, input = {}) {
  const id = randomUUID();
  const at = now();
  db.prepare(
    `INSERT INTO applications
       (id, tsenta_job_id, url, canonical_url, company, title, location, ats,
        resume_variant, status, attempts, confirmation, parked_reason, sent_at,
        submit_clicked, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.tsentaJobId ?? null,
    input.url ?? null,
    input.canonicalUrl ?? null,
    input.company ?? null,
    input.title ?? null,
    input.location ?? null,
    input.ats ?? null,
    input.resumeVariant ?? null,
    input.status ?? 'QUEUED',
    input.attempts ?? 0,
    input.confirmation ?? null,
    input.parkedReason ?? null,
    input.sentAt ?? null,
    input.submitClicked ? 1 : 0,
    at,
    at,
  );
  return getApplication(db, id);
}

/** Fetch one application by id, or undefined. */
export function getApplication(db, id) {
  return toApplication(db.prepare('SELECT * FROM applications WHERE id = ?').get(id));
}

/** Apply a camelCase patch to an application and return the updated row. */
export function updateApplication(db, id, patch = {}) {
  const sets = [];
  const values = [];
  for (const [key, column] of Object.entries(APPLICATION_FIELDS)) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      sets.push(`${column} = ?`);
      const value = patch[key];
      values.push(column === 'submit_clicked' ? (value ? 1 : 0) : value ?? null);
    }
  }
  if (sets.length === 0) {
    const existing = getApplication(db, id);
    if (!existing) throw new Error(`application not found: ${id}`);
    return existing;
  }
  sets.push('updated_at = ?');
  values.push(now(), id);
  const result = db.prepare(`UPDATE applications SET ${sets.join(', ')} WHERE id = ?`).run(...values);
  if (result.changes === 0) throw new Error(`application not found: ${id}`);
  return getApplication(db, id);
}

/** List applications, oldest first, optionally filtered by status. */
export function listApplications(db, status) {
  const rows = status
    ? db.prepare('SELECT * FROM applications WHERE status = ? ORDER BY created_at ASC, rowid ASC').all(status)
    : db.prepare('SELECT * FROM applications ORDER BY created_at ASC, rowid ASC').all();
  return rows.map(toApplication);
}

/** Save or replace a normalized question's answer. */
export function saveAnswer(db, questionNorm, answer, source) {
  db.prepare(
    `INSERT INTO answers (question_norm, answer, source, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (question_norm) DO UPDATE SET
       answer = excluded.answer,
       source = excluded.source,
       updated_at = excluded.updated_at`,
  ).run(questionNorm, answer, source ?? null, now());
}

/** Read a saved answer: {answer, source} or undefined. */
export function getAnswer(db, questionNorm) {
  const row = db.prepare('SELECT answer, source FROM answers WHERE question_norm = ?').get(questionNorm);
  return row ? { answer: row.answer, source: row.source } : undefined;
}

/** List every saved answer, ordered by normalized question. */
export function listAnswers(db) {
  return db
    .prepare('SELECT question_norm, answer, source, updated_at FROM answers ORDER BY question_norm')
    .all()
    .map((row) => ({
      questionNorm: row.question_norm,
      answer: row.answer,
      source: row.source,
      updatedAt: row.updated_at,
    }));
}

/** Append a run-log entry for an application. */
export function logRun(db, { appId, step, detail, screenshotPath } = {}) {
  db.prepare(
    `INSERT INTO runs (id, app_id, step, detail, screenshot_path, at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    appId,
    step,
    typeof detail === 'string' || detail == null ? detail ?? null : JSON.stringify(detail),
    screenshotPath ?? null,
    now(),
  );
}

/** Fetch one employer account by host, or undefined. */
export function getAccount(db, host) {
  const row = db.prepare('SELECT * FROM accounts WHERE host = ?').get(host);
  if (!row) return undefined;
  return {
    host: row.host,
    email: row.email,
    status: row.status ?? 'unknown',
    note: row.note,
    createdAt: row.created_at ?? row.updated_at,
    lastUsedAt: row.last_used_at ?? null,
    updatedAt: row.updated_at,
  };
}

/** Insert or update an employer account record and return it. */
export function recordAccount(db, { host, email = null, status = 'created', note = null } = {}) {
  const at = now();
  db.prepare(
    `INSERT INTO accounts (host, email, status, note, created_at, last_used_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (host) DO UPDATE SET
       email = excluded.email,
       status = excluded.status,
       note = COALESCE(excluded.note, accounts.note),
       last_used_at = excluded.last_used_at,
       updated_at = excluded.updated_at`,
  ).run(host, email, status, note, at, at, at);
  return getAccount(db, host);
}

/** Mark an account as just used, without changing its creation time. */
export function touchAccount(db, host) {
  const at = now();
  db.prepare('UPDATE accounts SET last_used_at = ?, updated_at = ? WHERE host = ?').run(at, at, host);
  return getAccount(db, host);
}

/** List every employer account, newest first. */
export function listAccounts(db) {
  return db
    .prepare('SELECT * FROM accounts ORDER BY updated_at DESC, host ASC')
    .all()
    .map((row) => ({
      host: row.host,
      email: row.email,
      status: row.status ?? 'unknown',
      note: row.note,
      createdAt: row.created_at ?? row.updated_at,
      lastUsedAt: row.last_used_at ?? null,
      updatedAt: row.updated_at,
    }));
}

/** Delete an employer-account record; returns the number removed. */
export function deleteAccount(db, host) {
  return db.prepare('DELETE FROM accounts WHERE host = ?').run(host).changes;
}

/** Count accounts this skill created (not merely reused) on a UTC day. */
export function countAccountsCreatedToday(db, { now: at = new Date() } = {}) {
  const day = new Date(at).toISOString().slice(0, 10);
  return db
    .prepare("SELECT COUNT(*) AS count FROM accounts WHERE status = 'created' AND substr(created_at, 1, 10) = ?")
    .get(day).count;
}

/** Fetch captcha statistics for one host, or undefined. */
export function getHostStats(db, host) {
  const row = db.prepare('SELECT * FROM host_stats WHERE host = ?').get(host);
  if (!row) return undefined;
  return {
    host: row.host,
    captchaSeen: row.captcha_seen,
    captchaPassed: row.captcha_passed,
    lastSeenAt: row.last_seen_at,
    avgWaitSeconds: row.avg_wait_seconds,
  };
}

/** Record that a host showed a captcha. */
export function recordCaptchaSeen(db, host, { now: at = new Date() } = {}) {
  const ts = new Date(at).toISOString();
  db.prepare(
    `INSERT INTO host_stats (host, captcha_seen, captcha_passed, last_seen_at)
     VALUES (?, 1, 0, ?)
     ON CONFLICT (host) DO UPDATE SET
       captcha_seen = captcha_seen + 1,
       last_seen_at = excluded.last_seen_at`,
  ).run(host, ts);
  return getHostStats(db, host);
}

/** Record that a human solved a host's captcha, keeping a rolling average wait. */
export function recordCaptchaPassed(db, host, { waitSeconds = 0, now: at = new Date() } = {}) {
  const ts = new Date(at).toISOString();
  const existing = getHostStats(db, host);
  const passed = (existing?.captchaPassed ?? 0) + 1;
  const previousAvg = existing?.avgWaitSeconds ?? 0;
  const avg = ((previousAvg * (passed - 1)) + Number(waitSeconds || 0)) / passed;
  db.prepare(
    `INSERT INTO host_stats (host, captcha_seen, captcha_passed, last_seen_at, avg_wait_seconds)
     VALUES (?, 1, ?, ?, ?)
     ON CONFLICT (host) DO UPDATE SET
       captcha_seen = MAX(captcha_seen, 1),
       captcha_passed = excluded.captcha_passed,
       last_seen_at = excluded.last_seen_at,
       avg_wait_seconds = excluded.avg_wait_seconds`,
  ).run(host, passed, ts, avg);
  return getHostStats(db, host);
}

/** List captcha statistics, busiest first. */
export function listHostStats(db) {
  return db
    .prepare('SELECT * FROM host_stats ORDER BY captcha_seen DESC, host ASC')
    .all()
    .map((row) => ({
      host: row.host,
      captchaSeen: row.captcha_seen,
      captchaPassed: row.captcha_passed,
      lastSeenAt: row.last_seen_at,
      avgWaitSeconds: row.avg_wait_seconds,
    }));
}

/** Read a setting, returning `fallback` when unset. */
export function getSetting(db, key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

/** Set a setting (string values are stored as-is). */
export function setSetting(db, key, value) {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`,
  ).run(key, String(value), now());
}
