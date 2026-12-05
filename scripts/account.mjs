// scripts/account.mjs — employer-account lifecycle for the generic ATS driver.
//
// One shared password is stored in the macOS Keychain (never in profile.json or
// the repository), and every board the queue reaches may use it. The account
// record in SQLite tracks which host exists, so the run loop signs in instead of
// creating a duplicate. A hard daily cap limits new accounts per day.
import { execFileSync } from 'node:child_process';
import {
  countAccountsCreatedToday,
  getAccount,
  recordAccount,
  touchAccount,
} from './db.mjs';

/** Keychain service name for the shared employer-account password. */
export const KEYCHAIN_SERVICE = 'jobapply-employer';

/** New accounts allowed per UTC day, across every board. */
export const MAX_ACCOUNTS_PER_DAY = 5;

/** Lowercased host without a leading `www.`, or '' for an unparseable URL. */
export function accountHost(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Return human-readable password problems. A shared password is the weaker
 * choice, so the floor is deliberately explicit: length, a letter, a digit.
 */
export function validateSharedPassword(password) {
  const value = typeof password === 'string' ? password : '';
  const errors = [];
  if (value.length < 12) errors.push('must be at least 12 characters');
  if (!/[A-Za-z]/.test(value)) errors.push('must contain a letter');
  if (!/[0-9]/.test(value)) errors.push('must contain a digit');
  return errors;
}

/**
 * Store the shared password in the Keychain, replacing any previous value.
 * `spawn` is injectable so tests never touch the real Keychain.
 */
export function storeSharedPassword({ email, password, spawn = execFileSync } = {}) {
  if (!email) throw new Error('email is required to store the employer password');
  const errors = validateSharedPassword(password);
  if (errors.length > 0) throw new Error(`invalid password: ${errors.join('; ')}`);

  spawn(
    'security',
    ['add-generic-password', '-U', '-a', email, '-s', KEYCHAIN_SERVICE, '-w', password],
    { stdio: 'ignore' },
  );
  return { ok: true, service: KEYCHAIN_SERVICE, account: email };
}

/** Read the shared password from the Keychain. Throws when it is absent. */
export function readSharedPassword({ email, spawn = execFileSync } = {}) {
  if (!email) throw new Error('email is required to read the employer password');
  let output;
  try {
    output = spawn(
      'security',
      ['find-generic-password', '-a', email, '-s', KEYCHAIN_SERVICE, '-w'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch {
    throw new Error('no employer password is stored for this email; run: node scripts/cli.mjs account set-password');
  }
  const password = String(output ?? '').replace(/\r?\n$/, '');
  if (!password) throw new Error('the stored employer password is empty');
  return password;
}

/** True when a shared password is readable from the Keychain. */
export function hasSharedPassword({ email, spawn = execFileSync } = {}) {
  try {
    readSharedPassword({ email, spawn });
    return true;
  } catch {
    return false;
  }
}

/**
 * Decide what to do on an account step for `host`.
 *
 * Reuse wins over creating: an existing record means the account was already
 * made (or seen) and the run loop must sign in. Otherwise the daily cap is the
 * only stop.
 */
export function planAccountStep({ db, host, now = new Date() } = {}) {
  if (!host) return { action: 'park', reason: 'cannot determine the account domain from the current URL' };
  const existing = getAccount(db, host);
  if (existing) return { action: 'reuse', account: existing };

  const createdToday = countAccountsCreatedToday(db, { now });
  if (createdToday >= MAX_ACCOUNTS_PER_DAY) {
    return {
      action: 'park',
      reason: `account creation cap reached (${createdToday}/${MAX_ACCOUNTS_PER_DAY} new accounts today)`,
    };
  }
  return { action: 'create' };
}

/** Record a freshly created employer account. */
export function markAccountCreated({ db, host, email } = {}) {
  return recordAccount(db, { host, email, status: 'created' });
}

/** Record an account that already existed (found on a login wall). */
export function markAccountExisting({ db, host, email } = {}) {
  return recordAccount(db, { host, email, status: 'existing' });
}

/** Record that a stored account was used to sign in. */
export function markAccountUsed({ db, host } = {}) {
  return touchAccount(db, host);
}
