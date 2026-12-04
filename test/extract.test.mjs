// test/extract.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

function run(html) {
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const code = fs.readFileSync(new URL('../skill/scripts/extract.js', import.meta.url), 'utf8');
  // eval() runs inside jsdom's vm realm, so its arrays and objects carry that
  // realm's prototypes and strict deepEqual would reject them structurally.
  // Copy the result into this realm before comparing.
  return JSON.parse(JSON.stringify(dom.window.eval(code)));
}

test('extracts labels, kinds, required and radio groups; skips honeypots', () => {
  const fields = run(fs.readFileSync(new URL('./fixtures/greenhouse.html', import.meta.url), 'utf8'));
  assert.deepEqual(fields.map(f => f.label), ['First Name', 'Last Name', 'Email', 'Phone', 'Resume/CV', 'Authorized to work in India?']);
  assert.equal(fields[0].required, true);
  assert.equal(fields[4].kind, 'file');
  assert.deepEqual(fields[5].options, ['Yes', 'No']);
});
