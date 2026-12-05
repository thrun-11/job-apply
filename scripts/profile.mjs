// scripts/profile.mjs — candidate profile shape, validation and file store.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_HOME = process.env.JOBAPPLY_HOME || path.join(os.homedir(), '.jobapply');

/** Default profile file: $JOBAPPLY_HOME/profile.json (or ~/.jobapply/profile.json). */
export function defaultProfilePath() {
  return path.join(DEFAULT_HOME, 'profile.json');
}

/** A blank profile. EEO fields are null, meaning "decline / not set". */
export function emptyProfile() {
  return {
    personal: {
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      address1: '',
      city: '',
      region: '',
      country: '',
      postalCode: '',
      linkedin: '',
      github: '',
      website: '',
      pronouns: '',
    },
    workAuth: {
      authorizedCountries: [],
      needsSponsorship: null,
      citizenship: '',
      visaStatus: '',
      clearance: '',
    },
    logistics: {
      salaryExpectation: '',
      currentSalary: '',
      noticePeriod: '',
      earliestStart: '',
      willingToRelocate: null,
      yearsOfExperience: 0,
    },
    eeo: {
      gender: null,
      hispanic: null,
      race: null,
      veteran: null,
      disability: null,
    },
    preferences: { workplace: 'any', preferredLocation: '' },
    answers: {},
    resume: { doc: {}, variants: {} },
  };
}

function requireString(errors, fieldPath, value) {
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${fieldPath} is required`);
    return false;
  }
  return true;
}

/** Return human-readable errors; an empty array means the profile is valid. */
export function validateProfile(profile) {
  const p = profile ?? {};
  const personal = p.personal ?? {};
  const workAuth = p.workAuth ?? {};
  const logistics = p.logistics ?? {};
  const errors = [];

  requireString(errors, 'personal.firstName', personal.firstName);
  requireString(errors, 'personal.lastName', personal.lastName);
  if (requireString(errors, 'personal.email', personal.email) && !personal.email.includes('@')) {
    errors.push('personal.email is required');
  }
  requireString(errors, 'personal.phone', personal.phone);
  requireString(errors, 'personal.city', personal.city);
  requireString(errors, 'personal.country', personal.country);

  const countries = workAuth.authorizedCountries;
  if (!Array.isArray(countries) || countries.length === 0) {
    errors.push('workAuth.authorizedCountries is required');
  }

  if (typeof workAuth.needsSponsorship !== 'boolean') {
    errors.push('workAuth.needsSponsorship must be true or false');
  }

  requireString(errors, 'logistics.salaryExpectation', logistics.salaryExpectation);
  requireString(errors, 'logistics.noticePeriod', logistics.noticePeriod);
  requireString(errors, 'logistics.earliestStart', logistics.earliestStart);
  if (typeof logistics.willingToRelocate !== 'boolean') {
    errors.push('logistics.willingToRelocate must be true or false');
  }
  const years = logistics.yearsOfExperience;
  if (typeof years !== 'number' || !Number.isFinite(years) || years < 0) {
    errors.push('logistics.yearsOfExperience must be a number');
  }

  return errors;
}

/** Read and parse a profile file. Throws if the file is missing. */
export function loadProfile(profilePath = defaultProfilePath()) {
  return JSON.parse(fs.readFileSync(profilePath, 'utf8'));
}

/** Write a profile as pretty JSON with owner-only (0o600) permissions. */
export function saveProfile(profile, profilePath = defaultProfilePath()) {
  fs.mkdirSync(path.dirname(profilePath), { recursive: true });
  fs.writeFileSync(profilePath, `${JSON.stringify(profile, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(profilePath, 0o600);
}
