// scripts/preflight.mjs — the gate that runs before any browser work.
import { getApplication } from './db.mjs';
import { validateProfile } from './profile.mjs';
import { findDuplicate, bumpCompanyCount } from './queue.mjs';
import { SUPPORTED_ATS } from './ats.mjs';

/** Statuses that count against the daily and per-company caps. */
const ACTIVE_STATUSES = ['QUEUED', 'SENDING', 'SENT', 'SENT_UNCONFIRMED', 'COMPLETED'];
const ACTIVE_SQL = `('${ACTIVE_STATUSES.join("','")}')`;
const TERMINAL_STATUSES = new Set(['FAILED', 'SKIPPED']);

function normalize(value) {
  return String(value ?? '').trim().toLowerCase();
}

/** UTC calendar day (`YYYY-MM-DD`) of a Date or date string. */
function utcDay(date) {
  return new Date(date).toISOString().slice(0, 10);
}

/** Count active applications created on `today` (UTC). */
function countToday(db, today) {
  return db
    .prepare(
      `SELECT COUNT(*) AS n FROM applications
        WHERE substr(created_at, 1, 10) = ?
          AND status IN ${ACTIVE_SQL}`,
    )
    .get(today).n;
}

/**
 * 1 when the stored form of `app` is itself one of bumpCompanyCount's rows,
 * so the caller can subtract it. bumpCompanyCount counts today's rows whose
 * status is not FAILED/SKIPPED, and it already handles company normalization.
 */
function selfCompanyCount(db, app) {
  if (!app?.id) return 0;
  const stored = getApplication(db, app.id);
  if (!stored) return 0;
  if (stored.createdAt.slice(0, 10) !== utcDay(new Date())) return 0;
  if (TERMINAL_STATUSES.has(stored.status)) return 0;
  if (normalize(stored.company) !== normalize(app.company)) return 0;
  return 1;
}

/**
 * Decide whether an application may proceed to browser work.
 *
 * Order: profile validation -> supported ATS -> duplicate -> daily cap ->
 * company cap. Returns `{ok: true}` or `{ok: false, code, message}` where code
 * is one of UNSUPPORTED_ATS | ALREADY_APPLIED | DAILY_CAP | COMPANY_CAP |
 * MISSING_PROFILE.
 */
export function preflight({ app, db, profile, caps = {}, now = new Date() } = {}) {
  const dailyCap = caps.daily ?? 10;
  const companyCap = caps.perCompany ?? 2;

  const errors = validateProfile(profile);
  if (errors.length > 0) {
    return {
      ok: false,
      code: 'MISSING_PROFILE',
      message: `profile is incomplete: ${errors.join('; ')}`,
    };
  }

  const ats = normalize(app?.ats);
  if (!SUPPORTED_ATS.includes(ats)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_ATS',
      message: `ATS "${app?.ats ?? 'unknown'}" is not supported; supported: ${SUPPORTED_ATS.join(', ')}`,
    };
  }

  const duplicate = findDuplicate(db, {
    canonicalUrl: app?.canonicalUrl,
    company: app?.company,
    title: app?.title,
  });
  if (duplicate && duplicate.id !== app?.id) {
    return {
      ok: false,
      code: 'ALREADY_APPLIED',
      message: `already applied: duplicate of application ${duplicate.id} (${duplicate.company}: ${duplicate.title})`,
    };
  }

  const today = utcDay(now);

  let dailyCount = countToday(db, today);
  if (app?.id) {
    const stored = getApplication(db, app.id);
    if (stored && stored.createdAt.slice(0, 10) === today && ACTIVE_STATUSES.includes(stored.status)) {
      dailyCount -= 1;
    }
  }
  if (dailyCount >= dailyCap) {
    return {
      ok: false,
      code: 'DAILY_CAP',
      message: `daily cap reached: ${dailyCount} of ${dailyCap} applications today`,
    };
  }

  const companyCount = Math.max(0, bumpCompanyCount(db, app?.company) - selfCompanyCount(db, app));
  if (companyCount >= companyCap) {
    return {
      ok: false,
      code: 'COMPANY_CAP',
      message: `company cap reached for ${app?.company}: ${companyCount} of ${companyCap} applications today`,
    };
  }

  return { ok: true };
}
