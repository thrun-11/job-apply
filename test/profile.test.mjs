// test/profile.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyProfile, validateProfile, saveProfile, loadProfile } from '../scripts/profile.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('rejects a profile without identity or logistics', () => {
  const errors = validateProfile(emptyProfile());
  assert.ok(errors.includes('personal.email is required'));
  assert.ok(errors.includes('logistics.salaryExpectation is required'));
});

test('requires explicit sponsorship and relocation booleans', () => {
  const p = emptyProfile();
  Object.assign(p.personal, { firstName: 'Arno', lastName: 'Dorian', email: 'jobs@arno.dev', phone: '+919000000000', city: 'Chennai', country: 'IN' });
  Object.assign(p.logistics, { salaryExpectation: '2500000 INR', noticePeriod: '30 days', earliestStart: '2026-01-15', yearsOfExperience: 3 });
  p.workAuth.authorizedCountries = ['IN'];
  p.workAuth.needsSponsorship = null;
  p.logistics.willingToRelocate = null;

  const errors = validateProfile(p);
  assert.ok(errors.includes('workAuth.needsSponsorship must be true or false'));
  assert.ok(errors.includes('logistics.willingToRelocate must be true or false'));

  p.workAuth.needsSponsorship = false;
  p.logistics.willingToRelocate = true;
  assert.deepEqual(validateProfile(p), []);
});

test('round-trips a complete profile', () => {
  const p = emptyProfile();
  Object.assign(p.personal, { firstName: 'Arno', lastName: 'Dorian', email: 'jobs@arno.dev', phone: '+919000000000', city: 'Chennai', country: 'IN' });
  Object.assign(p.logistics, { salaryExpectation: '2500000 INR', noticePeriod: '30 days', earliestStart: '2026-01-15', willingToRelocate: true, yearsOfExperience: 3 });
  p.workAuth.authorizedCountries = ['IN'];
  p.workAuth.needsSponsorship = false;
  assert.deepEqual(validateProfile(p), []);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ja-')), 'profile.json');
  saveProfile(p, file);
  assert.equal(loadProfile(file).personal.email, 'jobs@arno.dev');
});
