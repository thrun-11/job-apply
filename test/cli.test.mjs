// test/cli.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { emptyProfile } from '../scripts/profile.mjs';
import { openDb, saveAnswer } from '../scripts/db.mjs';
import { normalizeQuestion } from '../scripts/answers.mjs';

const cli = new URL('../scripts/cli.mjs', import.meta.url).pathname;

test('queue add and list through the CLI', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ja-'));
  const jobs = path.join(home, 'jobs.json');
  fs.writeFileSync(jobs, JSON.stringify([{ tsentaJobId:'j1', url:'https://jobs.lever.co/acme/1', canonicalUrl:'https://jobs.lever.co/acme/1', company:'Acme', title:'AI Engineer', location:'Chennai', ats:'lever' }]));
  const out = JSON.parse(execFileSync('node', [cli, 'queue', 'add', '--file', jobs], { env: { ...process.env, JOBAPPLY_HOME: home } }).toString());
  assert.equal(out.added, 1);
  const list = JSON.parse(execFileSync('node', [cli, 'queue', 'list'], { env: { ...process.env, JOBAPPLY_HOME: home } }).toString());
  assert.equal(list[0].company, 'Acme');
});

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ja-cli-'));
}

function writeJson(dir, name, value) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
}

function profileFixture() {
  const profile = emptyProfile();
  Object.assign(profile.personal, {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '+91 90000 00000',
    city: 'Chennai',
    country: 'IN',
  });
  profile.workAuth.authorizedCountries = ['US'];
  profile.workAuth.citizenship = 'IN';
  Object.assign(profile.logistics, {
    salaryExpectation: '2000000 INR',
    noticePeriod: '30 days',
    earliestStart: '2027-01-01',
    willingToRelocate: true,
    yearsOfExperience: 5,
  });
  return profile;
}

function runCli(home, args, env = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      JOBAPPLY_HOME: home,
      IMAP_HOST: '',
      IMAP_USER: '',
      IMAP_PASS: '',
      ...env,
    },
  });
}

function okJson(res) {
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(res.stdout);
}

function job(overrides = {}) {
  return {
    tsentaJobId: 'j1',
    url: 'https://jobs.lever.co/acme/1',
    canonicalUrl: 'https://jobs.lever.co/acme/1',
    company: 'Acme',
    title: 'AI Engineer',
    location: 'Chennai, India',
    ats: 'lever',
    ...overrides,
  };
}

test('setup --import validates and saves a profile', () => {
  const home = tempHome();
  const valid = writeJson(home, 'incoming.json', profileFixture());
  const res = runCli(home, ['setup', '--import', valid]);
  assert.equal(res.status, 0, res.stderr);
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'profile.json'), 'utf8'));
  assert.equal(saved.personal.email, 'ada@example.com');

  const broken = writeJson(home, 'broken.json', emptyProfile());
  const bad = runCli(home, ['setup', '--import', broken]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /personal\.firstName/);
});

test('preflight reports ok with a profile and MISSING_PROFILE without one', () => {
  const home = tempHome();
  runCli(home, ['setup', '--import', writeJson(home, 'incoming.json', profileFixture())]);
  const added = okJson(runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', [job()])]));
  assert.equal(added.added, 1);
  const app = okJson(runCli(home, ['queue', 'list']))[0];
  assert.deepEqual(okJson(runCli(home, ['preflight', app.id])), { ok: true });

  const bare = tempHome();
  runCli(bare, ['queue', 'add', '--file', writeJson(bare, 'jobs.json', [job()])]);
  const bareApp = okJson(runCli(bare, ['queue', 'list']))[0];
  const result = okJson(runCli(bare, ['preflight', bareApp.id]));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'MISSING_PROFILE');
});

test('answers merges saved answers, profile rules and --job', () => {
  const home = tempHome();
  runCli(home, ['setup', '--import', writeJson(home, 'incoming.json', profileFixture())]);
  runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', [job()])]);
  const app = okJson(runCli(home, ['queue', 'list']))[0];

  const db = openDb(path.join(home, 'queue.db'));
  saveAnswer(db, normalizeQuestion('First Name'), 'Saved Ada');
  db.close();

  const fields = [
    { id: 'f1', label: 'First Name', kind: 'text' },
    { id: 'f2', label: 'Are you legally authorized to work?', kind: 'select', options: ['Yes', 'No'] },
    { id: 'f3', label: 'Why do you want to work here?', kind: 'textarea', required: true },
  ];
  const fieldsFile = writeJson(home, 'fields.json', fields);
  const base = okJson(runCli(home, ['answers', '--app', app.id, '--fields', fieldsFile]));
  assert.deepEqual(base.map((answer) => answer.value), ['Saved Ada', 'No', null]);
  assert.equal(base[0].source, 'saved');
  assert.equal(base[2].needsUser, true);

  const jobFile = writeJson(home, 'job.json', { location: 'Austin, TX, US' });
  const withJob = okJson(
    runCli(home, ['answers', '--app', app.id, '--fields', fieldsFile, '--job', jobFile]),
  );
  assert.equal(withJob[1].value, 'Yes');
});

test('record updates the row, logs a run and keeps SENT_UNCONFIRMED unconfirmed', () => {
  const home = tempHome();
  runCli(home, ['setup', '--import', writeJson(home, 'incoming.json', profileFixture())]);
  runCli(home, [
    'queue',
    'add',
    '--file',
    writeJson(home, 'jobs.json', [
      job(),
      job({
        tsentaJobId: 'j2',
        url: 'https://jobs.lever.co/acme/2',
        canonicalUrl: 'https://jobs.lever.co/acme/2',
        title: 'Backend Engineer',
      }),
    ]),
  ]);
  const [first, second] = okJson(runCli(home, ['queue', 'list']));

  const sent = okJson(runCli(home, ['record', '--app', first.id, '--status', 'SENT_UNCONFIRMED']));
  assert.equal(sent.app.status, 'SENT_UNCONFIRMED');
  assert.equal(sent.app.confirmation, null);

  const parked = okJson(
    runCli(home, ['record', '--app', second.id, '--status', 'PARKED', '--parked-reason', 'captcha wall']),
  );
  assert.equal(parked.app.parkedReason, 'captcha wall');

  assert.deepEqual(okJson(runCli(home, ['status'])), { SENT_UNCONFIRMED: 1, PARKED: 1 });
  const parkedList = okJson(runCli(home, ['parked']));
  assert.equal(parkedList.length, 1);
  assert.equal(parkedList[0].id, second.id);

  const db = openDb(path.join(home, 'queue.db'));
  const runs = db.prepare('SELECT app_id, step FROM runs').all();
  db.close();
  assert.equal(runs.length, 2);
  assert.ok(runs.every((run) => run.step === 'record'));
});

test('settings set and get round-trip through the DB', () => {
  const home = tempHome();
  assert.deepEqual(okJson(runCli(home, ['settings', 'get', 'trust_after_first_live'])), {
    key: 'trust_after_first_live',
    value: null,
  });
  assert.deepEqual(okJson(runCli(home, ['settings', 'set', 'trust_after_first_live', 'true'])), {
    key: 'trust_after_first_live',
    value: 'true',
  });
  assert.deepEqual(okJson(runCli(home, ['settings', 'get', 'trust_after_first_live'])), {
    key: 'trust_after_first_live',
    value: 'true',
  });
});

test('render refuses an unknown application', () => {
  const home = tempHome();
  const resume = writeJson(home, 'resume.json', {});
  const res = runCli(home, [
    'render',
    '--app',
    'missing',
    '--resume',
    resume,
    '--out',
    path.join(home, 'out.pdf'),
  ]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /application not found/);
});

test('unknown commands and missing mail credentials fail on stderr with exit 1', () => {
  const home = tempHome();
  const unknown = runCli(home, ['frobnicate']);
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /unknown command/i);

  const mail = runCli(home, ['mail', '--since', '2026-12-01', '--hints', 'acme']);
  assert.equal(mail.status, 1);
  assert.match(mail.stderr, /IMAP_HOST/);
});
