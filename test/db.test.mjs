// test/db.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, addApplication, getApplication, updateApplication, listApplications, setSetting, getSetting } from '../scripts/db.mjs';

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
