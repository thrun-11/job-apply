// scripts/queue.mjs — enqueue with dedupe, lookup and per-company daily counts.
import { addApplication, getApplication, listApplications } from './db.mjs';

/** Normalize a company or title for comparison. */
function normalize(value) {
  return String(value ?? '').trim().toLowerCase();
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

/**
 * Count today's (UTC) applications to a company, normalized for comparison.
 * FAILED and SKIPPED applications do not count. The caller excludes the
 * application currently being processed; this function takes no app id.
 */
export function bumpCompanyCount(db, company) {
  const companyNorm = normalize(company);
  if (!companyNorm) return 0;

  const today = new Date().toISOString().slice(0, 10);
  const rows = db
    .prepare(
      `SELECT company FROM applications
        WHERE substr(created_at, 1, 10) = ?
          AND status NOT IN ('FAILED', 'SKIPPED')`,
    )
    .all(today);
  return rows.filter((row) => normalize(row.company) === companyNorm).length;
}
