// scripts/autofill.mjs — verify what a board's resume parser wrote.
//
// Uploading a resume makes some boards (Lever, Workday) parse it and write into
// the form, including fields already answered. This module compares the values
// now in the page with the answers that were meant to be there and returns the
// fields that must be re-applied. Pure logic: no browser, no filesystem.

function normalize(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.,;:]+$/g, '')
    .trim();
}

function digits(value) {
  return String(value ?? '').replace(/\D/g, '');
}

function urlKey(value) {
  try {
    const url = new URL(String(value));
    return `${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return normalize(value);
  }
}

function firstSegment(value) {
  return normalize(String(value).split(',')[0]);
}

function isEmpty(value) {
  return value == null || String(value).trim() === '';
}

/** True when `expected` and the value now in the page agree for this field. */
export function valuesMatch(field, expected, actual) {
  const label = normalize(field?.label);
  const kind = String(field?.kind ?? '').toLowerCase();
  const want = String(expected ?? '');
  const got = String(actual ?? '');

  if (kind === 'file') {
    // Browsers expose only a fake path; compare the basename.
    const basename = got.split(/[\\/]/).pop();
    return !want || basename.toLowerCase() === want.split(/[\\/]/).pop().toLowerCase();
  }

  if (kind === 'email' || /\be ?mail\b/.test(label)) {
    return normalize(want) === normalize(got);
  }

  if (/phone|mobile|contact number/.test(label)) {
    const a = digits(got);
    const e = digits(want);
    return a.length >= 7 && (a === e || a.endsWith(e) || e.endsWith(a));
  }

  if (kind === 'url' || /\burl\b|website|linkedin|github|portfolio/.test(label)) {
    return urlKey(want) === urlKey(got);
  }

  if (/location|city|place/.test(label)) {
    // A country-only value is the classic parser clobber ("IND" for India).
    if (/^[a-z]{2,3}$/.test(normalize(got))) return false;
    return (
      firstSegment(got) === normalize(want)
      || normalize(got) === normalize(want)
      || normalize(got).includes(normalize(want))
    );
  }

  return normalize(want) === normalize(got);
}

/** True when the profile has a role with no end date. */
export function hasCurrentRole(profile) {
  const entries = [
    profile?.experience,
    profile?.work,
    profile?.resume?.doc?.experience,
    profile?.resume?.doc?.work,
  ].find((list) => Array.isArray(list)) ?? [];
  return entries.some((entry) => {
    const end = normalize(entry?.end);
    return end === '' || /^(present|current|now|ongoing)$/.test(end);
  });
}

/**
 * Compare the page's current values with the intended answers.
 *
 * @param {{
 *   fields: Array<{id:string,label?:string,kind?:string}>,
 *   answers?: Record<string, string|string[]|null>,
 *   values?: Record<string, string>|Array<{id:string,value?:string}>,
 *   profile?: object,
 * }} input
 * @returns {{ok: boolean, checked: number, issues: object[], refill: Record<string,string>}}
 */
export function checkAutofill({ fields = [], answers = {}, values = {}, profile = {} } = {}) {
  const list = Array.isArray(fields) ? fields : [];
  const byId = Array.isArray(values)
    ? Object.fromEntries(values.map((entry) => [entry?.id, entry?.value ?? '']))
    : (values ?? {});
  const currentRole = hasCurrentRole(profile);

  const issues = [];
  const refill = {};

  for (const field of list) {
    const id = field?.id;
    if (!id) continue;

    const label = normalize(field?.label);
    const actual = byId[id];
    const hasExpected = Object.prototype.hasOwnProperty.call(answers, id);
    const expected = hasExpected ? answers[id] : undefined;

    // The parser invented a current employer or title the profile cannot
    // support. Clear it rather than leave a false statement in the form.
    if (
      !currentRole
      && /\bcurrent (?:company|employer|job title|title|position|role)\b/.test(label)
      && !hasExpected
      && !isEmpty(actual)
    ) {
      issues.push({
        id,
        label: field?.label,
        kind: 'invented_current_employment',
        expected: '',
        actual,
      });
      refill[id] = '';
      continue;
    }

    if (!hasExpected || isEmpty(expected)) continue;

    const expectedText = Array.isArray(expected) ? expected.join(', ') : String(expected);
    if (isEmpty(actual)) {
      issues.push({ id, label: field?.label, kind: 'missing', expected: expectedText, actual: '' });
      refill[id] = expectedText;
      continue;
    }

    if (!valuesMatch(field, expectedText, actual)) {
      issues.push({
        id,
        label: field?.label,
        kind: 'changed',
        expected: expectedText,
        actual,
      });
      refill[id] = expectedText;
    }
  }

  return { ok: issues.length === 0, checked: list.length, issues, refill };
}
