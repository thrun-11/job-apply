#!/usr/bin/env node
// scripts/cli.mjs — one entry point for the job-apply skill.
//
// Parses argv, opens the queue database once, calls the existing module
// functions, and prints one JSON document to stdout. This CLI never submits an
// application; it only manages state, rendering, mail and answers. Errors go to
// stderr with exit code 1.
import fs from 'node:fs';
import {
  openDb,
  getApplication,
  updateApplication,
  listApplications,
  getAnswer,
  saveAnswer,
  listAnswers,
  logRun,
  getSetting,
  setSetting,
  listAccounts,
  countAccountsCreatedToday,
  deleteAccount,
  listHostStats,
  recordCaptchaSeen,
  recordCaptchaPassed,
} from './db.mjs';
import { loadProfile, saveProfile, validateProfile, defaultProfilePath } from './profile.mjs';
import { enqueueApplication, listByStatus, findAppliedMatch } from './queue.mjs';
import { preflight } from './preflight.mjs';
import { answerFields, normalizeQuestion } from './answers.mjs';
import { resumeHtml, renderPdf } from './render.mjs';
import { fetchVerification, createImapClient } from './mail.mjs';
import {
  KEYCHAIN_SERVICE,
  MAX_ACCOUNTS_PER_DAY,
  accountHost,
  hasSharedPassword,
  storeSharedPassword,
} from './account.mjs';
import { recordAccount } from './db.mjs';
import { decideNextStep } from './flow.mjs';
import { checkAutofill } from './autofill.mjs';
import { DEFAULT_WAIT_MS, evaluateHandoff } from './handoff.mjs';

const DEFAULT_CAPS = Object.freeze({ daily: 10, perCompany: 2 });

let db;

/** Open the queue database on first use, once per invocation. */
function getDb() {
  if (!db) db = openDb();
  return db;
}

/**
 * Parse `--flag value` / `--flag=value` pairs and bare positionals.
 * `booleanFlags` are stored as `true` without consuming the next argument.
 */
function parseArgs(args, booleanFlags = []) {
  const positionals = [];
  const flags = {};
  const booleans = new Set(booleanFlags);

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }

    const equals = arg.indexOf('=');
    const key = arg.slice(2, equals === -1 ? undefined : equals);
    if (!key) throw new Error(`invalid option: ${arg}`);
    if (Object.prototype.hasOwnProperty.call(flags, key)) {
      throw new Error(`duplicate option: --${key}`);
    }

    let value;
    if (equals !== -1) {
      const raw = arg.slice(equals + 1);
      value = booleans.has(key) ? !/^(?:false|0|no)$/i.test(raw) : raw;
    } else if (booleans.has(key)) {
      value = true;
    } else {
      if (index + 1 >= args.length) throw new Error(`missing value for --${key}`);
      value = args[index + 1];
      index += 1;
    }
    flags[key] = value;
  }

  return { positionals, flags };
}

/** Reject options the command does not understand. */
function ensureFlags(flags, allowed) {
  for (const key of Object.keys(flags)) {
    if (!allowed.includes(key)) throw new Error(`unknown option: --${key}`);
  }
}

/** Throw when a mandatory option is absent or empty. */
function requireFlags(flags, ...names) {
  for (const name of names) {
    if (flags[name] === undefined || flags[name] === '') {
      throw new Error(`missing required option: --${name}`);
    }
  }
}

/** Reject unexpected positional arguments. */
function noPositionals(positionals) {
  if (positionals.length > 0) throw new Error(`unexpected argument: ${positionals[0]}`);
}

/** Read and parse a JSON file, naming it in any failure. */
function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`cannot read ${label} ${file}: ${error.message}`);
  }
}

/** Validate one queued job before any insert. */
function requireJobEntry(input, index) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`jobs[${index}] must be an object`);
  }
  for (const key of ['url', 'company', 'title']) {
    if (typeof input[key] !== 'string' || input[key].trim() === '') {
      throw new Error(`jobs[${index}].${key} is required`);
    }
  }
  return input;
}

/** Validate one Tsenta submitted-application record. */
function requireTsentaEntry(input, index) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error(`tsenta applications[${index}] must be an object`);
  }
  for (const key of ['company', 'title', 'url']) {
    if (typeof input[key] !== 'string' || input[key].trim() === '') {
      throw new Error(`tsenta applications[${index}].${key} is required`);
    }
  }
  return input;
}

function setup(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, ['import']);
  noPositionals(positionals);
  requireFlags(flags, 'import');

  const profile = readJson(flags.import, 'profile');
  const errors = validateProfile(profile);
  if (errors.length > 0) {
    const error = new Error(`invalid profile:\n${errors.join('\n')}`);
    error.errors = errors;
    throw error;
  }

  const profilePath = defaultProfilePath();
  saveProfile(profile, profilePath);
  return { ok: true, path: profilePath };
}

function queue(args) {
  const { positionals, flags } = parseArgs(args);
  const sub = positionals.shift();

  if (sub === 'add') {
    ensureFlags(flags, ['file', 'tsenta-applications']);
    noPositionals(positionals);
    requireFlags(flags, 'file');

    const jobs = readJson(flags.file, 'jobs file');
    if (!Array.isArray(jobs)) throw new Error('jobs file must contain a JSON array');
    jobs.forEach(requireJobEntry);

    let alreadyAppliedTo = [];
    if (flags['tsenta-applications'] !== undefined) {
      const submitted = readJson(flags['tsenta-applications'], 'Tsenta applications file');
      if (!Array.isArray(submitted)) {
        throw new Error('Tsenta applications file must contain a JSON array');
      }
      alreadyAppliedTo = submitted.map(requireTsentaEntry);
    }

    const db = getDb();
    const insertAll = db.transaction(() => {
      let added = 0;
      let skipped = 0;
      let alreadyApplied = 0;
      for (const input of jobs) {
        if (findAppliedMatch(input, alreadyAppliedTo)) {
          alreadyApplied += 1;
          continue;
        }
        const result = enqueueApplication(db, input);
        if (result.created) added += 1;
        else skipped += 1;
      }
      return { added, skipped, alreadyApplied };
    });
    return insertAll();
  }

  if (sub === 'list') {
    ensureFlags(flags, ['status']);
    noPositionals(positionals);
    return flags.status ? listByStatus(getDb(), flags.status) : listApplications(getDb());
  }

  throw new Error(
    'usage: node scripts/cli.mjs queue add --file <jobs.json> [--tsenta-applications <file>] | queue list [--status S]',
  );
}

function preflightCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, []);
  const appId = positionals[0];
  if (!appId) throw new Error('usage: node scripts/cli.mjs preflight <appId>');
  if (positionals.length > 1) throw new Error(`unexpected argument: ${positionals[1]}`);

  const app = getApplication(getDb(), appId);
  if (!app) throw new Error(`application not found: ${appId}`);

  // A missing profile file is a preflight failure, not a CLI error: preflight
  // reports it as MISSING_PROFILE so the skill can branch on `ok`.
  const profilePath = defaultProfilePath();
  const profile = fs.existsSync(profilePath) ? loadProfile(profilePath) : {};

  return preflight({ app, db: getDb(), profile, caps: DEFAULT_CAPS });
}

function answersCommand(args) {
  const { positionals, flags } = parseArgs(args);
  const sub = positionals.shift();

  if (sub === 'set') {
    ensureFlags(flags, ['question', 'value']);
    noPositionals(positionals);
    requireFlags(flags, 'question', 'value');
    const questionNorm = normalizeQuestion(flags.question);
    if (!questionNorm) throw new Error('--question must contain a question');
    saveAnswer(getDb(), questionNorm, flags.value, 'user');
    return { ok: true, questionNorm, answer: flags.value, source: 'user' };
  }

  if (sub === 'list') {
    ensureFlags(flags, []);
    noPositionals(positionals);
    return listAnswers(getDb());
  }

  if (sub !== undefined) {
    throw new Error(
      `unknown answers subcommand: ${sub}; usage: answers --app <appId> --fields <file> | answers set --question <label> --value <value> | answers list`,
    );
  }

  ensureFlags(flags, ['app', 'fields', 'job']);
  noPositionals(positionals);
  requireFlags(flags, 'app', 'fields');

  const app = getApplication(getDb(), flags.app);
  if (!app) throw new Error(`application not found: ${flags.app}`);

  const fields = readJson(flags.fields, 'fields file');
  if (!Array.isArray(fields)) throw new Error('fields file must contain a JSON array');

  const profilePath = defaultProfilePath();
  if (!fs.existsSync(profilePath)) {
    throw new Error(`profile not found: ${profilePath}; run setup --import first`);
  }
  const profile = loadProfile(profilePath);

  // Profile answers are defaults; a saved answer from the library wins.
  const savedAnswers = {};
  for (const [question, answer] of Object.entries(profile.answers ?? {})) {
    const norm = normalizeQuestion(question);
    if (!norm || answer == null || String(answer).trim() === '') continue;
    savedAnswers[norm] = String(answer);
  }
  for (const field of fields) {
    const norm = normalizeQuestion(field?.label);
    if (!norm) continue;
    const saved = getAnswer(getDb(), norm);
    if (saved) savedAnswers[norm] = saved.answer;
  }

  const job = { title: app.title, company: app.company, location: app.location };
  if (flags.job) {
    const supplied = readJson(flags.job, 'job file');
    if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied)) {
      throw new Error('job file must contain a JSON object');
    }
    // Command-line details override the queued row; missing keys fall back.
    for (const [key, value] of Object.entries(supplied)) {
      if (value != null) job[key] = value;
    }
  }

  return answerFields(fields, { profile, job, savedAnswers });
}

async function renderCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, ['app', 'resume', 'out']);
  noPositionals(positionals);
  requireFlags(flags, 'app', 'resume', 'out');

  const app = getApplication(getDb(), flags.app);
  if (!app) throw new Error(`application not found: ${flags.app}`);

  const resume = readJson(flags.resume, 'resume file');
  const pdfPath = await renderPdf(resumeHtml(resume), flags.out);
  return { app: app.id, path: pdfPath };
}

async function mailCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, ['since', 'hints']);
  noPositionals(positionals);
  requireFlags(flags, 'since');

  const hints = (flags.hints ?? '')
    .split(',')
    .map((hint) => hint.trim())
    .filter(Boolean);

  const imap = createImapClient();
  // fetchVerification owns closing the IMAP client.
  return fetchVerification({ imap, since: flags.since, hints });
}

const DOCUMENTED_STATUSES = Object.freeze([
  'QUEUED',
  'SENDING',
  'SENT',
  'SENT_UNCONFIRMED',
  'COMPLETED',
  'PAUSED',
  'PARKED',
  'FAILED',
  'SKIPPED',
]);

/** Statuses that record a send time the first time they are written. */
const SENT_STATUSES = new Set(['SENT', 'SENT_UNCONFIRMED', 'COMPLETED']);

function recordCommand(args) {
  const { positionals, flags } = parseArgs(args, ['submit-clicked', 'force']);
  ensureFlags(flags, ['app', 'status', 'confirmation', 'parked-reason', 'submit-clicked', 'force']);
  noPositionals(positionals);
  requireFlags(flags, 'app');
  if (flags.status === undefined && flags['submit-clicked'] !== true) {
    throw new Error('record requires --status or --submit-clicked');
  }

  const status = flags.status;
  if (status !== undefined && !DOCUMENTED_STATUSES.includes(status)) {
    throw new Error(
      `invalid status: ${status}; expected one of ${DOCUMENTED_STATUSES.join(', ')}`,
    );
  }
  if (status === 'SENT' && String(flags.confirmation ?? '').trim() === '') {
    throw new Error('recording SENT requires a non-empty --confirmation');
  }

  const db = getDb();
  const existing = getApplication(db, flags.app);
  if (!existing) throw new Error(`application not found: ${flags.app}`);

  // Any requeue of a row whose Submit was already clicked is a deliberate
  // decision that nothing was received: it needs --force, and --force clears
  // the marker so preflight does not block the row forever.
  if (status === 'QUEUED' && existing.submitClicked && flags.force !== true) {
    throw new Error(
      'refusing to requeue an application whose Submit was already clicked without --force; confirm by email first',
    );
  }

  const patch = {};
  if (status !== undefined) patch.status = status;
  if (flags.confirmation !== undefined) patch.confirmation = flags.confirmation;
  if (flags['parked-reason'] !== undefined) patch.parkedReason = flags['parked-reason'];
  if (flags['submit-clicked'] === true) patch.submitClicked = 1;
  const clearedSubmitMarker =
    status === 'QUEUED' && flags.force === true && existing.submitClicked === true;
  if (clearedSubmitMarker) patch.submitClicked = 0;

  if (status === 'SENT' || status === 'COMPLETED') {
    patch.parkedReason = null;
  }
  if (SENT_STATUSES.has(status) && !existing.sentAt) {
    patch.sentAt = new Date().toISOString();
  }

  const app = updateApplication(db, flags.app, patch);
  logRun(db, {
    appId: app.id,
    step: 'record',
    detail: {
      status: app.status,
      confirmation: app.confirmation,
      parkedReason: app.parkedReason,
      sentAt: app.sentAt,
      submitClicked: app.submitClicked,
      clearedSubmitMarker,
    },
  });

  return { ok: true, app };
}

function statusCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, []);
  noPositionals(positionals);

  const counts = {};
  for (const app of listApplications(getDb())) {
    counts[app.status] = (counts[app.status] ?? 0) + 1;
  }
  return counts;
}

function parkedCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, []);
  noPositionals(positionals);

  return listApplications(getDb()).filter(
    (app) => typeof app.parkedReason === 'string' && app.parkedReason.trim() !== '',
  );
}

function settingsCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, []);
  const [sub, key, value, ...extra] = positionals;

  if (sub === 'set') {
    if (key === undefined || value === undefined) {
      throw new Error('usage: node scripts/cli.mjs settings set <key> <value>');
    }
    if (extra.length > 0) throw new Error(`unexpected argument: ${extra[0]}`);
    setSetting(getDb(), key, value);
    return { key, value: getSetting(getDb(), key) };
  }

  if (sub === 'get') {
    if (key === undefined) throw new Error('usage: node scripts/cli.mjs settings get <key>');
    if (extra.length > 0) throw new Error(`unexpected argument: ${extra[0]}`);
    return { key, value: getSetting(getDb(), key, null) };
  }

  throw new Error('usage: node scripts/cli.mjs settings set <key> <value> | settings get <key>');
}

/** Read all of stdin, trimming one trailing newline. */
function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data.replace(/\r?\n$/, '')));
    process.stdin.on('error', reject);
  });
}

async function accountCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, ['status', 'email']);
  const sub = positionals.shift();

  const profilePath = defaultProfilePath();
  const profile = fs.existsSync(profilePath) ? loadProfile(profilePath) : {};
  const email = profile?.personal?.email ?? '';

  if (sub === 'set-password') {
    noPositionals(positionals);
    if (!email) throw new Error('profile email is missing; run setup first');
    const password = await readStdin();
    return storeSharedPassword({ email, password });
  }

  if (sub === 'status') {
    noPositionals(positionals);
    return {
      email: email || null,
      configured: email ? hasSharedPassword({ email }) : false,
      service: KEYCHAIN_SERVICE,
      autoCreate: getSetting(getDb(), 'auto_create_accounts', 'true') !== 'false',
      maxPerDay: MAX_ACCOUNTS_PER_DAY,
      createdToday: countAccountsCreatedToday(getDb()),
    };
  }

  if (sub === 'list') {
    noPositionals(positionals);
    return listAccounts(getDb());
  }

  if (sub === 'record') {
    const host = positionals[0];
    if (!host) throw new Error('usage: node scripts/cli.mjs account record <host> [--status created|existing] [--email <address>]');
    if (positionals.length > 1) throw new Error(`unexpected argument: ${positionals[1]}`);
    const status = flags.status ?? 'created';
    if (!['created', 'existing'].includes(status)) {
      throw new Error(`invalid account status: ${status}; expected created or existing`);
    }
    return recordAccount(getDb(), {
      host,
      email: flags.email ?? email ?? null,
      status,
    });
  }

  if (sub === 'forget') {
    const host = positionals[0];
    if (!host) throw new Error('usage: node scripts/cli.mjs account forget <host>');
    if (positionals.length > 1) throw new Error(`unexpected argument: ${positionals[1]}`);
    return { removed: deleteAccount(getDb(), host) };
  }

  throw new Error(
    'usage: node scripts/cli.mjs account set-password (reads stdin) | account status | account list | account forget <host>',
  );
}

function flowCommand(args) {
  const { positionals, flags } = parseArgs(args, ['account-exists']);
  ensureFlags(flags, ['page', 'fields', 'account-exists', 'host']);
  const sub = positionals.shift();
  if (sub !== 'classify') {
    throw new Error('usage: node scripts/cli.mjs flow classify --page <page.json> [--fields <fields.json>] [--account-exists]');
  }
  noPositionals(positionals);
  requireFlags(flags, 'page');

  const page = readJson(flags.page, 'page file');
  const fields = flags.fields ? readJson(flags.fields, 'fields file') : [];
  if (!Array.isArray(fields)) throw new Error('fields file must contain a JSON array');

  return decideNextStep({
    pageText: page?.text ?? '',
    url: page?.url ?? '',
    requestedUrl: page?.requestedUrl ?? '',
    fields,
    fieldsKnown: Boolean(flags.fields),
    accountExists: flags['account-exists'] === true,
    host: flags.host ?? accountHost(page?.url ?? ''),
  });
}

function autofillCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, ['fields', 'answers', 'values', 'profile']);
  const sub = positionals.shift();
  if (sub !== 'check') {
    throw new Error(
      'usage: node scripts/cli.mjs autofill check --fields <fields.json> --answers <answers.json> --values <values.json> [--profile <profile.json>]',
    );
  }
  noPositionals(positionals);
  requireFlags(flags, 'fields', 'answers', 'values');

  const fields = readJson(flags.fields, 'fields file');
  if (!Array.isArray(fields)) throw new Error('fields file must contain a JSON array');
  const answers = readJson(flags.answers, 'answers file');
  if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
    throw new Error('answers file must contain a JSON object keyed by field id');
  }
  const values = readJson(flags.values, 'values file');

  let profile = {};
  if (flags.profile) {
    profile = readJson(flags.profile, 'profile file');
  } else {
    const profilePath = defaultProfilePath();
    if (fs.existsSync(profilePath)) profile = loadProfile(profilePath);
  }

  return checkAutofill({ fields, answers, values, profile });
}

/** A boolean flag's value, with a default when it was not passed. */
function flagBoolean(flags, name, fallback) {
  return flags[name] === undefined ? fallback : flags[name] === true;
}

function handoffCommand(args) {
  const { positionals, flags } = parseArgs(args, [
    'present',
    'submit-disabled',
    'input-filled',
    'url-changed',
  ]);
  ensureFlags(flags, [
    'started',
    'wait-seconds',
    'present',
    'submit-disabled',
    'input-filled',
    'url-changed',
  ]);
  const sub = positionals.shift();
  if (sub !== 'check') {
    throw new Error(
      'usage: node scripts/cli.mjs handoff check --started <iso> [--present=false] [--submit-disabled=false] [--input-filled=true] [--url-changed=true] [--wait-seconds 600]',
    );
  }
  noPositionals(positionals);
  requireFlags(flags, 'started');

  const waitSeconds = flags['wait-seconds'] === undefined ? null : Number(flags['wait-seconds']);
  return evaluateHandoff({
    startedAt: flags.started,
    waitMs: Number.isFinite(waitSeconds) && waitSeconds > 0 ? waitSeconds * 1000 : DEFAULT_WAIT_MS,
    present: flagBoolean(flags, 'present', true),
    submitDisabled: flagBoolean(flags, 'submit-disabled', true),
    inputFilled: flagBoolean(flags, 'input-filled', false),
    urlChanged: flagBoolean(flags, 'url-changed', false),
  });
}

function resumeCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, []);
  const appId = positionals[0];
  if (!appId) throw new Error('usage: node scripts/cli.mjs resume <appId>');
  if (positionals.length > 1) throw new Error(`unexpected argument: ${positionals[1]}`);

  const app = getApplication(getDb(), appId);
  if (!app) throw new Error(`application not found: ${appId}`);
  if (app.status !== 'PAUSED') {
    throw new Error(`application is ${app.status}, not PAUSED; only a paused captcha handoff can resume`);
  }

  const updated = updateApplication(getDb(), appId, { status: 'SENDING' });
  logRun(getDb(), { appId, step: 'resume', detail: { url: updated.canonicalUrl, previous: 'PAUSED' } });
  return { ok: true, app: updated };
}

function hostsCommand(args) {
  const { positionals, flags } = parseArgs(args);
  ensureFlags(flags, ['wait']);
  const sub = positionals.shift();

  if (sub === 'list') {
    noPositionals(positionals);
    return listHostStats(getDb());
  }

  if (sub === 'seen' || sub === 'passed') {
    const host = positionals[0];
    if (!host) throw new Error(`usage: node scripts/cli.mjs hosts ${sub} <host> [--wait <seconds>]`);
    if (positionals.length > 1) throw new Error(`unexpected argument: ${positionals[1]}`);
    if (sub === 'seen') return recordCaptchaSeen(getDb(), host);
    const waitSeconds = flags.wait === undefined ? 0 : Number(flags.wait);
    return recordCaptchaPassed(getDb(), host, { waitSeconds: Number.isFinite(waitSeconds) ? waitSeconds : 0 });
  }

  throw new Error('usage: node scripts/cli.mjs hosts list | hosts seen <host> | hosts passed <host> [--wait <seconds>]');
}

/** Route one command; returns the JSON value to print. */
async function dispatch(argv) {
  const [command, ...args] = argv;

  switch (command) {
    case 'setup':
      return setup(args);
    case 'queue':
      return queue(args);
    case 'preflight':
      return preflightCommand(args);
    case 'answers':
      return answersCommand(args);
    case 'render':
      return renderCommand(args);
    case 'mail':
      return mailCommand(args);
    case 'record':
      return recordCommand(args);
    case 'status':
      return statusCommand(args);
    case 'parked':
      return parkedCommand(args);
    case 'settings':
      return settingsCommand(args);
    case 'account':
      return accountCommand(args);
    case 'flow':
      return flowCommand(args);
    case 'autofill':
      return autofillCommand(args);
    case 'handoff':
      return handoffCommand(args);
    case 'resume':
      return resumeCommand(args);
    case 'hosts':
      return hostsCommand(args);
    default:
      throw new Error(
        `unknown command: ${command ?? '(missing)'}; usage: node scripts/cli.mjs <setup|queue|preflight|answers|render|mail|record|status|parked|settings|account|flow|autofill|handoff|resume|hosts> [args]`,
      );
  }
}

async function main() {
  try {
    const result = await dispatch(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    if (Array.isArray(error?.errors)) {
      process.stderr.write(`${JSON.stringify({ errors: error.errors })}\n`);
    } else {
      process.stderr.write(`${error?.message ?? String(error)}\n`);
    }
    process.exitCode = 1;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // A close failure must not change the command's result.
      }
    }
  }
}

main();
