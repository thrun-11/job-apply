// scripts/preflight.mjs — the gate that runs before any browser work.
import { getApplication } from './db.mjs';
import { validateProfile } from './profile.mjs';
import {
  findDuplicate,
  bumpCompanyCount,
  countCapUsageToday,
  countsAgainstCap,
  utcDay,
} from './queue.mjs';
import { SUPPORTED_ATS } from './ats.mjs';

/** Statuses where a submit click may already have happened. */
const RESUBMITTABLE_STATUSES = new Set(['QUEUED', 'SENDING']);

function normalize(value) {
  return String(value ?? '').trim().toLowerCase();
}

/**
 * 1 when the stored application is itself one of today's cap rows, so the
 * caller can subtract it from the daily or company count.
 */
function selfCount(stored, today) {
  return stored && countsAgainstCap(stored, today) ? 1 : 0;
}

/**
 * Decide whether an application may proceed to browser work.
 *
 * Order: submit marker -> profile validation -> supported ATS -> duplicate ->
 * daily cap -> company cap. Returns `{ok: true}` or
 * `{ok: false, code, message}` where code is one of SUBMIT_UNCONFIRMED |
 * UNSUPPORTED_ATS | ALREADY_APPLIED | DAILY_CAP | COMPANY_CAP |
 * MISSING_PROFILE.
 */
export function preflight({ app, db, profile, caps = {}, now = new Date() } = {}) {
  const dailyCap = caps.daily ?? 10;
  const companyCap = caps.perCompany ?? 2;

  // A stored marker wins over everything else: clicking Submit again could
  // duplicate an application that may already have gone through.
  const stored = app?.id ? getApplication(db, app.id) : undefined;
  const current = stored ?? app;
  if (current?.submitClicked && RESUBMITTABLE_STATUSES.has(current.status)) {
    return {
      ok: false,
      code: 'SUBMIT_UNCONFIRMED',
      message: `submit was already clicked for this application (status ${current.status}); do not resubmit; confirm by email first`,
    };
  }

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

  const dailyCount = Math.max(0, countCapUsageToday(db, { now }) - selfCount(stored, today));
  if (dailyCount >= dailyCap) {
    return {
      ok: false,
      code: 'DAILY_CAP',
      message: `daily cap reached: ${dailyCount} of ${dailyCap} applications today`,
    };
  }

  let companyCount = bumpCompanyCount(db, app?.company, { now });
  if (stored && selfCount(stored, today) && normalize(stored.company) === normalize(app?.company)) {
    companyCount -= 1;
  }
  companyCount = Math.max(0, companyCount);
  if (companyCount >= companyCap) {
    return {
      ok: false,
      code: 'COMPANY_CAP',
      message: `company cap reached for ${app?.company}: ${companyCount} of ${companyCap} applications today`,
    };
  }

  return { ok: true };
}
