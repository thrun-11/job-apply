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
