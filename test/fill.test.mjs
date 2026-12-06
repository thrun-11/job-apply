// test/fill.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { JSDOM } from 'jsdom';

test('sets text, select, radio and checkbox values with events', () => {
  const dom = new JSDOM(`<input id="a" data-jobapply-id="ja1"><select id="b" data-jobapply-id="ja2"><option>Yes</option><option>No</option></select>
    <input type="radio" name="r" value="y" data-jobapply-group="ja3" data-jobapply-idx="0"><input type="radio" name="r" value="n" data-jobapply-group="ja3" data-jobapply-idx="1">`, { runScripts: 'outside-only' });
  const events = [];
  dom.window.document.getElementById('a').addEventListener('input', () => events.push('input'));
  const code = fs.readFileSync(new URL('../skill/scripts/fill.js', import.meta.url), 'utf8');
  dom.window.__jobapplyAnswers = { ja1: 'Arno', ja2: 'No', ja3: 'y' };
  const out = dom.window.eval(code);
  assert.equal(dom.window.document.getElementById('a').value, 'Arno');
  assert.equal(dom.window.document.getElementById('b').value, 'No');
  assert.equal(dom.window.document.querySelector('[value=y]').checked, true);
  assert.equal(out.find(r => r.id === 'ja1').ok, true);
  assert.deepEqual(events, ['input']);
});

const script = fs.readFileSync(new URL('../skill/scripts/fill.js', import.meta.url), 'utf8');

function fill(html, answers) {
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  dom.window.__jobapplyAnswers = answers;
  // eval() runs inside jsdom's vm realm, so copy the result into this realm
  // before comparing it structurally.
  const results = JSON.parse(JSON.stringify(dom.window.eval(script)));
  return { dom, results };
}

test('text inputs dispatch input, change and blur in order', () => {
  const dom = new JSDOM('<input data-jobapply-id="t">', { runScripts: 'outside-only' });
  const el = dom.window.document.querySelector('input');
  const seen = [];
  for (const type of ['input', 'change', 'blur']) {
    el.addEventListener(type, () => seen.push(type));
  }
  dom.window.__jobapplyAnswers = { t: 'Ada' };
  const results = JSON.parse(JSON.stringify(dom.window.eval(script)));
  assert.equal(el.value, 'Ada');
  assert.deepEqual(seen, ['input', 'change', 'blur']);
  assert.deepEqual(results, [{ id: 't', ok: true }]);
});

test('standalone radios and checkboxes without group tags use data-jobapply-id', () => {
  const { dom, results } = fill([
    '<label><input type="radio" name="solo" value="no" data-jobapply-id="s1"> No</label>',
    '<label><input type="checkbox" value="newsletter" data-jobapply-id="s2"> Subscribe</label>',
    '<label><input type="checkbox" data-jobapply-id="s3"> I agree</label>',
  ].join(''), { s1: 'No', s2: 'newsletter', s3: 'Yes' });

  const doc = dom.window.document;
  assert.equal(doc.querySelector('[data-jobapply-id=s1]').checked, true);
  assert.equal(doc.querySelector('[data-jobapply-id=s2]').checked, true);
  assert.equal(doc.querySelector('[data-jobapply-id=s3]').checked, true);
  assert.ok(results.every(r => r.ok));
});

test('a standalone checkbox is unchecked when the answer is no', () => {
  const { dom, results } = fill(
    '<label><input type="checkbox" checked data-jobapply-id="c"> Receive SMS</label>',
    { c: 'No' },
  );
  assert.equal(dom.window.document.querySelector('input').checked, false);
  assert.equal(results[0].ok, true);
});

test('grouped radios match option text as well as value', () => {
  const { dom } = fill([
    '<label><input type="radio" name="a" value="y" data-jobapply-group="r" data-jobapply-idx="0"> Yes</label>',
    '<label><input type="radio" name="a" value="n" data-jobapply-group="r" data-jobapply-idx="1"> No</label>',
  ].join(''), { r: 'Yes' });
  assert.equal(dom.window.document.querySelector('[value=y]').checked, true);
});

test('numeric answers pick the recorded option index before yes/no synonyms', () => {
  const html = [
    '<label><input type="radio" name="r" value="y" data-jobapply-group="r1" data-jobapply-idx="0"> Yes</label>',
    '<label><input type="radio" name="r" value="n" data-jobapply-group="r1" data-jobapply-idx="1"> No</label>',
  ].join('');

  // "1" is read as "Yes" by jaFillYesNoKind, but the idx-1 radio is No.
  const one = fill(html, { r1: '1' }).dom.window.document;
  assert.equal(one.querySelector('[value=n]').checked, true);
  assert.equal(one.querySelector('[value=y]').checked, false);

  const zero = fill(html, { r1: '0' }).dom.window.document;
  assert.equal(zero.querySelector('[value=y]').checked, true);
  assert.equal(zero.querySelector('[value=n]').checked, false);
});

test('grouped checkboxes accept an array of option texts', () => {
  const { dom, results } = fill([
    '<label><input type="checkbox" value="py" data-jobapply-group="g1" data-jobapply-idx="0"> Python</label>',
    '<label><input type="checkbox" value="js" data-jobapply-group="g1" data-jobapply-idx="1"> JavaScript</label>',
    '<label><input type="checkbox" value="go" data-jobapply-group="g1" data-jobapply-idx="2"> Go</label>',
  ].join(''), { g1: ['Python', 'Go'] });
  const boxes = Array.from(dom.window.document.querySelectorAll('[data-jobapply-group=g1]'));
  assert.deepEqual(boxes.map(b => b.checked), [true, false, true]);
  assert.equal(results[0].ok, true);
});

test('select matches by option value when the text differs', () => {
  const { dom, results } = fill(
    '<select data-jobapply-id="s"><option value="1">Yes</option><option value="0">No</option></select>',
    { s: '0' },
  );
  assert.equal(dom.window.document.querySelector('select').value, '0');
  assert.equal(results[0].ok, true);
});

test('select returns an error when no option matches', () => {
  const { results } = fill(
    '<select data-jobapply-id="sel"><option>Yes</option></select>',
    { sel: 'Maybe' },
  );
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /Maybe/);
});

test('unknown ids are reported and never throw', () => {
  const { results } = fill('<input data-jobapply-id="known">', { missing: 'x' });
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /not found/);
});

test('file inputs are skipped for the separate file_upload step', () => {
  const { dom, results } = fill('<input type="file" data-jobapply-id="cv">', { cv: 'resume.pdf' });
  assert.equal(dom.window.document.querySelector('input').files.length, 0);
  assert.equal(results[0].ok, true);
});

test('fills a control inside an open shadow root by its tagged id', () => {
  const dom = new JSDOM('<div id="host"></div>', { runScripts: 'outside-only' });
  const root = dom.window.document.getElementById('host').attachShadow({ mode: 'open' });
  root.innerHTML = '<input data-jobapply-id="s1">';
  dom.window.__jobapplyAnswers = { s1: 'Ada' };
  const out = JSON.parse(JSON.stringify(dom.window.eval(script)));
  assert.equal(root.querySelector('input').value, 'Ada');
  assert.equal(out.find((r) => r.id === 's1').ok, true);
});
