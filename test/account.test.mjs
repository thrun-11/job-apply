// test/account.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ACCOUNTS_PER_DAY,
  accountHost,
  planAccountStep,
  readSharedPassword,
  storeSharedPassword,
  validateSharedPassword,
} from '../scripts/account.mjs';
import { countAccountsCreatedToday, openDb, recordAccount } from '../scripts/db.mjs';

test('accepts a password with length, a letter and a digit', () => {
  assert.deepEqual(validateSharedPassword('correct horse 42'), []);
  assert.deepEqual(validateSharedPassword('Abcdefghijkl'), ['must contain a digit']);
  assert.deepEqual(validateSharedPassword('abc123'), ['must be at least 12 characters']);
  assert.deepEqual(validateSharedPassword('123456789012'), ['must contain a letter']);
});

test('normalizes the account host from a URL', () => {
  assert.equal(accountHost('https://www.jobs.lever.co/acme/1'), 'jobs.lever.co');
  assert.equal(accountHost('https://Workday.wd1.myworkdayjobs.com/x'), 'workday.wd1.myworkdayjobs.com');
  assert.equal(accountHost('not a url'), '');
});

test('stores the shared password through the keychain adapter', () => {
  const calls = [];
  const spawn = (command, args, options) => {
    calls.push({ command, args, options });
  };
  assert.deepEqual(storeSharedPassword({ email: 'a@b.c', password: 'correct horse 42', spawn }), {
    ok: true,
    service: 'jobapply-employer',
    account: 'a@b.c',
  });
  assert.equal(calls[0].command, 'security');
  assert.deepEqual(calls[0].args.slice(0, 6), ['add-generic-password', '-U', '-a', 'a@b.c', '-s', 'jobapply-employer']);
  assert.equal(calls[0].args[6], '-w');
  assert.equal(calls[0].args[7], 'correct horse 42');
});

test('refuses a weak password before touching the keychain', () => {
  let called = false;
  const spawn = () => {
    called = true;
  };
  assert.throws(
    () => storeSharedPassword({ email: 'a@b.c', password: 'short', spawn }),
    /invalid password/,
  );
  assert.equal(called, false);
});

test('reads the password back and trims one newline', () => {
  const spawn = () => 'correct horse 42\n';
  assert.equal(readSharedPassword({ email: 'a@b.c', spawn }), 'correct horse 42');
});

test('reports a missing keychain item as an actionable error', () => {
  const spawn = () => {
    throw new Error('not found');
  };
  assert.throws(
    () => readSharedPassword({ email: 'a@b.c', spawn }),
    /account set-password/,
  );
});

test('plans create, reuse and the daily cap', () => {
  const db = openDb(':memory:');
  const now = new Date('2026-12-05T10:00:00Z');

  assert.deepEqual(planAccountStep({ db, host: 'jobs.example.com', now }), { action: 'create' });

  recordAccount(db, { host: 'jobs.example.com', email: 'a@b.c', status: 'created' });
  const reuse = planAccountStep({ db, host: 'jobs.example.com', now });
  assert.equal(reuse.action, 'reuse');
  assert.equal(reuse.account.host, 'jobs.example.com');

  for (let index = 1; index < MAX_ACCOUNTS_PER_DAY; index += 1) {
    recordAccount(db, { host: `board${index}.example.com`, email: 'a@b.c', status: 'created' });
  }
  assert.equal(countAccountsCreatedToday(db, { now }), MAX_ACCOUNTS_PER_DAY);
  const capped = planAccountStep({ db, host: 'another.example.com', now });
  assert.equal(capped.action, 'park');
  assert.match(capped.reason, /cap reached/);
});

test('a reused account does not consume the creation cap', () => {
  const db = openDb(':memory:');
  const now = new Date('2026-12-05T10:00:00Z');
  for (let index = 0; index < MAX_ACCOUNTS_PER_DAY; index += 1) {
    recordAccount(db, { host: `board${index}.example.com`, email: 'a@b.c', status: 'created' });
  }
  recordAccount(db, { host: 'known.example.com', email: 'a@b.c', status: 'existing' });
  assert.equal(planAccountStep({ db, host: 'known.example.com', now }).action, 'reuse');
  assert.equal(countAccountsCreatedToday(db, { now }), MAX_ACCOUNTS_PER_DAY);
});
