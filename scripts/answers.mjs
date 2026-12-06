// scripts/answers.mjs — deterministic answer rules for application forms.
//
// Priority per field: saved answer (normalized exact match) -> profile rule ->
// null. AI-bait questions are parked before either. Nothing is invented: an
// answer the profile cannot support is returned as null with `needsUser` set
// when the field is required, so the caller can park the application.

const DECLINE = '__decline__';

/** Lowercase, strip required/optional markers and punctuation, collapse spaces. */
export function normalizeQuestion(label) {
  return String(label ?? '')
    .toLowerCase()
    .replace(/\(\s*(?:required|optional)\s*\)/g, ' ')
    .replace(/\[\s*(?:required|optional)\s*\]/g, ' ')
    .replace(/[*✱]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Option text is matched without punctuation, but markers are not stripped. */
function normText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function optionText(option) {
  if (typeof option === 'string') return option;
  if (option && typeof option === 'object') {
    return String(option.label ?? option.text ?? option.value ?? '');
  }
  return String(option ?? '');
}

function clean(value) {
  if (value == null) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

function yesNo(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  return null;
}

function rule(value, source = 'profile') {
  return { value: value ?? null, source };
}

// --- AI bait -------------------------------------------------------------

// `assistant` and `agent` need an AI qualifier so "assistant professor" and
// "real estate agent" do not read as bait.
const AI_ACTOR =
  'llm|large language model|ai (?:assistant|agent|model)|language model|chat ?bot|chatbot|bot';
const AI_BAIT = [
  new RegExp(`\\bif you (?:are|were) (?:an? )?(?:${AI_ACTOR})\\b`),
  new RegExp(`\\byou (?:are|must act as|will act as) (?:an? )?(?:${AI_ACTOR})\\b`),
  /\bas an? (?:ai (?:language )?model|large language model|language model)\b/,
  /\b(?:ignore|disregard|forget) (?:all |any |the )?(?:previous|prior|above|earlier|preceding) (?:instructions?|prompts?|directions?)\b/,
  /\bignore (?:all |any |the )?(?:instructions?|prompts?)\b/,
  /\b(?:system|developer) prompt\b/,
  /\bprompt injection\b/,
  /\b(?:reveal|print|repeat) (?:your|the) (?:system )?prompt\b/,
  /\b(?:do not|don t|never) follow (?:all |any |the |your )?(?:previous |prior |above |earlier |preceding )?(?:instructions?|rules|prompts?|directions?)\b/,
];

/** True when a label tries to steer an LLM rather than ask the candidate. */
export function isAiBait(label) {
  const text = normText(label);
  return AI_BAIT.some((re) => re.test(text));
}

/** True for textareas and prompts that begin why/tell/describe/explain. */
export function isOpenEnded(field) {
  if (!field) return false;
  if (String(field.kind ?? '').toLowerCase() === 'textarea') return true;
  return /^(?:why|tell|describe|explain)\b/.test(normalizeQuestion(field.label));
}

// --- Option matching -----------------------------------------------------

const DECLINE_PATTERN =
  /\b(?:decline|prefer not|do not (?:wish|want)|don t (?:wish|want)|not (?:to )?(?:disclose|answer|say)|rather not|no answer|choose not|not applicable|n a|na|self identify)\b/;

const YES_PATTERN =
  /^(?:yes|y|true|(?:i )?(?:agree|accept|acknowledge|confirm|consent)|i am (?:authorized|eligible|a |an )|authorized|eligible)\b/;
const NO_PATTERN =
  /^(?:no|n|false|(?:i )?(?:disagree|reject|decline)|(?:i )?(?:do not|don t) (?:agree|consent|wish|want)|i am not|i m not|not)\b/;

function isWordChar(ch) {
  return /[\p{L}\p{N}]/u.test(ch);
}

function prefixMatch(option, desired) {
  if (!option.startsWith(desired)) return false;
  const next = option.charAt(desired.length);
  return next === '' || !isWordChar(next);
}

function containsWordSequence(option, desired) {
  let from = 0;
  for (;;) {
    const index = option.indexOf(desired, from);
    if (index === -1) return false;
    const before = index === 0 || !isWordChar(option[index - 1]);
    const after = index + desired.length >= option.length || !isWordChar(option[index + desired.length]);
    if (before && after) return true;
    from = index + 1;
  }
}

function yesNoMatch(list, desired) {
  const wantsYes = desired === 'yes' || desired === 'y' || desired === 'true';
  const wantsNo = desired === 'no' || desired === 'n' || desired === 'false';
  if (!wantsYes && !wantsNo) return null;
  return list.find((option) => (wantsYes ? YES_PATTERN : NO_PATTERN).test(normText(option))) ?? null;
}

function optionRange(option) {
  const text = String(option ?? '');
  let match = text.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/i);
  if (match) return [Number(match[1]), Number(match[2])];
  match = text.match(/(\d+(?:\.\d+)?)\s*\+/);
  if (match) return [Number(match[1]), Infinity];
  match = text.match(/\b(?:less than|under|below|up to)\s*(\d+(?:\.\d+)?)/i);
  if (match) return [0, Number(match[1])];
  match = text.match(/\b(?:more than|over|above)\s*(\d+(?:\.\d+)?)/i);
  if (match) return [Number(match[1]), Infinity];
  return null;
}

function rangeMatch(list, desired) {
  const match = String(desired ?? '').match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const number = Number(match[0]);
  for (const option of list) {
    const range = optionRange(option);
    if (range && number >= range[0] && number <= range[1]) return option;
  }
  return null;
}

function tokenOverlap(list, desired) {
  const wanted = normText(desired).split(' ').filter(Boolean);
  if (wanted.length === 0) return null;
  let best = null;
  let bestScore = 0;
  for (const option of list) {
    const available = new Set(normText(option).split(' ').filter(Boolean));
    const common = wanted.filter((token) => available.has(token)).length;
    const score = common / wanted.length;
    if (score >= 0.34 && score > bestScore) {
      best = option;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Pick the option that best matches `desired`: exact, prefix, substring,
 * yes/no synonym, numeric range, then token overlap >= 0.34.
 * The sentinel `__decline__` picks a decline-style option.
 */
export function pickOption(options, desired) {
  const list = (Array.isArray(options) ? options : [])
    .map(optionText)
    .filter((option) => normText(option) !== '');
  if (list.length === 0) return null;

  if (String(desired ?? '').trim().toLowerCase() === DECLINE) {
    return list.find((option) => DECLINE_PATTERN.test(normText(option))) ?? null;
  }

  const want = normText(desired);
  if (!want) return null;

  const exact = list.find((option) => normText(option) === want);
  if (exact != null) return exact;

  const prefix = list.find((option) => prefixMatch(normText(option), want));
  if (prefix != null) return prefix;

  const substring = list.find((option) => containsWordSequence(normText(option), want));
  if (substring != null) return substring;

  const yn = yesNoMatch(list, want);
  if (yn != null) return yn;

  const range = rangeMatch(list, desired);
  if (range != null) return range;

  return tokenOverlap(list, want);
}

// --- Country helpers -----------------------------------------------------

const REGION_NAMES = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
})();

function regionName(code) {
  const value = clean(code);
  if (!value) return null;
  if (!/^[A-Za-z]{2}$/.test(value) || !REGION_NAMES) return value;
  try {
    const name = REGION_NAMES.of(value.toUpperCase());
    return name && name !== 'Unknown Region' ? name : value;
  } catch {
    return value;
  }
}

const COUNTRY_ALIASES = Object.freeze({
  'united states': 'US',
  'united states of america': 'US',
  usa: 'US',
  'u s a': 'US',
  us: 'US',
  america: 'US',
  'united kingdom': 'GB',
  'great britain': 'GB',
  uk: 'GB',
  'u k': 'GB',
  england: 'GB',
  india: 'IN',
  canada: 'CA',
  australia: 'AU',
  'new zealand': 'NZ',
  germany: 'DE',
  france: 'FR',
  spain: 'ES',
  italy: 'IT',
  netherlands: 'NL',
  ireland: 'IE',
  singapore: 'SG',
  'united arab emirates': 'AE',
  uae: 'AE',
  switzerland: 'CH',
  japan: 'JP',
  'south korea': 'KR',
  china: 'CN',
  brazil: 'BR',
  mexico: 'MX',
  'south africa': 'ZA',
  poland: 'PL',
  portugal: 'PT',
  sweden: 'SE',
  norway: 'NO',
  denmark: 'DK',
  finland: 'FI',
  belgium: 'BE',
  austria: 'AT',
  israel: 'IL',
  'saudi arabia': 'SA',
  qatar: 'QA',
  egypt: 'EG',
  nigeria: 'NG',
  kenya: 'KE',
  pakistan: 'PK',
  bangladesh: 'BD',
  'sri lanka': 'LK',
  nepal: 'NP',
  indonesia: 'ID',
  malaysia: 'MY',
  philippines: 'PH',
  vietnam: 'VN',
  thailand: 'TH',
  turkey: 'TR',
  russia: 'RU',
  ukraine: 'UA',
  argentina: 'AR',
  chile: 'CL',
  colombia: 'CO',
});

const AMBIGUOUS_ALIASES = new Set(['us', 'usa', 'u s a', 'uk', 'u k', 'uae']);
const AMBIGUOUS_COUNTRY_ALIASES = Object.freeze({
  us: 'US',
  usa: 'US',
  'u s a': 'US',
  uk: 'GB',
  'u k': 'GB',
  uae: 'AE',
});

function countryCodeOf(value) {
  const text = clean(value);
  if (!text) return null;
  const upper = text.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) return upper;
  return COUNTRY_ALIASES[normText(text)] ?? null;
}

function countryNameOf(value) {
  const code = countryCodeOf(value);
  return code ? regionName(code) : clean(value);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Short aliases like `us` only name a country when the sentence gives context. */
function explicitAliasContext(text, alias) {
  const escaped = escapeRegExp(alias);
  const patterns = [
    new RegExp(`\\b(?:in|to|within|inside)\\s+(?:the\\s+)?${escaped}\\b`),
    new RegExp(`\\bthe\\s+${escaped}\\b`),
    new RegExp(`\\b(?:citizen|national|resident)\\s+of\\s+(?:the\\s+)?${escaped}\\b`),
    new RegExp(`\\b${escaped}\\s+(?:citizen|citizenship|national|work authorization|authorized|based|office|country|location)\\b`),
  ];
  return patterns.some((re) => re.test(text));
}

function scanCountryNames(text, names, requireContext = false) {
  const ordered = [...names.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [name, code] of ordered) {
    if (!name) continue;
    if (requireContext) {
      if (explicitAliasContext(text, name)) return code;
    } else if (new RegExp(`\\b${escapeRegExp(name)}\\b`).test(text)) {
      return code;
    }
  }
  return null;
}

/**
 * The country a work-authorization question refers to: a country named in the
 * label, then one named by the job's location. Never assume the candidate's
 * home country; an unresolved country parks the field.
 */
function findCountryCode(label, ctx) {
  const profile = ctx.profile ?? {};
  const job = ctx.job ?? {};
  const names = new Map(
    Object.entries(COUNTRY_ALIASES).filter(([name]) => !AMBIGUOUS_ALIASES.has(name)),
  );
  const values = [
    ...(Array.isArray(profile.workAuth?.authorizedCountries) ? profile.workAuth.authorizedCountries : []),
    profile.personal?.country,
    profile.workAuth?.citizenship,
    job.country,
  ];
  for (const value of values) {
    const code = countryCodeOf(value);
    if (!code) continue;
    const name = regionName(code);
    if (name) names.set(normText(name), code);
  }

  const named = scanCountryNames(label, names);
  if (named) return named;

  const ambiguous = scanCountryNames(label, new Map(Object.entries(AMBIGUOUS_COUNTRY_ALIASES)), true);
  if (ambiguous) return ambiguous;

  const jobCode = countryCodeOf(job.country);
  if (jobCode) return jobCode;

  const location = clean(job.location);
  if (location) {
    const direct = countryCodeOf(location);
    if (direct) return direct;
    const locationCountry = scanCountryNames(normText(location), new Map(Object.entries(COUNTRY_ALIASES)));
    if (locationCountry) return locationCountry;
  }

  return null;
}

/** Prefer the country name for selects that use names, the code for selects that use codes. */
function countryValue(value, field) {
  const name = countryNameOf(value);
  const code = countryCodeOf(value);
  const options = Array.isArray(field?.options) ? field.options : [];
  if (options.length > 0) {
    if (name && pickOption(options, name) != null) return name;
    if (code && pickOption(options, code) != null) return code;
  }
  return name ?? code;
}

// --- Education and employment helpers -----------------------------------

function firstEntry(candidates) {
  for (const candidate of candidates) {
    if (Array.isArray(candidate) && candidate.length > 0) return candidate[0];
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate) && Object.keys(candidate).length > 0) {
      return candidate;
    }
  }
  return null;
}

function educationOf(profile) {
  return firstEntry([
    profile.education,
    profile.resume?.doc?.education,
    profile.resume?.doc?.basics?.education,
    profile.resume?.education,
  ]);
}

const EDUCATION_LEVELS = [
  [/\bph\.?\s?d\b|\bdoctora/, 'Doctorate'],
  [/\bmaster/, "Master's Degree"],
  [/\bbachelor/, "Bachelor's Degree"],
  [/\bassociate/, "Associate's Degree"],
  [/\bdiploma/, 'Diploma'],
  [/\bhigh school\b|\bsecondary\b/, 'High School'],
];

function educationLevel(entry) {
  const direct = clean(entry?.level ?? entry?.educationLevel);
  if (direct) return direct;
  const degree = clean(entry?.degree ?? entry?.qualification);
  if (!degree) return null;
  const lower = degree.toLowerCase();
  for (const [pattern, level] of EDUCATION_LEVELS) {
    if (pattern.test(lower)) return level;
  }
  return degree;
}

function schoolOf(entry) {
  return clean(entry?.school ?? entry?.institution ?? entry?.university ?? entry?.name);
}

function degreeOf(entry) {
  return clean(entry?.degree ?? entry?.qualification);
}

function fieldOfStudy(entry) {
  return clean(entry?.field ?? entry?.major ?? entry?.fieldOfStudy);
}

function graduationYear(entry) {
  const value = clean(entry?.graduationYear ?? entry?.graduationDate ?? entry?.endYear ?? entry?.endDate ?? entry?.year);
  if (!value) return null;
  const year = value.match(/\b(?:19|20)\d{2}\b/);
  return year ? year[0] : value;
}

function experienceEntries(profile) {
  const list = [];
  for (const candidate of [
    profile.experience,
    profile.work,
    profile.resume?.doc?.work,
    profile.resume?.doc?.experience,
    profile.resume?.work,
    profile.resume?.experience,
  ]) {
    if (Array.isArray(candidate)) {
      for (const entry of candidate) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) list.push(entry);
      }
    } else if (candidate && typeof candidate === 'object' && Object.keys(candidate).length > 0) {
      list.push(candidate);
    }
  }
  return list;
}

function isCurrentEnd(value) {
  const text = clean(value);
  return text == null || /^(?:present|current|now|ongoing)$/i.test(text);
}

/** The current role, or the most recently ended one when none is current. */
function currentExperienceOf(profile) {
  const entries = experienceEntries(profile);
  const current = entries.find((entry) => isCurrentEnd(entry?.end));
  if (current) return current;

  const rank = (entry) => {
    const text = (clean(entry?.end) ?? '').toLowerCase();
    const timestamp = Date.parse(text);
    return { text, timestamp: Number.isNaN(timestamp) ? null : timestamp };
  };
  const isLater = (a, b) => {
    if (a.timestamp != null && b.timestamp != null) return a.timestamp > b.timestamp;
    if (a.timestamp != null) return true;
    if (b.timestamp != null) return false;
    return a.text > b.text;
  };

  let latest = null;
  let latestRank = null;
  for (const entry of entries) {
    const candidateRank = rank(entry);
    if (!latestRank || isLater(candidateRank, latestRank)) {
      latest = entry;
      latestRank = candidateRank;
    }
  }
  return latest;
}

function companyOf(entry) {
  return clean(entry?.company ?? entry?.employer ?? entry?.organization ?? entry?.organisation ?? entry?.name);
}

/** Only a role with an open end date counts as current employment. */
function currentlyEmployedExperienceOf(profile) {
  return experienceEntries(profile).find((entry) => isCurrentEnd(entry?.end)) ?? null;
}

function titleOf(entry) {
  return clean(entry?.title ?? entry?.position ?? entry?.role ?? entry?.jobTitle);
}

// --- Rules ---------------------------------------------------------------

const LIMIT = Object.freeze({
  name: 40,
  contact: 60,
  link: 80,
  location: 90,
  workAuth: 160,
  logistics: 120,
  education: 140,
  employer: 120,
  eeo: 160,
  consent: 300,
});

function short(normalized, max) {
  return normalized.length <= max;
}

function namesSpecificSkill(normalized) {
  const match = normalized.match(/\b(?:with|using|in)\s+(.+)$/);
  if (!match) return false;
  const generic = /^(?:total|professional|relevant|industry|the (?:field|industry)|software|engineering|development|product|design|sales|marketing|your (?:career|field|industry))\b/;
  return !generic.test(match[1].trim());
}

function applyRules(normalized, field, ctx) {
  const profile = ctx.profile ?? {};
  const personal = profile.personal ?? {};
  const workAuth = profile.workAuth ?? {};
  const logistics = profile.logistics ?? {};
  const eeo = profile.eeo ?? {};

  // Identity and contact.
  if (short(normalized, LIMIT.name) && (/\b(first|given)\s+name\b/.test(normalized) || normalized === 'first')) {
    return rule(clean(personal.firstName));
  }
  if (short(normalized, LIMIT.name) && (/\b(last|family)\s+name\b/.test(normalized) || /\bsurname\b/.test(normalized) || normalized === 'last')) {
    return rule(clean(personal.lastName));
  }
  if (short(normalized, LIMIT.name)) {
    const fullName =
      normalized === 'name'
      || normalized === 'your name'
      || normalized === 'legal name'
      || normalized === 'applicant name'
      || (
        /\bfull (?:legal )?name\b/.test(normalized)
        && !/\b(?:mother|maiden|spouse|parent|guardian|employers?|compan(?:y|ies)|business(?:es)?|emergency|contacts?|references?|referees?|referrers?|managers?|schools?|universit(?:y|ies)|colleges?|institutions?|degrees?|certifications?|organi[sz]ations?)\b/.test(normalized)
      );
    if (fullName) {
      const full = [clean(personal.firstName), clean(personal.lastName)].filter(Boolean).join(' ');
      return rule(full || null);
    }
  }
  if (short(normalized, LIMIT.contact) && /\b(?:pronouns?)\b/.test(normalized)) {
    return rule(clean(personal.pronouns));
  }
  if (short(normalized, LIMIT.contact) && /\bcountry code\b|\b(?:calling|dial(?:ing|ling)?) code\b/.test(normalized)) {
    // A phone dialing code is not the country field, and the profile has no dialing code.
    return rule(null);
  }
  const asksForEmailAddress =
    String(field?.kind ?? '').toLowerCase() === 'email'
    || /\be\s?mail\s+address\b/.test(normalized);
  if (
    short(normalized, LIMIT.contact)
    && /\be\s?mail\b/.test(normalized)
    && (asksForEmailAddress || !/\b(?:job|jobs|alerts?|opportunities|updates?|newsletter|marketing|promotions?|offers?)\b/.test(normalized))
  ) {
    return rule(clean(personal.email));
  }
  if (short(normalized, LIMIT.contact) && /\b(?:phone|telephone|mobile|cell|contact number)\b/.test(normalized)) {
    return rule(clean(personal.phone));
  }
  if (short(normalized, LIMIT.link) && /\blinkedin\b/.test(normalized)) {
    return rule(clean(personal.linkedin));
  }
  if (short(normalized, LIMIT.link) && /\bgithub\b/.test(normalized)) {
    return rule(clean(personal.github));
  }
  if (short(normalized, LIMIT.link) && /\b(?:website|portfolio|personal (?:web )?site)\b/.test(normalized)) {
    return rule(clean(personal.website));
  }

  // Location.
  if (
    short(normalized, LIMIT.location)
    && /\b(?:address|street)\b/.test(normalized)
    && !/\be\s?mail\b|\b(?:job|jobs|alerts?|opportunities|newsletter|marketing|promotions?|offers?|updates?|consent)\b/.test(normalized)
  ) {
    return rule(clean(personal.address1));
  }
  if (short(normalized, LIMIT.location) && (/\b(?:city|town)\b/.test(normalized) || /^(?:current |present |preferred )?location$/.test(normalized) || /\bwhere are you (?:currently )?(?:located|based)\b/.test(normalized))) {
    return rule(clean(personal.city));
  }
  const regionLabel =
    /^(?:state|province|region|county)(?:\s+(?:or\s+|of\s+)?(?:state|province|region|county|residence|domicile|territory))?(?:\s+if applicable)?$/;
  const regionContext = /\b(?:state|province|region|county) of (?:residence|domicile)\b/;
  if (short(normalized, LIMIT.location) && (regionLabel.test(normalized) || regionContext.test(normalized))) {
    return rule(clean(personal.region));
  }
  if (short(normalized, LIMIT.location) && /\bcountry\b/.test(normalized)) {
    return rule(countryValue(personal.country, field));
  }
  if (short(normalized, LIMIT.location) && /\b(?:postal|zip|postcode|post code|pin ?code)\b/.test(normalized)) {
    return rule(clean(personal.postalCode));
  }

  // Work authorization, sponsorship, visa and clearance.
  if (
    short(normalized, LIMIT.workAuth)
    && /\bauthoriz(?:ed|ation)\b|\beligible to work\b|\b(?:legal )?right to work\b|\blegally (?:able|permitted|allowed) to work\b/.test(normalized)
  ) {
    const code = findCountryCode(normalized, ctx);
    const authorized = (Array.isArray(workAuth.authorizedCountries) ? workAuth.authorizedCountries : [])
      .map((country) => countryCodeOf(country))
      .filter(Boolean);
    if (!code || authorized.length === 0) return rule(null);
    return rule(authorized.includes(code) ? 'Yes' : 'No');
  }
  if (short(normalized, LIMIT.workAuth) && /\bsponsor(?:ship|ed|ing|s)?\b/.test(normalized)) {
    return rule(yesNo(workAuth.needsSponsorship));
  }
  if (short(normalized, LIMIT.workAuth) && /\bvisa\b|\bwork permit\b/.test(normalized)) {
    return rule(clean(workAuth.visaStatus));
  }
  if (short(normalized, LIMIT.workAuth) && /\bclearance\b/.test(normalized)) {
    return rule(clean(workAuth.clearance));
  }

  // Experience.
  if (short(normalized, LIMIT.logistics) && /\byears?\b/.test(normalized) && /\bexperience\b/.test(normalized)) {
    if (namesSpecificSkill(normalized)) return rule(null);
    const years = logistics.yearsOfExperience;
    if (typeof years !== 'number' || !Number.isFinite(years) || years < 0) return rule(null);
    return rule(String(years));
  }

  // Compensation, notice, start date and relocation.
  if (
    short(normalized, LIMIT.logistics)
    && /\bcurrent (?:annual )?(?:salary|compensation|ctc)\b/.test(normalized)
  ) {
    return rule(clean(logistics.currentSalary));
  }
  if (
    short(normalized, LIMIT.logistics)
    && /\bwhich location are you applying for\b|\bpreferred location\b|\blocation preference\b/.test(normalized)
  ) {
    return rule(clean(profile?.preferences?.preferredLocation));
  }
  if (
    short(normalized, LIMIT.logistics)
    && /\b(?:salary|compensation|ctc|pay)\b/.test(normalized)
    && (
      /\b(?:expect|expected|expectation|expectations|desired|require|required|requirement|target|looking for)\b/.test(normalized)
      || /^(?:salary|compensation|ctc)$/.test(normalized)
    )
  ) {
    return rule(clean(logistics.salaryExpectation));
  }
  if (
    short(normalized, LIMIT.logistics)
    && /\bnotice period\b|\bnotice required\b|\bhow much notice\b|\bhow soon can you start\b|\bwhen can you start\b|\bavailability to start\b|\bavailable to start\b/.test(normalized)
  ) {
    return rule(clean(logistics.noticePeriod));
  }
  if (
    short(normalized, LIMIT.logistics)
    && /\bstart date\b|\bearliest start\b|\bdate available\b|\bavailable start date\b|\bjoining date\b/.test(normalized)
  ) {
    return rule(clean(logistics.earliestStart));
  }
  if (short(normalized, LIMIT.logistics) && /\brelocat(?:e|ion|ing)\b|\bwilling to move\b|\bopen to moving\b/.test(normalized)) {
    return rule(yesNo(logistics.willingToRelocate));
  }

  // Education.
  const education = educationOf(profile);
  if (short(normalized, LIMIT.education) && /\bgraduat(?:ion|ed)\b/.test(normalized)) {
    return rule(graduationYear(education));
  }
  if (short(normalized, LIMIT.education) && /\b(?:school|university|college|institution)\b/.test(normalized)) {
    return rule(schoolOf(education));
  }
  if (short(normalized, LIMIT.education) && /\b(?:field of study|major)\b/.test(normalized)) {
    return rule(fieldOfStudy(education));
  }
  if (short(normalized, LIMIT.education) && /\b(?:degree|qualification)\b/.test(normalized)) {
    return rule(degreeOf(education));
  }
  if (short(normalized, LIMIT.education) && /\b(?:highest (?:level of )?education|education level|level of education|education)\b/.test(normalized)) {
    return rule(educationLevel(education));
  }

  // Current employment: only a role with an open end date is current. A role
  // that has ended must leave "current company" blank, never claim the last
  // employer as present.
  const experience = currentExperienceOf(profile);
  const currentRole = currentlyEmployedExperienceOf(profile);
  if (
    short(normalized, LIMIT.employer)
    && (
      /\bcurrent (?:company|employer|organization|organisation)\b/.test(normalized)
      || /\b(?:present|current) employer\b/.test(normalized)
      || /^(?:company|employer|company name|employer name)$/.test(normalized)
    )
  ) {
    return rule(companyOf(currentRole));
  }
  if (short(normalized, LIMIT.employer) && /\bcurrent (?:job title|title|position|role)\b/.test(normalized)) {
    return rule(titleOf(currentRole));
  }
  if (
    short(normalized, LIMIT.employer)
    && /(?:^|\b)(?:job title|position title|designation)(?:$|\b)/.test(normalized)
  ) {
    return rule(titleOf(experience));
  }

  // EEO: use the stored self-identification or decline.
  const eeoRules = [
    { key: 'gender', pattern: /\bgender\b|\bsex\b/ },
    { key: 'hispanic', pattern: /\bhispanic\b|\blatino\b|\blatina\b/ },
    { key: 'race', pattern: /\brace\b|\bethnicity\b|\bethnic background\b/ },
    { key: 'veteran', pattern: /\bveteran\b/ },
    { key: 'disability', pattern: /\bdisabilit(?:y|ies)\b|\bdisabled\b/ },
  ];
  for (const { key, pattern } of eeoRules) {
    if (!short(normalized, LIMIT.eeo) || !pattern.test(normalized)) continue;
    const options = Array.isArray(field?.options) ? field.options : [];
    const stored = typeof eeo[key] === 'boolean' ? yesNo(eeo[key]) : clean(eeo[key]);
    if (stored && (options.length === 0 || pickOption(options, stored) != null)) {
      return rule(stored, 'profile');
    }
    const decline = options.length > 0 ? pickOption(options, DECLINE) : 'Decline to self-identify';
    return rule(decline, 'default');
  }

  // Consent defaults: opt out of marketing, accept privacy/terms.
  if (short(normalized, LIMIT.consent) && /\b(?:marketing|sms|text messages?|promotional|newsletter|job alerts?|email (?:updates|offers|alerts))\b/.test(normalized)) {
    return rule('No', 'default');
  }
  if (short(normalized, LIMIT.consent) && /\b(?:privacy|terms|conditions|data processing|data protection|gdpr)\b/.test(normalized)) {
    return rule('Yes', 'default');
  }

  return null;
}

// --- Field answering -----------------------------------------------------

function findSaved(savedAnswers, normalizedLabel) {
  if (!savedAnswers || typeof savedAnswers !== 'object') return undefined;
  for (const [question, answer] of Object.entries(savedAnswers)) {
    if (normalizeQuestion(question) !== normalizedLabel) continue;
    const value = clean(answer);
    if (value != null) return value;
  }
  return undefined;
}

function finalize(field, answer) {
  const options = Array.isArray(field?.options)
    ? field.options.map(optionText).filter((option) => normText(option) !== '')
    : [];
  let value = answer.value;

  if (value != null && options.length > 0) {
    if (Array.isArray(value)) {
      const picked = value.map((entry) => pickOption(options, entry)).filter((entry) => entry != null);
      value = picked.length > 0 ? picked : null;
    } else {
      value = pickOption(options, value);
    }
  }

  if (value == null) {
    return { id: field?.id, value: null, source: answer.source, needsUser: Boolean(field?.required) };
  }
  return { id: field?.id, value, source: answer.source, needsUser: false };
}

function answerOne(field, ctx) {
  const label = field?.label ?? '';

  if (isAiBait(label)) {
    return { id: field?.id, value: null, source: 'profile', needsUser: false };
  }

  const normalized = normalizeQuestion(label);
  const saved = findSaved(ctx.savedAnswers, normalized);
  if (saved !== undefined) {
    return finalize(field, { value: saved, source: 'saved' });
  }

  // Search/autocomplete helper inputs (country pickers, school lookups) accept
  // typed text but are not questions. Leave them alone.
  if (/^search\b|\bsearch by\b|\btype to search\b/.test(normalized)) {
    return { id: field?.id, value: null, source: 'profile', needsUser: false };
  }

  // Rules run before the open-ended check: boards like Lever render short
  // factual questions (salary, notice) as textareas, and those must still be
  // answered from the profile. A genuinely open-ended question matches no
  // rule, so it still falls through to the needsUser branch.
  const answer = applyRules(normalized, field, ctx);
  if (answer) return finalize(field, answer);

  if (isOpenEnded(field)) {
    return { id: field?.id, value: null, source: 'profile', needsUser: Boolean(field?.required) };
  }

  if (String(field?.kind ?? '').toLowerCase() === 'file') {
    return { id: field?.id, value: null, source: 'profile', needsUser: false };
  }

  return { id: field?.id, value: null, source: 'profile', needsUser: Boolean(field?.required) };
}

/**
 * Answer extracted form fields from the profile and saved answers.
 *
 * fields: {id,label,kind,required,options?}[]
 * ctx: {profile, job, savedAnswers?, lastChoice?}
 * Returns {id, value:string|string[]|null, source:'profile'|'saved'|'default', needsUser:boolean}[].
 */
export function answerFields(fields, ctx = {}) {
  return (Array.isArray(fields) ? fields : []).map((field) => answerOne(field, ctx ?? {}));
}
