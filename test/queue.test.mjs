// test/queue.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../scripts/db.mjs';
import { enqueueApplication, findDuplicate } from '../scripts/queue.mjs';
import { listByStatus, bumpCompanyCount } from '../scripts/queue.mjs';

test('dedupes by canonical URL and by company+title, case-insensitive', () => {
  const db = openDb(':memory:');
  const first = enqueueApplication(db, { tsentaJobId: 'j1', url: 'https://jobs.lever.co/acme/1', canonicalUrl: 'https://jobs.lever.co/acme/1', company: 'Acme', title: 'AI Engineer', location: 'Chennai', ats: 'lever' });
  assert.equal(first.created, true);
  assert.equal(enqueueApplication(db, { tsentaJobId: 'j2', url: 'https://jobs.lever.co/acme/1?ref=x', canonicalUrl: 'https://jobs.lever.co/acme/1', company: 'Acme', title: 'AI Engineer', location: 'Chennai', ats: 'lever' }).created, false);
  assert.equal(findDuplicate(db, { canonicalUrl: 'https://elsewhere', company: 'ACME', title: 'ai engineer' }).id, first.app.id);
  assert.equal(findDuplicate(db, { canonicalUrl: 'https://elsewhere', company: 'Other', title: 'AI Engineer' }), undefined);
});

test('enqueue returns the existing row and inserts nothing on a duplicate', () => {
  const db = openDb(':memory:');
  const first = enqueueApplication(db, {
    tsentaJobId: 'j1', url: 'https://jobs.lever.co/acme/1', canonicalUrl: 'https://jobs.lever.co/acme/1',
    company: 'Acme', title: 'AI Engineer', location: 'Chennai', ats: 'lever',
  });
  const second = enqueueApplication(db, {
    tsentaJobId: 'j2', url: 'https://jobs.lever.co/acme/1?ref=x', canonicalUrl: 'https://jobs.lever.co/acme/1',
    company: 'Acme', title: 'AI Engineer', location: 'Chennai', ats: 'lever',
  });
  assert.equal(second.created, false);
  assert.equal(second.app.id, first.app.id);
  assert.equal(listByStatus(db, 'QUEUED').length, 1);
});

test('findDuplicate matches an exact canonical URL even when company/title differ', () => {
  const db = openDb(':memory:');
  const first = enqueueApplication(db, {
    tsentaJobId: 'j1', url: 'https://jobs.lever.co/acme/1', canonicalUrl: 'https://jobs.lever.co/acme/1',
    company: 'Acme', title: 'AI Engineer', location: 'Chennai', ats: 'lever',
  });
  assert.equal(findDuplicate(db, { canonicalUrl: 'https://jobs.lever.co/acme/1', company: 'Other', title: 'Something Else' }).id, first.app.id);
});

test('listByStatus filters by status', () => {
  const db = openDb(':memory:');
  enqueueApplication(db, { tsentaJobId: 'j1', url: 'https://a/1', canonicalUrl: 'https://a/1', company: 'Acme', title: 'One', ats: 'lever' });
  const second = enqueueApplication(db, { tsentaJobId: 'j2', url: 'https://a/2', canonicalUrl: 'https://a/2', company: 'Acme', title: 'Two', ats: 'lever' });
  db.prepare("UPDATE applications SET status = 'SENT' WHERE id = ?").run(second.app.id);
  assert.equal(listByStatus(db, 'QUEUED').length, 1);
  assert.equal(listByStatus(db, 'SENT').length, 1);
  assert.equal(listByStatus(db, 'SENT')[0].id, second.app.id);
  assert.equal(listByStatus(db, 'FAILED').length, 0);
});

test('bumpCompanyCount counts today, normalized company, excluding FAILED and SKIPPED', () => {
  const db = openDb(':memory:');
  enqueueApplication(db, { tsentaJobId: 'j1', url: 'https://a/1', canonicalUrl: 'https://a/1', company: 'Acme', title: 'One', ats: 'lever' });
  enqueueApplication(db, { tsentaJobId: 'j2', url: 'https://a/2', canonicalUrl: 'https://a/2', company: 'ACME', title: 'Two', ats: 'lever' });
  enqueueApplication(db, { tsentaJobId: 'j3', url: 'https://a/3', canonicalUrl: 'https://a/3', company: ' Acme ', title: 'Three', ats: 'lever' });
  const failed = enqueueApplication(db, { tsentaJobId: 'j4', url: 'https://a/4', canonicalUrl: 'https://a/4', company: 'Acme', title: 'Four', ats: 'lever' });
  const skipped = enqueueApplication(db, { tsentaJobId: 'j5', url: 'https://a/5', canonicalUrl: 'https://a/5', company: 'Acme', title: 'Five', ats: 'lever' });
  enqueueApplication(db, { tsentaJobId: 'j6', url: 'https://a/6', canonicalUrl: 'https://a/6', company: 'Other', title: 'Six', ats: 'lever' });
  const old = enqueueApplication(db, { tsentaJobId: 'j7', url: 'https://a/7', canonicalUrl: 'https://a/7', company: 'Acme', title: 'Seven', ats: 'lever' });
  db.prepare("UPDATE applications SET status = 'FAILED' WHERE id = ?").run(failed.app.id);
  db.prepare("UPDATE applications SET status = 'SKIPPED' WHERE id = ?").run(skipped.app.id);
  db.prepare("UPDATE applications SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(old.app.id);

  assert.equal(bumpCompanyCount(db, 'acme'), 3);
  assert.equal(bumpCompanyCount(db, 'ACME'), 3);
  assert.equal(bumpCompanyCount(db, 'Other'), 1);
  assert.equal(bumpCompanyCount(db, 'Unknown'), 0);
});
