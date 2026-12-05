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
  profile.workAuth.needsSponsorship = false;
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

test('record validates transitions, requires a confirmation for SENT, and clears the park', () => {
  const home = tempHome();
  runCli(home, ['setup', '--import', writeJson(home, 'incoming.json', profileFixture())]);
  runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', [job()])]);
  const app = okJson(runCli(home, ['queue', 'list']))[0];

  const missingConfirmation = runCli(home, ['record', '--app', app.id, '--status', 'SENT']);
  assert.equal(missingConfirmation.status, 1);
  assert.match(missingConfirmation.stderr, /confirmation/i);

  const invalidStatus = runCli(home, ['record', '--app', app.id, '--status', 'SENTISH']);
  assert.equal(invalidStatus.status, 1);
  assert.match(invalidStatus.stderr, /invalid status/i);

  okJson(runCli(home, ['record', '--app', app.id, '--status', 'PARKED', '--parked-reason', 'needs the user']));
  const sent = okJson(runCli(home, ['record', '--app', app.id, '--status', 'SENT', '--confirmation', 'Thank you for applying']));
  assert.equal(sent.app.status, 'SENT');
  assert.equal(sent.app.parkedReason, null);
  assert.ok(sent.app.sentAt);

  // A second SENT record keeps the original send time.
  const resent = okJson(runCli(home, ['record', '--app', app.id, '--status', 'SENT', '--confirmation', 'Again']));
  assert.equal(resent.app.sentAt, sent.app.sentAt);
});

test('SUBMIT_UNCONFIRMED blocks preflight and requeue needs --force', () => {
  const home = tempHome();
  runCli(home, ['setup', '--import', writeJson(home, 'incoming.json', profileFixture())]);
  runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', [job()])]);
  const app = okJson(runCli(home, ['queue', 'list']))[0];

  const marked = okJson(runCli(home, [
    'record', '--app', app.id, '--status', 'SENDING', '--submit-clicked',
  ]));
  assert.equal(marked.app.status, 'SENDING');
  assert.equal(marked.app.submitClicked, true);

  const blocked = okJson(runCli(home, ['preflight', app.id]));
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'SUBMIT_UNCONFIRMED');

  okJson(runCli(home, ['record', '--app', app.id, '--status', 'SENT_UNCONFIRMED']));
  const refused = runCli(home, ['record', '--app', app.id, '--status', 'QUEUED']);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /--force/);

  const forced = okJson(runCli(home, ['record', '--app', app.id, '--status', 'QUEUED', '--force']));
  assert.equal(forced.app.status, 'QUEUED');
  assert.equal(forced.app.submitClicked, false);
  assert.deepEqual(okJson(runCli(home, ['preflight', app.id])), { ok: true });

  // An interrupted run leaves the row SENDING; the same force-clear applies.
  okJson(runCli(home, ['record', '--app', app.id, '--status', 'SENDING', '--submit-clicked']));
  const refusedSending = runCli(home, ['record', '--app', app.id, '--status', 'QUEUED']);
  assert.equal(refusedSending.status, 1);
  assert.match(refusedSending.stderr, /--force/);
  const forcedSending = okJson(runCli(home, ['record', '--app', app.id, '--status', 'QUEUED', '--force']));
  assert.equal(forcedSending.app.status, 'QUEUED');
  assert.equal(forcedSending.app.submitClicked, false);
  assert.deepEqual(okJson(runCli(home, ['preflight', app.id])), { ok: true });
});

test('queue add drops jobs Tsenta already lists as submitted', () => {
  const home = tempHome();
  const jobs = [
    job({ tsentaJobId: 'j1', url: 'https://jobs.lever.co/acme/1', canonicalUrl: 'https://jobs.lever.co/acme/1', company: 'Acme', title: 'AI Engineer' }),
    job({ tsentaJobId: 'j2', url: 'https://jobs.lever.co/beta/2', canonicalUrl: 'https://jobs.lever.co/beta/2', company: 'Beta Corp', title: 'Platform Engineer' }),
    job({ tsentaJobId: 'j3', url: 'https://jobs.lever.co/gamma/3', canonicalUrl: 'https://jobs.lever.co/gamma/3', company: 'Gamma', title: 'Data Engineer' }),
  ];
  const tsenta = writeJson(home, 'tsenta.json', [
    { company: 'Elsewhere', title: 'Different', url: 'https://jobs.lever.co/acme/1' },
    { company: ' beta corp ', title: 'platform engineer', url: 'https://other.example/2' },
  ]);

  const out = okJson(runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', jobs), '--tsenta-applications', tsenta]));
  assert.deepEqual(out, { added: 1, skipped: 0, alreadyApplied: 2 });
  const list = okJson(runCli(home, ['queue', 'list']));
  assert.equal(list.length, 1);
  assert.equal(list[0].company, 'Gamma');
});

test('queue add rejects an invalid entry before inserting anything', () => {
  const home = tempHome();
  const jobs = [
    job({ tsentaJobId: 'j1', url: 'https://jobs.lever.co/acme/1', canonicalUrl: 'https://jobs.lever.co/acme/1' }),
    { tsentaJobId: 'j2', url: 'https://jobs.lever.co/acme/2', company: 'Acme' },
  ];
  const res = runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', jobs)]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /jobs\[1\]\.title/);
  assert.equal(okJson(runCli(home, ['queue', 'list'])).length, 0);
});

test('answers set and list persist the answer library and merge profile answers', () => {
  const home = tempHome();
  const profile = profileFixture();
  profile.answers = { 'How did you hear about us': 'A friend' };
  runCli(home, ['setup', '--import', writeJson(home, 'incoming.json', profile)]);
  runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', [job()])]);
  const app = okJson(runCli(home, ['queue', 'list']))[0];

  const set = okJson(runCli(home, [
    'answers', 'set', '--question', 'Why do you want to work here?', '--value', 'I build LLM systems.',
  ]));
  assert.equal(set.questionNorm, 'why do you want to work here');
  assert.equal(set.source, 'user');

  const listed = okJson(runCli(home, ['answers', 'list']));
  assert.ok(listed.some((entry) => entry.questionNorm === 'why do you want to work here' && entry.answer === 'I build LLM systems.'));

  const fields = [
    { id: 'why', label: 'Why do you want to work here?', kind: 'textarea', required: true },
    { id: 'source', label: 'How did you hear about us', kind: 'text', required: true },
  ];
  const answers = okJson(runCli(home, ['answers', '--app', app.id, '--fields', writeJson(home, 'fields.json', fields)]));
  const byId = Object.fromEntries(answers.map((answer) => [answer.id, answer]));
  assert.equal(byId.why.value, 'I build LLM systems.');
  assert.equal(byId.why.source, 'saved');
  assert.equal(byId.source.value, 'A friend');
  assert.equal(byId.source.source, 'saved');
});

test('park, save the answer, requeue and reuse it through the CLI', () => {
  const home = tempHome();
  runCli(home, ['setup', '--import', writeJson(home, 'incoming.json', profileFixture())]);
  runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', [job()])]);
  const app = okJson(runCli(home, ['queue', 'list']))[0];

  okJson(runCli(home, ['record', '--app', app.id, '--status', 'PARKED', '--parked-reason', 'no truthful answer for required field "Why us?"']));
  okJson(runCli(home, ['answers', 'set', '--question', 'Why us?', '--value', 'Your evals work matches mine.']));
  const requeued = okJson(runCli(home, ['record', '--app', app.id, '--status', 'QUEUED', '--parked-reason', '']));
  assert.equal(requeued.app.status, 'QUEUED');
  assert.equal(requeued.app.parkedReason, '');

  const answers = okJson(runCli(home, [
    'answers', '--app', app.id, '--fields', writeJson(home, 'fields.json', [
      { id: 'why', label: 'Why us?', kind: 'textarea', required: true },
    ]),
  ]));
  assert.equal(answers[0].value, 'Your evals work matches mine.');
  assert.equal(answers[0].source, 'saved');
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

test('resume moves only a PAUSED row back into flight', () => {
  const home = tempHome();
  runCli(home, ['setup', '--import', writeJson(home, 'incoming.json', profileFixture())]);
  runCli(home, ['queue', 'add', '--file', writeJson(home, 'jobs.json', [job()])]);
  const app = okJson(runCli(home, ['queue', 'list']))[0];

  const refused = runCli(home, ['resume', app.id]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /PAUSED/);

  okJson(runCli(home, ['record', '--app', app.id, '--status', 'PAUSED', '--parked-reason', 'captcha']));
  const resumed = okJson(runCli(home, ['resume', app.id]));
  assert.equal(resumed.app.status, 'SENDING');
  assert.equal(resumed.app.submitClicked, false);
  assert.equal(resumed.app.parkedReason, 'captcha');
});

test('hosts seen, passed and list round-trip through the CLI', () => {
  const home = tempHome();
  okJson(runCli(home, ['hosts', 'seen', 'identixweb.keka.com']));
  const passed = okJson(runCli(home, ['hosts', 'passed', 'identixweb.keka.com', '--wait', '12']));
  assert.equal(passed.captchaSeen, 1);
  assert.equal(passed.captchaPassed, 1);
  assert.equal(passed.avgWaitSeconds, 12);

  const rows = okJson(runCli(home, ['hosts', 'list']));
  assert.equal(rows[0].host, 'identixweb.keka.com');
  assert.equal(rows[0].captchaSeen, 1);
});

test('handoff check reports waiting, solved and timeout', () => {
  const home = tempHome();
  const started = new Date().toISOString();
  const waiting = okJson(runCli(home, ['handoff', 'check', '--started', started]));
  assert.equal(waiting.status, 'waiting');

  const solved = okJson(runCli(home, ['handoff', 'check', '--started', started, '--input-filled']));
  assert.equal(solved.status, 'solved');

  const old = new Date(Date.now() - 2000).toISOString();
  const timedOut = okJson(runCli(home, ['handoff', 'check', '--started', old, '--wait-seconds', '1']));
  assert.equal(timedOut.status, 'timeout');
});
