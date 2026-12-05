// test/hoststats.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, recordCaptchaSeen, recordCaptchaPassed, listHostStats } from '../scripts/db.mjs';

test('tracks captcha friction per host with a rolling average wait', () => {
  const db = openDb(':memory:');
  recordCaptchaSeen(db, 'jobs.lever.co');
  recordCaptchaSeen(db, 'identixweb.keka.com');

  recordCaptchaPassed(db, 'identixweb.keka.com', { waitSeconds: 20 });
  const second = recordCaptchaPassed(db, 'identixweb.keka.com', { waitSeconds: 40 });
  assert.equal(second.captchaSeen, 1);
  assert.equal(second.captchaPassed, 2);
  assert.equal(second.avgWaitSeconds, 30);

  const rows = listHostStats(db);
  assert.equal(rows[0].host, 'identixweb.keka.com');
  assert.equal(rows[1].host, 'jobs.lever.co');
  assert.equal(rows[1].captchaPassed, 0);
});
