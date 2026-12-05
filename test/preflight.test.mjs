// test/preflight.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, addApplication, updateApplication } from '../scripts/db.mjs';
import { preflight } from '../scripts/preflight.mjs';
import { emptyProfile } from '../scripts/profile.mjs';

const profile = () => {
  const p = emptyProfile();
  Object.assign(p.personal, { firstName: 'A', lastName: 'D', email: 'a@b.c', phone: '1', city: 'C', country: 'IN' });
  Object.assign(p.logistics, { salaryExpectation: '1', noticePeriod: '1', earliestStart: '2026-01-01', willingToRelocate: true, yearsOfExperience: 3 });
  p.workAuth.authorizedCountries = ['IN'];
  p.workAuth.needsSponsorship = false;
  return p;
};

const caps = (overrides = {}) => ({ daily: 10, perCompany: 2, ...overrides });
const today = () => new Date().toISOString();

function queued(db, overrides = {}) {
  return addApplication(db, {
    tsentaJobId: overrides.tsentaJobId ?? `j-${Math.random()}`,
    url: overrides.url ?? `https://jobs.lever.co/acme/${Math.random()}`,
    canonicalUrl: overrides.canonicalUrl ?? `https://jobs.lever.co/acme/${Math.random()}`,
    company: overrides.company ?? 'Acme',
    title: overrides.title ?? 'Engineer',
    ats: 'lever',
    ...overrides,
  });
}

test('accepts any ATS and still rejects duplicates', () => {
  const db = openDb(':memory:');
  const app = addApplication(db, { tsentaJobId:'j1', url:'u', canonicalUrl:'https://acme.wd1.myworkdayjobs.com/1', company:'Acme', title:'AI Engineer', location:'X', ats:'workday' });
  assert.deepEqual(preflight({ app, db, profile: profile(), caps: caps(), now: new Date() }), { ok: true });
  const dup = addApplication(db, { tsentaJobId:'j2', url:'u', canonicalUrl:'https://acme.wd1.myworkdayjobs.com/1', company:'Acme', title:'AI Engineer', location:'X', ats:'lever' });
  assert.equal(preflight({ app: dup, db, profile: profile(), caps: caps(), now: new Date() }).code, 'ALREADY_APPLIED');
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

test('blocks an application whose submit marker is set and status is QUEUED or SENDING', () => {
  const db = openDb(':memory:');
  const app = queued(db, { tsentaJobId: 'marked', canonicalUrl: 'https://jobs.lever.co/acme/marked' });
  updateApplication(db, app.id, { submitClicked: true });
  const blocked = preflight({ app: { ...app, submitClicked: true }, db, profile: profile(), caps: caps(), now: new Date() });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'SUBMIT_UNCONFIRMED');

  updateApplication(db, app.id, { status: 'SENDING' });
  assert.equal(
    preflight({ app: { ...app, submitClicked: true, status: 'SENDING' }, db, profile: profile(), caps: caps(), now: new Date() }).code,
    'SUBMIT_UNCONFIRMED',
  );

  updateApplication(db, app.id, { status: 'SENT_UNCONFIRMED' });
  assert.deepEqual(
    preflight({ app: { ...app, submitClicked: true, status: 'SENT_UNCONFIRMED' }, db, profile: profile(), caps: caps(), now: new Date() }),
    { ok: true },
  );
});

test('the daily cap counts sends and in-flight rows today, not queued rows', () => {
  const db = openDb(':memory:');
  queued(db, { tsentaJobId: 'queued-today', canonicalUrl: 'https://jobs.lever.co/a/queued' });
  queued(db, {
    tsentaJobId: 'sent-today',
    canonicalUrl: 'https://jobs.lever.co/a/sent',
    status: 'SENT',
    sentAt: today(),
  });
  queued(db, {
    tsentaJobId: 'sent-yesterday',
    canonicalUrl: 'https://jobs.lever.co/a/old',
    status: 'SENT',
    sentAt: '2020-01-01T00:00:00.000Z',
  });
  queued(db, {
    tsentaJobId: 'sending-today',
    canonicalUrl: 'https://jobs.lever.co/a/sending',
    status: 'SENDING',
  });

  // One send today + one in-flight today = 2. The queued and old rows do not count.
  const candidate = { tsentaJobId:'c', url:'u', canonicalUrl:'https://jobs.lever.co/a/c', company:'C', title:'Three', ats:'lever' };
  const result = preflight({ app: candidate, db, profile: profile(), caps: caps({ daily: 2 }), now: new Date() });
  assert.equal(result.code, 'DAILY_CAP');
  assert.match(result.message, /2 of 2/);
});

test('the daily cap ignores FAILED and SKIPPED applications', () => {
  const db = openDb(':memory:');
  queued(db, { tsentaJobId:'j1', canonicalUrl:'https://jobs.lever.co/a/1', status:'FAILED' });
  queued(db, { tsentaJobId:'j2', canonicalUrl:'https://jobs.lever.co/a/2', status:'SKIPPED' });
  queued(db, { tsentaJobId:'j3', canonicalUrl:'https://jobs.lever.co/a/3', status:'QUEUED' });
  const candidate = { tsentaJobId:'j4', url:'u', canonicalUrl:'https://jobs.lever.co/a/4', company:'D', title:'Four', ats:'lever' };
  assert.deepEqual(preflight({ app: candidate, db, profile: profile(), caps: caps({ daily: 2 }), now: new Date() }), { ok: true });
});

test('the daily cap excludes the application being checked', () => {
  const db = openDb(':memory:');
  const app = queued(db, { tsentaJobId:'j1', canonicalUrl:'https://jobs.lever.co/a/1' });
  updateApplication(db, app.id, { status: 'SENDING' });
  assert.deepEqual(preflight({ app: { ...app, status: 'SENDING' }, db, profile: profile(), caps: caps({ daily: 1 }), now: new Date() }), { ok: true });
});

test('a queued row from yesterday counts on the day it sends', () => {
  const db = openDb(':memory:');
  const app = queued(db, { tsentaJobId:'old', canonicalUrl:'https://jobs.lever.co/a/old' });
  db.prepare("UPDATE applications SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(app.id);
  updateApplication(db, app.id, { status: 'SENT', sentAt: today() });

  const candidate = { tsentaJobId:'new', url:'u', canonicalUrl:'https://jobs.lever.co/a/new', company:'C', title:'Three', ats:'lever' };
  const result = preflight({ app: candidate, db, profile: profile(), caps: caps({ daily: 1 }), now: new Date() });
  assert.equal(result.code, 'DAILY_CAP');
});

test('a backlog of queued rows cannot pass the daily cap once ten are in flight', () => {
  const db = openDb(':memory:');
  const rows = [];
  for (let index = 0; index < 11; index += 1) {
    rows.push(queued(db, {
      tsentaJobId: `backlog-${index}`,
      canonicalUrl: `https://jobs.lever.co/backlog/${index}`,
      company: `Company ${index}`,
      title: `Role ${index}`,
    }));
  }

  for (const row of rows.slice(0, 10)) {
    assert.deepEqual(
      preflight({ app: row, db, profile: profile(), caps: caps({ daily: 10, perCompany: 2 }), now: new Date() }),
      { ok: true },
    );
    updateApplication(db, row.id, { status: 'SENDING' });
  }

  const eleventh = preflight({ app: rows[10], db, profile: profile(), caps: caps({ daily: 10, perCompany: 2 }), now: new Date() });
  assert.equal(eleventh.code, 'DAILY_CAP');
  assert.match(eleventh.message, /10 of 10/);
});

test('enforces the per-company cap', () => {
  const db = openDb(':memory:');
  queued(db, { tsentaJobId:'j1', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', status:'SENT', sentAt: today() });
  queued(db, { tsentaJobId:'j2', canonicalUrl:'https://jobs.lever.co/acme/2', company:'ACME', status:'SENT', sentAt: today() });
  const candidate = { tsentaJobId:'j3', url:'u', canonicalUrl:'https://jobs.lever.co/acme/3', company:'Acme', title:'Three', ats:'lever' };
  const result = preflight({ app: candidate, db, profile: profile(), caps: caps({ perCompany: 2 }), now: new Date() });
  assert.equal(result.code, 'COMPANY_CAP');
  assert.match(result.message, /2 of 2/);
});

test('the per-company cap excludes the application being checked', () => {
  const db = openDb(':memory:');
  queued(db, { tsentaJobId:'j1', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', status:'SENT', sentAt: today() });
  const app = queued(db, { tsentaJobId:'j2', canonicalUrl:'https://jobs.lever.co/acme/2', company:'Acme', title:'Two' });
  updateApplication(db, app.id, { status: 'SENDING' });
  assert.deepEqual(
    preflight({ app: { ...app, status: 'SENDING' }, db, profile: profile(), caps: caps({ perCompany: 2 }), now: new Date() }),
    { ok: true },
  );
});

test('a backlog of queued rows cannot pass the company cap once two are in flight', () => {
  const db = openDb(':memory:');
  const rows = [];
  for (let index = 0; index < 3; index += 1) {
    rows.push(queued(db, {
      tsentaJobId: `acme-${index}`,
      canonicalUrl: `https://jobs.lever.co/acme/backlog-${index}`,
      company: 'Acme',
      title: `Role ${index}`,
    }));
  }

  for (const row of rows.slice(0, 2)) {
    assert.deepEqual(
      preflight({ app: row, db, profile: profile(), caps: caps({ daily: 10, perCompany: 2 }), now: new Date() }),
      { ok: true },
    );
    updateApplication(db, row.id, { status: 'SENDING' });
  }

  const third = preflight({ app: rows[2], db, profile: profile(), caps: caps({ daily: 10, perCompany: 2 }), now: new Date() });
  assert.equal(third.code, 'COMPANY_CAP');
  assert.match(third.message, /2 of 2/);
});

test('the per-company cap ignores FAILED and SKIPPED applications', () => {
  const db = openDb(':memory:');
  queued(db, { tsentaJobId:'j1', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', status:'FAILED' });
  queued(db, { tsentaJobId:'j2', canonicalUrl:'https://jobs.lever.co/acme/2', company:'Acme', status:'SKIPPED' });
  const candidate = { tsentaJobId:'j3', url:'u', canonicalUrl:'https://jobs.lever.co/acme/3', company:'Acme', title:'Three', ats:'lever' };
  assert.deepEqual(preflight({ app: candidate, db, profile: profile(), caps: caps({ perCompany: 2 }), now: new Date() }), { ok: true });
});
