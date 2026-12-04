import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectAts, canonicalUrl, hostOf } from '../scripts/ats.mjs';

test('detects the Phase 1 ATSes', () => {
  assert.equal(detectAts('https://job-boards.greenhouse.io/acme/jobs/123'), 'greenhouse');
  assert.equal(detectAts('https://jobs.lever.co/acme/abc-123'), 'lever');
  assert.equal(detectAts('https://jobs.ashbyhq.com/acme/abc-123'), 'ashby');
  assert.equal(detectAts('https://acme.wd5.myworkdayjobs.com/x'), 'workday');
  assert.equal(detectAts('https://example.com/careers'), 'unknown');
});

test('flags embedded forms for resolution instead of guessing', () => {
  assert.deepEqual(canonicalUrl('https://acme.com/careers?gh_jid=123'), { ats: 'greenhouse', url: 'https://acme.com/careers?gh_jid=123', needsResolve: true });
  assert.deepEqual(canonicalUrl('https://jobs.lever.co/acme/abc'), { ats: 'lever', url: 'https://jobs.lever.co/acme/abc' });
  assert.equal(hostOf('https://jobs.ashbyhq.com/acme/abc'), 'jobs.ashbyhq.com');
});
