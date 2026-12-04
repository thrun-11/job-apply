import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resumeHtml, renderPdf, chromePath } from '../scripts/render.mjs';

const resume = {
  personal: { firstName: 'Arno', lastName: 'Dorian', email: 'jobs@arno.dev', phone: '+9190', city: 'Chennai', country: 'IN' },
  summary: 'AI engineer',
  experience: [{ company: 'Acme', title: 'AI Engineer', start: '2023-01', end: 'Present', bullets: ['Built agents'] }],
  education: [{ school: 'IIT', degree: 'B.Tech', end: '2022' }],
  skills: ['Python', 'TypeScript'],
};

test('renders a resume PDF', async (t) => {
  if (!fs.existsSync(chromePath())) {
    t.skip('Google Chrome is not installed');
    return;
  }
  const html = resumeHtml(resume);
  assert.match(html, /Arno Dorian/);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ja-')), 'resume.pdf');
  // A stale output file must not be mistaken for this render's PDF.
  fs.writeFileSync(out, 'stale bytes');
  await renderPdf(html, out);
  assert.equal(fs.readFileSync(out).subarray(0, 5).toString(), '%PDF-');
});
