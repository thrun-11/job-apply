// test/preflight.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, addApplication } from '../scripts/db.mjs';
import { preflight } from '../scripts/preflight.mjs';
import { emptyProfile } from '../scripts/profile.mjs';

const profile = () => { const p = emptyProfile(); Object.assign(p.personal, { firstName:'A', lastName:'D', email:'a@b.c', phone:'1', city:'C', country:'IN' }); Object.assign(p.logistics, { salaryExpectation:'1', noticePeriod:'1', earliestStart:'2026-01-01', willingToRelocate:true, yearsOfExperience:3 }); p.workAuth.authorizedCountries=['IN']; return p; };

const caps = (overrides = {}) => ({ daily: 10, perCompany: 2, ...overrides });

test('rejects unsupported ATS and duplicates', () => {
  const db = openDb(':memory:');
  const app = addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', title:'AI Engineer', location:'X', ats:'workday' });
  assert.equal(preflight({ app, db, profile: profile(), caps:{daily:10,perCompany:2}, now:new Date() }).code, 'UNSUPPORTED_ATS');
  const dup = addApplication(db, { tsentaJobId:'j2', url:'u', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', title:'AI Engineer', location:'X', ats:'lever' });
  assert.equal(preflight({ app: dup, db, profile: profile(), caps:{daily:10,perCompany:2}, now:new Date() }).code, 'ALREADY_APPLIED');
});

test('rejects an incomplete profile before anything else', () => {
  const db = openDb(':memory:');
  const app = addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', title:'AI Engineer', ats:'workday' });
  const result = preflight({ app, db, profile: emptyProfile(), caps: caps(), now: new Date() });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'MISSING_PROFILE');
});

test('passes a complete profile with a supported ATS and no conflicts', () => {
  const db = openDb(':memory:');
  const app = addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/acme/ok', company:'Acme', title:'Backend Engineer', ats:'lever' });
  assert.deepEqual(preflight({ app, db, profile: profile(), caps: caps(), now: new Date() }), { ok: true });
});

test('enforces the daily cap across active statuses', () => {
  const db = openDb(':memory:');
  addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/a/1', company:'A', title:'One', ats:'lever', status:'SENT' });
  addApplication(db, { tsentaJobId:'j2', url:'u', canonicalUrl:'https://jobs.lever.co/a/2', company:'B', title:'Two', ats:'lever', status:'COMPLETED' });
  const candidate = { tsentaJobId:'j3', url:'u', canonicalUrl:'https://jobs.lever.co/a/3', company:'C', title:'Three', ats:'lever' };
  const result = preflight({ app: candidate, db, profile: profile(), caps: caps({ daily: 2 }), now: new Date() });
  assert.equal(result.code, 'DAILY_CAP');
  assert.match(result.message, /2 of 2/);
});

test('the daily cap ignores FAILED and SKIPPED applications', () => {
  const db = openDb(':memory:');
  addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/a/1', company:'A', title:'One', ats:'lever', status:'QUEUED' });
  addApplication(db, { tsentaJobId:'j2', url:'u', canonicalUrl:'https://jobs.lever.co/a/2', company:'B', title:'Two', ats:'lever', status:'FAILED' });
  addApplication(db, { tsentaJobId:'j3', url:'u', canonicalUrl:'https://jobs.lever.co/a/3', company:'C', title:'Three', ats:'lever', status:'SKIPPED' });
  const candidate = { tsentaJobId:'j4', url:'u', canonicalUrl:'https://jobs.lever.co/a/4', company:'D', title:'Four', ats:'lever' };
  assert.deepEqual(preflight({ app: candidate, db, profile: profile(), caps: caps({ daily: 2 }), now: new Date() }), { ok: true });
});

test('the daily cap excludes the application being checked', () => {
  const db = openDb(':memory:');
  const app = addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/a/1', company:'A', title:'One', ats:'lever', status:'QUEUED' });
  assert.deepEqual(preflight({ app, db, profile: profile(), caps: caps({ daily: 1 }), now: new Date() }), { ok: true });
});

test('enforces the per-company cap', () => {
  const db = openDb(':memory:');
  addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', title:'One', ats:'lever', status:'SENT' });
  addApplication(db, { tsentaJobId:'j2', url:'u', canonicalUrl:'https://jobs.lever.co/acme/2', company:'ACME', title:'Two', ats:'lever', status:'QUEUED' });
  const candidate = { tsentaJobId:'j3', url:'u', canonicalUrl:'https://jobs.lever.co/acme/3', company:'Acme', title:'Three', ats:'lever' };
  const result = preflight({ app: candidate, db, profile: profile(), caps: caps({ perCompany: 2 }), now: new Date() });
  assert.equal(result.code, 'COMPANY_CAP');
  assert.match(result.message, /2 of 2/);
});

test('the per-company cap excludes the application being checked', () => {
  const db = openDb(':memory:');
  addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', title:'One', ats:'lever', status:'SENT' });
  const app = addApplication(db, { tsentaJobId:'j2', url:'u', canonicalUrl:'https://jobs.lever.co/acme/2', company:'Acme', title:'Two', ats:'lever', status:'QUEUED' });
  assert.deepEqual(preflight({ app, db, profile: profile(), caps: caps({ perCompany: 2 }), now: new Date() }), { ok: true });
});

test('the per-company cap ignores FAILED and SKIPPED applications', () => {
  const db = openDb(':memory:');
  addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', title:'One', ats:'lever', status:'FAILED' });
  addApplication(db, { tsentaJobId:'j2', url:'u', canonicalUrl:'https://jobs.lever.co/acme/2', company:'Acme', title:'Two', ats:'lever', status:'SKIPPED' });
  const candidate = { tsentaJobId:'j3', url:'u', canonicalUrl:'https://jobs.lever.co/acme/3', company:'Acme', title:'Three', ats:'lever' };
  assert.deepEqual(preflight({ app: candidate, db, profile: profile(), caps: caps({ perCompany: 2 }), now: new Date() }), { ok: true });
});
