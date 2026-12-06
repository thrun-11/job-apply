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

test('a lone checkbox uses its own label, not a preceding heading', () => {
  const fields = run('<h3>Preferences</h3><label><input type="checkbox" name="newsletter"> Subscribe</label>');
  assert.deepEqual(fields.map(f => f.label), ['Subscribe']);
  assert.equal(fields[0].kind, 'checkbox');
});

test('a multi-option group uses the container question span before the name', () => {
  const fields = run([
    '<div class="field">',
    '<span class="field-label">Authorized to work in India?</span>',
    '<label><input type="radio" name="auth2" value="yes"> Yes</label>',
    '<label><input type="radio" name="auth2" value="no"> No</label>',
    '</div>',
  ].join(''));
  assert.deepEqual(fields.map(f => f.label), ['Authorized to work in India?']);
  assert.deepEqual(fields[0].options, ['Yes', 'No']);
});

test('extracts controls inside open shadow roots', () => {
  const dom = new JSDOM('<div id="host"></div>', { runScripts: 'outside-only' });
  const root = dom.window.document.getElementById('host').attachShadow({ mode: 'open' });
  root.innerHTML = '<label for="e">Email</label><input id="e" type="email" required>';
  const code = fs.readFileSync(new URL('../skill/scripts/extract.js', import.meta.url), 'utf8');
  const fields = JSON.parse(JSON.stringify(dom.window.eval(code)));
  assert.deepEqual(fields.map((f) => f.label), ['Email']);
  assert.equal(fields[0].kind, 'email');
  assert.equal(fields[0].required, true);
});
