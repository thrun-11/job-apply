// test/tailor.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTailorPrompt, validateTailored, diffLines } from '../scripts/tailor.mjs';

const original = { experience:[{company:'Acme',title:'AI Engineer',start:'2023-01',end:'Present',bullets:['Built agents']}], education:[{school:'IIT',degree:'B.Tech'}] };
const tailored = { experience:[{company:'Acme',title:'AI Engineer',start:'2023-01',end:'Present',bullets:['Built production LLM agents with evals']}], education:[{school:'IIT',degree:'B.Tech'}] };

test('prompt forbids invention and validation catches a new employer', () => {
  assert.match(buildTailorPrompt({ job:{title:'AI Engineer', company:'Beta', description:'LLM agents'}, profile:{} }), /never add/i);
  assert.deepEqual(validateTailored(original, tailored), []);
  assert.match(validateTailored(original, { ...tailored, experience:[...tailored.experience, { company:'Fake', title:'CTO', start:'2020', end:'2021' }] })[0], /employer/i);
});

test('diff reports added and removed bullets', () => {
  const d = diffLines('a\nb', 'a\nc');
  assert.deepEqual(d.added, ['c']); assert.deepEqual(d.removed, ['b']);
});

const credentialResume = () => ({
  personal: { firstName: 'Arno', lastName: 'Dorian', email: 'jobs@arno.dev', phone: '+9190' },
  summary: 'AI engineer',
  experience: [
    { company: 'Acme', title: 'AI Engineer', start: '2023-01', end: 'Present', bullets: ['Built agents for 12 teams'] },
  ],
  education: [{ school: 'IIT', degree: 'B.Tech' }],
  skills: ['Python', 'TypeScript'],
  certifications: ['AWS Solutions Architect'],
});

test('rejects an invented metric in a tailored bullet', () => {
  const original = credentialResume();
  const tailored = credentialResume();
  tailored.experience[0].bullets = ['Built agents for 12 teams and cut latency 40%'];
  assert.match(validateTailored(original, tailored).join('\n'), /metric.*40%/i);
});

test('rejects an added or dropped skill and an added certification', () => {
  const original = credentialResume();
  const withSkill = credentialResume();
  withSkill.skills.push('Rust');
  assert.match(validateTailored(original, withSkill).join('\n'), /adds a skill/i);

  const withoutSkill = credentialResume();
  withoutSkill.skills.pop();
  assert.match(validateTailored(original, withoutSkill).join('\n'), /drops a skill/i);

  const withCert = credentialResume();
  withCert.certifications.push('CKA');
  assert.match(validateTailored(original, withCert).join('\n'), /adds a certification/i);
});

test('rejects a changed personal email, name or phone', () => {
  const original = credentialResume();
  const tailored = credentialResume();
  tailored.personal.email = 'other@example.com';
  assert.match(validateTailored(original, tailored).join('\n'), /changes personal email/i);

  const renamed = credentialResume();
  renamed.personal.lastName = 'Smith';
  assert.match(validateTailored(original, renamed).join('\n'), /changes personal last name/i);

  const rephoned = credentialResume();
  rephoned.personal.phone = '+1000';
  assert.match(validateTailored(original, rephoned).join('\n'), /changes personal phone/i);
});

test('allows a legitimate rephrase that reuses existing numbers and facts', () => {
  const original = credentialResume();
  const tailored = credentialResume();
  tailored.summary = 'Engineer who builds production LLM systems';
  tailored.experience[0].bullets = ['Shipped LLM agents for 12 teams with evals'];
  assert.deepEqual(validateTailored(original, tailored), []);
});
