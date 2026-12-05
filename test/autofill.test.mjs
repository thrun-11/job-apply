// test/autofill.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAutofill, hasCurrentRole, valuesMatch } from '../scripts/autofill.mjs';

const fields = [
  { id: 'name', label: 'Full name', kind: 'text' },
  { id: 'email', label: 'Email', kind: 'email' },
  { id: 'phone', label: 'Phone', kind: 'text' },
  { id: 'location', label: 'Current location', kind: 'text' },
  { id: 'company', label: 'Current company', kind: 'text' },
  { id: 'linkedin', label: 'LinkedIn URL', kind: 'text' },
  { id: 'resume', label: 'Resume/CV', kind: 'file' },
  { id: 'notice', label: 'What is your notice period?', kind: 'textarea' },
];

const answers = {
  name: 'Tharun SM',
  email: 'tharun.114412@gmail.com',
  phone: '+918056069260',
  location: 'Chennai',
  linkedin: 'https://www.linkedin.com/in/tharun2896/',
  resume: 'resume.pdf',
  notice: 'Immediate',
};

const profileWithoutCurrentRole = {
  resume: { doc: { experience: [{ company: 'Old Co', title: 'Engineer', end: 'Sep 2026' }] } },
};

test('accepts formatting differences the parser introduces', () => {
  const values = {
    name: '  Tharun   SM ',
    email: 'THARUN.114412@gmail.com',
    phone: '+91 80560 69260',
    location: 'Chennai, Tamil Nadu, IND',
    linkedin: 'https://www.linkedin.com/in/tharun2896',
    resume: 'C:\\fakepath\\resume.pdf',
    notice: 'immediate',
  };
  assert.deepEqual(
    checkAutofill({ fields, answers, values, profile: profileWithoutCurrentRole }),
    { ok: true, checked: fields.length, issues: [], refill: {} },
  );
});

test('flags the country-only location clobber and asks for the real city', () => {
  const result = checkAutofill({
    fields,
    answers,
    values: { ...answers, location: 'IND' },
    profile: profileWithoutCurrentRole,
  });
  assert.equal(result.ok, false);
  assert.equal(result.issues[0].kind, 'changed');
  assert.equal(result.issues[0].id, 'location');
  assert.equal(result.refill.location, 'Chennai');
});

test('flags a changed email or phone and refills the intended value', () => {
  const result = checkAutofill({
    fields,
    answers,
    values: { ...answers, email: 'other@example.com', phone: '+1 555 0100' },
    profile: profileWithoutCurrentRole,
  });
  const ids = result.issues.map((issue) => issue.id).sort();
  assert.deepEqual(ids, ['email', 'phone']);
  assert.equal(result.refill.email, answers.email);
  assert.equal(result.refill.phone, answers.phone);
});

test('clears a current employer the parser invented when no role is current', () => {
  const result = checkAutofill({
    fields,
    answers,
    values: { ...answers, company: 'TIC GLobal Services' },
    profile: profileWithoutCurrentRole,
  });
  assert.equal(result.ok, false);
  assert.equal(result.issues[0].kind, 'invented_current_employment');
  assert.equal(result.refill.company, '');
});

test('leaves current employment alone when a role really is current', () => {
  const profile = {
    resume: { doc: { experience: [{ company: 'Now Co', title: 'Engineer', end: 'Present' }] } },
  };
  assert.equal(hasCurrentRole(profile), true);
  const result = checkAutofill({
    fields,
    answers,
    values: { ...answers, company: 'Now Co' },
    profile,
  });
  assert.equal(result.ok, true);
});

test('flags a required answer the parser emptied', () => {
  const result = checkAutofill({
    fields,
    answers,
    values: { ...answers, notice: '' },
    profile: profileWithoutCurrentRole,
  });
  assert.equal(result.ok, false);
  assert.equal(result.issues[0].kind, 'missing');
  assert.equal(result.refill.notice, 'Immediate');
});

test('compares only the basename of an uploaded file', () => {
  assert.equal(valuesMatch({ kind: 'file' }, 'resume.pdf', 'C:\\fakepath\\resume.pdf'), true);
  assert.equal(valuesMatch({ kind: 'file' }, 'resume.pdf', 'C:\\fakepath\\other.pdf'), false);
});
