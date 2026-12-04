// scripts/tailor.mjs — tailoring prompt, fabrication guardrails and review diff.
//
// Tailoring may reword the summary and a handful of bullets, but it must never
// invent credentials. buildTailorPrompt states the rules to the model and
// validateTailored enforces them by comparing credential multisets; diffLines
// feeds the review digest.

/** Job descriptions are truncated to this many characters in the prompt. */
const JD_LIMIT = 7000;

/**
 * Build the prompt Claude uses to tailor a resume to one job.
 *
 * Includes the job description (truncated to 7000 characters), the resume JSON,
 * and explicit no-fabrication rules. The caller is expected to parse the reply
 * as JSON and then run it through validateTailored.
 */
export function buildTailorPrompt({ job = {}, profile = {} } = {}) {
  const description = String(job?.description ?? '');
  const jd = description.length > JD_LIMIT ? description.slice(0, JD_LIMIT) : description;
  const resume = JSON.stringify(profile ?? {}, null, 2);

  return [
    `Tailor this resume for the job "${job?.title ?? 'Unknown role'}" at "${job?.company ?? 'Unknown company'}".`,
    '',
    'Rules:',
    '- Keep every employer, title, date, degree and metric exactly as given.',
    '- Rewrite the summary and at most 4 bullets, using keywords from the job description.',
    '- Output JSON only: one JSON object with the same shape as the resume below.',
    '- Never add employers, titles, dates, degrees or metrics that are not in the resume.',
    '- Never remove or rename an employer, title, date or degree.',
    '',
    'Job description:',
    '"""',
    jd,
    '"""',
    '',
    'Resume JSON:',
    '```json',
    resume,
    '```',
    '',
    'Reply with the rewritten resume JSON only.',
  ].join('\n');
}

/** Experience/education objects, ignoring anything malformed. */
function entries(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => item && typeof item === 'object');
}

/** Count how many times each key occurs in `items`. */
function countBy(items, keyOf) {
  const counts = new Map();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Stable `company|title|start|end` key for one experience entry. */
function experienceKey(entry) {
  return [entry.company, entry.title, entry.start, entry.end]
    .map((value) => String(value ?? '').trim())
    .join('|');
}

/** Stable `school|degree` key for one education entry. */
function educationKey(entry) {
  return [entry.school, entry.degree]
    .map((value) => String(value ?? '').trim())
    .join('|');
}

/** Keys present more often in `after` than in `before`, in after order. */
function extraKeys(before, after) {
  const extra = [];
  for (const [key, count] of after) {
    for (let i = 0; i < count - (before.get(key) ?? 0); i += 1) extra.push(key);
  }
  return extra;
}

/** Keys present more often in `before` than in `after`, in before order. */
function missingKeys(before, after) {
  const missing = [];
  for (const [key, count] of before) {
    for (let i = 0; i < count - (after.get(key) ?? 0); i += 1) missing.push(key);
  }
  return missing;
}

/**
 * Reject a tailored resume whose credentials changed.
 *
 * Compares the multiset of `company|title|start|end` experience entries and
 * `school|degree` education entries against the original. Returns human-readable
 * errors in an order that reports fabricated (added) entries first; an empty
 * array means the tailoring kept every credential.
 */
export function validateTailored(original = {}, tailored = {}) {
  const originalExperience = entries(original?.experience);
  const tailoredExperience = entries(tailored?.experience);
  const originalEducation = entries(original?.education);
  const tailoredEducation = entries(tailored?.education);

  const experienceBefore = countBy(originalExperience, experienceKey);
  const experienceAfter = countBy(tailoredExperience, experienceKey);
  const educationBefore = countBy(originalEducation, educationKey);
  const educationAfter = countBy(tailoredEducation, educationKey);

  const errors = [];

  for (const key of extraKeys(experienceBefore, experienceAfter)) {
    errors.push(`tailored resume adds an employer/title/date entry not in the original: "${key}"`);
  }
  for (const key of missingKeys(experienceBefore, experienceAfter)) {
    errors.push(`tailored resume drops an employer/title/date entry from the original: "${key}"`);
  }
  for (const key of extraKeys(educationBefore, educationAfter)) {
    errors.push(`tailored resume adds a school/degree not in the original: "${key}"`);
  }
  for (const key of missingKeys(educationBefore, educationAfter)) {
    errors.push(`tailored resume drops a school/degree from the original: "${key}"`);
  }

  return errors;
}

/** Non-empty lines, preserving their original text. */
function lines(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
}

/**
 * Order-insensitive line difference for the review digest.
 *
 * Returns the lines only in `after` (`added`) and only in `before` (`removed`).
 * Repeated lines are counted, so a duplicate bullet appears once per extra copy.
 * Empty lines are ignored.
 */
export function diffLines(before, after) {
  const beforeLines = lines(before);
  const afterLines = lines(after);
  const beforeCount = countBy(beforeLines, (line) => line);
  const afterCount = countBy(afterLines, (line) => line);

  const added = [];
  const seenAfter = new Map();
  for (const line of afterLines) {
    const seen = (seenAfter.get(line) ?? 0) + 1;
    seenAfter.set(line, seen);
    if (seen > (beforeCount.get(line) ?? 0)) added.push(line);
  }

  const removed = [];
  const seenBefore = new Map();
  for (const line of beforeLines) {
    const seen = (seenBefore.get(line) ?? 0) + 1;
    seenBefore.set(line, seen);
    if (seen > (afterCount.get(line) ?? 0)) removed.push(line);
  }

  return { added, removed };
}
