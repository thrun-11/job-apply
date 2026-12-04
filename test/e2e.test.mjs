// test/e2e.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';
import { answerFields } from '../scripts/answers.mjs';
import { emptyProfile } from '../scripts/profile.mjs';

function js(file, window) {
  return window.eval(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
}

test('extract → answer → fill on a Greenhouse fixture', () => {
  const dom = new JSDOM(fs.readFileSync(new URL('./fixtures/greenhouse.html', import.meta.url), 'utf8'), { runScripts: 'outside-only' });
  const fields = js('../skill/scripts/extract.js', dom.window);
  const p = emptyProfile();
  Object.assign(p.personal, { firstName:'Arno', lastName:'Dorian', email:'jobs@arno.dev', phone:'+9190', city:'Chennai', country:'IN' });
  Object.assign(p.logistics, { salaryExpectation:'1', noticePeriod:'1', earliestStart:'2026-01-01', willingToRelocate:true, yearsOfExperience:3 });
  p.workAuth.authorizedCountries = ['IN'];
  p.workAuth.needsSponsorship = false;
  const answers = answerFields(fields, { profile: p, job: { title:'AI Engineer', company:'Acme', location:'Chennai', description:'' } });
  const map = Object.fromEntries(answers.filter(a => a.value != null).map(a => [a.id, a.value]));
  dom.window.__jobapplyAnswers = map;
  js('../skill/scripts/fill.js', dom.window);
  assert.equal(dom.window.document.getElementById('first').value, 'Arno');
  assert.equal(dom.window.document.getElementById('email').value, 'jobs@arno.dev');
  assert.equal(dom.window.document.querySelector('[name=auth][value=yes]').checked, true);
});
