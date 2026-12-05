// scripts/classify.mjs — safety classifiers for the application run loop.
// Pure text/URL logic: no browser, no filesystem, no network.

/**
 * Phrases that identify a bot wall (DataDome, Cloudflare, PerimeterX, Akamai).
 * Checked before captcha because challenge pages often also mention a captcha.
 */
const BOTWALL_PATTERNS = [
  /datadome/i,
  /captcha-delivery/i,
  /please enable (?:js|javascript) and (?:disable|cookies)/i,
  /checking your browser/i,
  /attention required/i,
  /just a moment\.\.\./i,
  /\bcf-chl\b/i,
  /__cf_chl/i,
  /\bcloudflare\b/i,
  /\bperimeterx\b/i,
  /\bpx-captcha\b/i,
  /access to this page has been denied/i,
  /\bakamai\b/i,
  /reference #\d+/i,
  /\bbot manager\b/i,
];

/** Challenge markers for captcha walls. */
const CAPTCHA_PATTERN = /\brecaptcha\b|\bhcaptcha\b|\bturnstile\b|\bcaptcha\b|verify (?:that )?you are (?:a )?human/i;

/**
 * Text that means the posting can no longer be applied to. The 404 and
 * expired signals require surrounding context: a bare "404" (a street number,
 * or "HTTP 404" in a software job description) and a bare "expired" (an
 * expired cart or session on a login page) are not evidence that the posting
 * is closed.
 */
const CLOSED_PATTERNS = [
  /\b404\s*(?:error|not found)\b|\b(?:page|error)\s*404\b|\bpage not found\b/i,
  /no longer available/i,
  /no longer accepting/i,
  /position (?:has been )?filled/i,
  /(?:job|posting|listing|position|role|application)[^.]{0,60}\bexpired\b/i,
  /applications? (?:are |is )?closed/i,
  /this job has been closed/i,
  /job (?:is )?no longer (?:open|posted)/i,
];

/** Sign-in phrases that mark a login wall when no password field is visible. */
const AUTH_PATTERNS = [
  /\b(?:sign[- ]?in|log[- ]?in|login)\b/i,
  /\bpassword\b/i,
  /forgot (?:your )?password/i,
  /continue with google/i,
  /create an (?:account|profile)/i,
];

/** Page segments that name a listing or home page rather than a job posting. */
const LISTING_SEGMENTS = new Set(['search', 'jobs', 'job', 'careers', 'career', 'openings', 'positions']);

/** Lowercased pathname of `url`, or null when the URL cannot be parsed. */
function pathOf(url) {
  try {
    return new URL(url).pathname.replace(/\/+$/, '') || '/';
  } catch {
    return null;
  }
}

/** True when the path looks like a search or home page (a redirect target). */
function isSearchOrHomeUrl(url) {
  const path = pathOf(url);
  if (path === null) return false;
  if (path === '/') return true;

  const segments = path.split('/').filter(Boolean).map((segment) => segment.toLowerCase());
  if (segments.length === 0) return true;

  const last = segments[segments.length - 1];
  if (last === 'search') return true;
  return segments.length === 1 && LISTING_SEGMENTS.has(last);
}

/** True when the path looks like an individual job posting or its apply page. */
function isJobDetailUrl(url) {
  const path = pathOf(url);
  if (path === null) return false;
  if (/\/apply\b/i.test(path)) return true;

  const segments = path.split('/').filter(Boolean).map((segment) => segment.toLowerCase());
  const jobIndex = segments.findIndex((segment) =>
    ['job', 'jobs', 'position', 'positions', 'opening', 'openings'].includes(segment),
  );
  if (jobIndex === -1) return false;

  const rest = segments.slice(jobIndex + 1);
  return rest.length > 0 && !LISTING_SEGMENTS.has(rest[rest.length - 1]);
}

/** True when `text` matches any pattern in `patterns`. */
function matchesAny(text, patterns) {
  return patterns.some((pattern) => pattern.test(text));
}

/**
 * Classify the page the run loop landed on.
 *
 * Priority: botwall → captcha → closed → auth → form → unknown. Bot walls and
 * captchas win because nothing else on those pages is meaningful; `closed`
 * comes before `auth` so a posting that expired into a login page is still
 * reported as gone.
 *
 * @param {{ text?: string, url?: string, requestedUrl?: string, hasFormFields?: boolean }} input
 * @returns {'closed'|'captcha'|'botwall'|'auth'|'form'|'unknown'}
 */
export function classifyPage({ text = '', url = '', requestedUrl = '', hasFormFields = false } = {}) {
  const body = String(text ?? '');

  if (matchesAny(body, BOTWALL_PATTERNS)) return 'botwall';
  if (CAPTCHA_PATTERN.test(body)) return 'captcha';

  if (matchesAny(body, CLOSED_PATTERNS)) return 'closed';
  // A job URL that redirects to a search or home page means the posting is gone.
  if (requestedUrl && isJobDetailUrl(requestedUrl) && isSearchOrHomeUrl(url)) return 'closed';

  if (matchesAny(body, AUTH_PATTERNS)) return 'auth';
  if (hasFormFields === true) return 'form';

  return 'unknown';
}

/** Text on the final page that says the application was accepted. */
const CONFIRMATION_TEXT_PATTERNS = [
  /thank you for (?:applying|your application)/i,
  /application (?:has been |was )?(?:received|submitted)/i,
  /(?:successfully|your application was) (?:applied|submitted)/i,
  /we(?:'ve| have) received your application/i,
  /your application (?:was|has been) (?:received|submitted)/i,
];

/** Subject lines of an employer's confirmation email. */
const CONFIRMATION_SUBJECT_PATTERNS = [
  /application (?:received|submitted|confirmation)/i,
  /thank you for (?:applying|your application)/i,
  /we(?:'ve| have) received your application/i,
  /your application (?:was|has been) (?:received|submitted)/i,
];

/**
 * Final pathname segments that indicate a confirmation page. The segment must
 * be delimited, so `/confirm-your-email` is a form step, not a confirmation.
 */
const CONFIRMATION_URL_PATTERN = /(?:^|\/)(?:confirm|confirmation|thank-you|thankyou|success)(?:\/|$)/;

/** Lowercased pathname of `url`, or the raw text when it cannot be parsed. */
function urlPath(url) {
  try {
    return new URL(url).pathname.toLowerCase();
  } catch {
    return String(url ?? '').toLowerCase();
  }
}

/** Text that offers account creation rather than sign-in. */
const CREATE_ACCOUNT_PATTERN =
  /\b(?:create (?:an? )?(?:account|profile)|register|sign[ -]?up|new (?:user|candidate) (?:account|registration)|don'?t have an account|need an account)\b/i;

/** Email-verification prompts shown after an account form. */
const VERIFY_EMAIL_PATTERN =
  /\b(?:verify your (?:email|account)|verification code|we (?:sent|emailed) (?:you )?(?:a |an )?(?:code|link|email)|check your (?:email|inbox)|enter the (?:code|verification code)|one[- ]time (?:code|password)|confirm your email)\b/i;

/** Phone/SMS verification cannot be completed by this skill. */
const PHONE_VERIFY_PATTERN =
  /\b(?:verify your (?:phone|mobile)|sms code|text message code|phone verification|one[- ]time (?:code|password) sent (?:to|via) (?:your )?(?:phone|mobile))\b/i;

/** Social sign-in is not something the skill can drive. */
const SSO_PATTERN =
  /\b(?:continue with (?:google|linkedin|microsoft|apple)|sign in with (?:google|linkedin|microsoft|apple))\b/i;

/** True when a field looks like a password control. */
function isPasswordField(field) {
  const kind = String(field?.kind ?? '').toLowerCase();
  const label = String(field?.label ?? '').toLowerCase();
  return kind === 'password' || /\bpassword\b/.test(label);
}

/**
 * Classify an account-related page from its visible text and extracted fields.
 *
 * Returns one of:
 * - `create_account` — a password control on a page that advertises sign-up or
 *   asks for the password twice.
 * - `login` — a password control on a page that does not advertise sign-up.
 * - `verify_email` — an email-code/link prompt with no password control.
 * - `phone_verify` — SMS/phone verification, which parks.
 * - `sso_only` — social sign-in with no usable form, which parks.
 * - `null` — not an account step.
 *
 * `phone_verify` wins over the others: an SMS step cannot be completed by the
 * mailbox helper, so pretending it is a form would only loop.
 *
 * @param {{ text?: string, fields?: Array<{kind?: string, label?: string}> }} input
 * @returns {'create_account'|'login'|'verify_email'|'phone_verify'|'sso_only'|null}
 */
export function classifyAccountStep({ text = '', fields = [] } = {}) {
  const body = String(text ?? '');
  const list = Array.isArray(fields) ? fields : [];
  const passwords = list.filter(isPasswordField);
  const hasPassword = passwords.length > 0;
  const hasConfirmPassword = passwords.length > 1 || /\bconfirm (?:your )?password\b/i.test(body);

  if (PHONE_VERIFY_PATTERN.test(body)) return 'phone_verify';

  if (hasPassword) {
    if (hasConfirmPassword || CREATE_ACCOUNT_PATTERN.test(body)) return 'create_account';
    return 'login';
  }

  if (VERIFY_EMAIL_PATTERN.test(body)) return 'verify_email';

  if (SSO_PATTERN.test(body) && list.length === 0) return 'sso_only';

  return null;
}

/** Labels that mark a control as a human challenge. */
const CAPTCHA_FIELD_PATTERN = /\bcaptcha\b|\bhuman verification\b|\bare you (?:a )?robot\b/i;

/**
 * Detect a human challenge from the page text and extracted fields.
 *
 * Returns `{kind: 'field', inputId}` for a captcha-labelled control (Keka uses
 * a plain text input), `{kind: 'text'}` when the page says captcha, or null.
 * A DOM widget (reCAPTCHA/hCaptcha/Turnstile) is reported separately by
 * `skill/scripts/challenge.js` and passed to `flow` as `widgetPresent`.
 *
 * @param {{ text?: string, fields?: Array<{id?: string, label?: string}> }} input
 * @returns {{kind: 'field'|'text', inputId: string|null}|null}
 */
export function classifyChallenge({ text = '', fields = [] } = {}) {
  const list = Array.isArray(fields) ? fields : [];
  const field = list.find((entry) => CAPTCHA_FIELD_PATTERN.test(String(entry?.label ?? '')));
  if (field) return { kind: 'field', inputId: field.id ?? null };
  if (CAPTCHA_PATTERN.test(String(text ?? ''))) return { kind: 'text', inputId: null };
  return null;
}

/**
 * Classify whether a submit actually went through.
 *
 * Visible errors mean the form rejected the submission, so they win over
 * everything else. Confirmation requires positive evidence — matching page
 * text, a confirmation URL, or a confirmation email subject. Anything
 * inconclusive is `unconfirmed`, the safe default: never claim an application
 * was sent on a guess.
 *
 * @param {{ pageText?: string, url?: string, emailSubject?: string|null, visibleErrors?: string[] }} input
 * @returns {'confirmed'|'unconfirmed'|'errors'}
 */
export function classifySubmission({ pageText = '', url = '', emailSubject = null, visibleErrors = [] } = {}) {
  if (Array.isArray(visibleErrors) && visibleErrors.length > 0) return 'errors';

  const body = String(pageText ?? '');
  if (matchesAny(body, CONFIRMATION_TEXT_PATTERNS)) return 'confirmed';
  if (CONFIRMATION_URL_PATTERN.test(urlPath(url))) return 'confirmed';

  const subject = String(emailSubject ?? '');
  if (subject && matchesAny(subject, CONFIRMATION_SUBJECT_PATTERNS)) return 'confirmed';

  return 'unconfirmed';
}
