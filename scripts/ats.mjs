// scripts/ats.mjs — detect which application system a job URL belongs to.
// Pure URL logic: no database, no filesystem, no network.

/**
 * ATSes with a bespoke note file. Other boards are driven by the generic loop
 * in flow.mjs; this list is no longer a gate.
 */
export const SUPPORTED_ATS = ['greenhouse', 'lever', 'ashby'];

/**
 * Host domains per ATS, plus the query parameter used when the ATS form is
 * embedded on a company's own careers page instead of a board URL.
 */
const ATS_MATCHERS = [
  { ats: 'greenhouse', domains: ['greenhouse.io'], embedParams: ['gh_jid'] },
  { ats: 'lever', domains: ['lever.co'], embedParams: ['lever-origin'] },
  { ats: 'ashby', domains: ['ashbyhq.com'], embedParams: ['ashby_jid'] },
  { ats: 'workday', domains: ['myworkdayjobs.com', 'myworkdaysite.com'], embedParams: [] },
  { ats: 'icims', domains: ['icims.com'], embedParams: [] },
  { ats: 'taleo', domains: ['taleo.net'], embedParams: [] },
  { ats: 'smartrecruiters', domains: ['smartrecruiters.com'], embedParams: [] },
];

/** Parse a URL, returning null instead of throwing. */
function parse(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** True when `hostname` is the domain itself or a subdomain of it. */
function matchesDomain(hostname, domain) {
  const host = hostname.toLowerCase();
  return host === domain || host.endsWith(`.${domain}`);
}

/** True when the host belongs to any known ATS. */
function isAtsHost(hostname) {
  return ATS_MATCHERS.some(({ domains }) => domains.some((domain) => matchesDomain(hostname, domain)));
}

/** Return the ATS named by an embedded query parameter, or null. */
function embeddedAts(parsed) {
  for (const { ats, embedParams } of ATS_MATCHERS) {
    for (const param of embedParams) {
      if (parsed.searchParams.has(param)) return ats;
    }
  }
  return null;
}

/** Return the hostname of `url`. Throws on an invalid URL (same as `new URL`). */
export function hostOf(url) {
  return new URL(url).hostname;
}

/**
 * Detect the ATS behind a job URL. Board URLs match by host; forms embedded on
 * a company careers page match by query parameter (`gh_jid`, `ashby_jid`,
 * `lever-origin`). Anything else is `unknown`.
 */
export function detectAts(url) {
  const parsed = parse(url);
  if (!parsed) return 'unknown';

  const hostname = parsed.hostname.toLowerCase();
  for (const { ats, domains } of ATS_MATCHERS) {
    if (domains.some((domain) => matchesDomain(hostname, domain))) return ats;
  }

  return embeddedAts(parsed) ?? 'unknown';
}

/**
 * Canonicalize a job URL. Board URLs are returned unchanged. When the ATS
 * appears only as an embedded query parameter on a non-ATS host, the input URL
 * is returned with `needsResolve: true` instead of guessing a board URL.
 */
export function canonicalUrl(url) {
  const ats = detectAts(url);
  const parsed = parse(url);

  if (ats !== 'unknown' && parsed && !isAtsHost(parsed.hostname)) {
    return { ats, url, needsResolve: true };
  }

  return { ats, url };
}
