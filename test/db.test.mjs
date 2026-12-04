// test/db.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {
  openDb,
  migrate,
  addApplication,
  getApplication,
  updateApplication,
  listApplications,
  saveAnswer,
  listAnswers,
  setSetting,
  getSetting,
} from '../scripts/db.mjs';

test('stores, reads and updates an application', () => {
  const db = openDb(':memory:');
  const app = addApplication(db, {
    tsentaJobId: 'j1', url: 'https://jobs.lever.co/acme/1', canonicalUrl: 'https://jobs.lever.co/acme/1',
    company: 'Acme', title: 'AI Engineer', location: 'Chennai', ats: 'lever',
  });
  assert.equal(app.status, 'QUEUED');
  assert.equal(getApplication(db, app.id).company, 'Acme');
  updateApplication(db, app.id, { status: 'SENT' });
  assert.equal(getApplication(db, app.id).status, 'SENT');
  assert.equal(listApplications(db).length, 1);
  setSetting(db, 'trust_after_first_live', 'false');
  assert.equal(getSetting(db, 'trust_after_first_live'), 'false');
});

test('migrates an older database with sent_at and submit_clicked', () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE applications (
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
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL
    );
  `);
  migrate(db);

  const columns = db.prepare('PRAGMA table_info(applications)').all().map((column) => column.name);
  assert.ok(columns.includes('sent_at'));
  assert.ok(columns.includes('submit_clicked'));

  const app = addApplication(db, { url: 'https://a/1', canonicalUrl: 'https://a/1', company: 'Acme', title: 'One', ats: 'lever' });
  assert.equal(app.submitClicked, false);
  assert.equal(app.sentAt, null);
  const updated = updateApplication(db, app.id, { submitClicked: true, sentAt: '2026-12-05T00:00:00.000Z' });
  assert.equal(updated.submitClicked, true);
  assert.equal(updated.sentAt, '2026-12-05T00:00:00.000Z');
  db.close();
});

test('lists saved answers', () => {
  const db = openDb(':memory:');
  saveAnswer(db, 'why us', 'Because.', 'user');
  const answers = listAnswers(db);
  assert.deepEqual(answers.map((entry) => [entry.questionNorm, entry.answer, entry.source]), [['why us', 'Because.', 'user']]);
});
