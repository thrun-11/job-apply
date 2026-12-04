// scripts/queue.mjs — enqueue with dedupe, lookup and per-company daily counts.
import { addApplication, getApplication, listApplications } from './db.mjs';
import { canonicalUrl as canonicalize } from './ats.mjs';

/** Normalize a company or title for comparison. */
function normalize(value) {
  return String(value ?? '').trim().toLowerCase();
}

/** UTC calendar day (`YYYY-MM-DD`) of a Date or date string. */
export function utcDay(value = new Date()) {
  return new Date(value).toISOString().slice(0, 10);
}

/**
 * True when an application consumes a cap slot today.
 *
 * A send counts on the day it was sent (`sent_at`), not the day it was queued.
 * A row in `SENDING` reserves a slot for today while the browser work is in
 * flight, so a long batch cannot overrun the cap before its sends are recorded.
 */
export function countsAgainstCap(app, today) {
  if (!app) return false;
  if (app.sentAt && String(app.sentAt).slice(0, 10) === today) return true;
  return app.status === 'SENDING' && String(app.updatedAt ?? '').slice(0, 10) === today;
}

/** Count the cap slots consumed today (sends today plus in-flight rows). */
export function countCapUsageToday(db, { now = new Date() } = {}) {
  const today = utcDay(now);
  return listApplications(db).filter((app) => countsAgainstCap(app, today)).length;
}

/**
 * Find an existing application that duplicates the candidate. A duplicate is an
 * exact canonical URL match, or a (normalized company AND title) match.
 * Returns the stored application, or undefined.
 */
export function findDuplicate(db, { canonicalUrl, company, title } = {}) {
  if (canonicalUrl != null) {
    const row = db.prepare('SELECT id FROM applications WHERE canonical_url = ? LIMIT 1').get(canonicalUrl);
    if (row) return getApplication(db, row.id);
  }

  const companyNorm = normalize(company);
  const titleNorm = normalize(title);
  if (!companyNorm || !titleNorm) return undefined;

  const match = listApplications(db).find(
    (app) => normalize(app.company) === companyNorm && normalize(app.title) === titleNorm,
  );
  return match;
}

/**
 * Enqueue an application unless a duplicate exists.
 * Returns `{app, created}` — `created: false` with the existing row on a duplicate.
 */
export function enqueueApplication(db, input = {}) {
  const existing = findDuplicate(db, input);
  if (existing) return { app: existing, created: false };
  return { app: addApplication(db, input), created: true };
}

/** List applications with the given status. */
export function listByStatus(db, status) {
  return listApplications(db, status);
}

/** Canonical form of a URL for Tsenta dedupe; the raw string when unparsable. */
function urlKey(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  try {
    return canonicalize(text).url;
  } catch {
    return text;
  }
}

/**
 * Find a Tsenta application that already covers this queued job.
 *
 * `entries` is the submitted bucket from Tsenta `list-applications`:
 * `[{company, title, url}]`. A matching canonical URL, or a normalized
 * company+title pair, means the job was already applied to outside this queue.
 */
export function findAppliedMatch(job = {}, entries = []) {
  if (!Array.isArray(entries) || entries.length === 0) return undefined;

  const urls = new Set([urlKey(job.canonicalUrl), urlKey(job.url)].filter(Boolean));
  const companyNorm = normalize(job.company);
  const titleNorm = normalize(job.title);

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const entryUrl = urlKey(entry.url);
    if (entryUrl && urls.has(entryUrl)) return entry;
    if (
      companyNorm
      && titleNorm
      && normalize(entry.company) === companyNorm
      && normalize(entry.title) === titleNorm
    ) {
      return entry;
    }
  }
  return undefined;
}

/**
 * Count today's applications to a company, normalized for comparison.
 *
 * The rule matches preflight and `countCapUsageToday`: sends recorded today,
 * plus rows in flight today. Queued rows from earlier days do not count until
 * they actually send.
 */
export function bumpCompanyCount(db, company, { now = new Date() } = {}) {
  const companyNorm = normalize(company);
  if (!companyNorm) return 0;

  const today = utcDay(now);
  return listApplications(db).filter(
    (app) => countsAgainstCap(app, today) && normalize(app.company) === companyNorm,
  ).length;
}
