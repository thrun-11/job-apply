// test/skill.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../skill/', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');

test('skill frontmatter and command surface exist', () => {
  const skill = read('SKILL.md');
  assert.match(skill, /^---\nname: job-apply/);
  for (const cmd of ['setup', 'queue', 'preflight', 'answers', 'record', 'status', 'parked']) assert.match(skill, new RegExp(cmd));
  for (const f of ['references/run-loop.md','references/answer-policy.md','references/ats-greenhouse.md','references/ats-lever.md','references/ats-ashby.md','scripts/extract.js','scripts/fill.js']) assert.ok(fs.existsSync(new URL(f, root)));
});

test('run loop drives the generic flow and validates every answer', () => {
  const runLoop = read('references/run-loop.md');
  const skill = read('SKILL.md');
  assert.match(runLoop, /flow classify/i);
  assert.match(runLoop, /account record/i);
  assert.match(runLoop, /validate every non-null answer/i);
  assert.doesNotMatch(skill, /job-apply run/);
});

test('run loop verifies page identity and upload file names', () => {
  const runLoop = read('references/run-loop.md');
  assert.match(runLoop, /PAGE_MISMATCH/);
  assert.match(runLoop, /UPLOAD_MISMATCH/);
  assert.match(runLoop, /verify the\s+file name shown is the basename/i);
  assert.match(runLoop, /--status SENDING --submit-clicked/);
  assert.match(runLoop, /SUBMIT_UNCONFIRMED/);
  assert.match(read('SKILL.md'), /`--force` clears the marker/);
});

test('queue and answers playbooks use Tsenta dedupe and the answer library', () => {
  const skill = read('SKILL.md');
  assert.match(skill, /list-applications/);
  assert.match(skill, /--tsenta-applications/);
  assert.match(skill, /answers set --question/);
  assert.match(skill, /needsSponsorship": null/);
  assert.doesNotMatch(skill, /needsSponsorship": false/);
});
