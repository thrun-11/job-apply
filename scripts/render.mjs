// scripts/render.mjs — render a tailored resume or cover letter to PDF with
// the locally installed Google Chrome. No Playwright, no Puppeteer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES = path.join(HERE, '..', 'templates');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
/** Kill a print job that hangs instead of leaving the run loop blocked. */
const CHROME_TIMEOUT_MS = 60_000;

/** Path to the Chrome executable used for print jobs. */
export function chromePath() {
  return CHROME;
}

/** Escape a value for safe insertion into HTML text or an attribute. */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Escape and preserve line breaks. */
function text(value) {
  return escapeHtml(String(value ?? '').trim()).replace(/\r?\n/g, '<br>');
}

/** Trimmed, non-empty string list. */
function strings(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item ?? '').trim()).filter(Boolean);
}

/** A titled section, or nothing when it has no content. */
function section(title, inner) {
  if (!inner) return '';
  return `<section><h2>${escapeHtml(title)}</h2>${inner}</section>`;
}

/** "start – end", dropping whichever side is missing. */
function dateRange(start, end) {
  return [start, end]
    .map((part) => escapeHtml(String(part ?? '').trim()))
    .filter(Boolean)
    .join(' – ');
}

function summarySection(summary) {
  const body = text(summary);
  return section('Summary', body ? `<p>${body}</p>` : '');
}

function experienceSection(experience) {
  const entries = (Array.isArray(experience) ? experience : [])
    .filter((job) => job && typeof job === 'object')
    .map((job) => {
      const title = text(job.title);
      const company = text(job.company);
      const dates = dateRange(job.start, job.end);
      const head = `<div class="entry-head"><span class="entry-title">${title}</span>${
        dates ? `<span class="entry-dates">${dates}</span>` : ''
      }</div>`;
      const sub = company ? `<div class="entry-sub">${company}</div>` : '';
      const bullets = strings(job.bullets);
      const list = bullets.length ? `<ul>${bullets.map((bullet) => `<li>${text(bullet)}</li>`).join('')}</ul>` : '';
      if (!head && !sub && !list) return '';
      return `<div class="entry">${head}${sub}${list}</div>`;
    })
    .join('');
  return section('Experience', entries);
}

function educationSection(education) {
  const entries = (Array.isArray(education) ? education : [])
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const degree = text(item.degree);
      const school = text(item.school);
      const dates = dateRange(null, item.end);
      const title = degree || school;
      const sub = degree && school ? `<div class="entry-sub">${school}</div>` : '';
      if (!title && !dates && !sub) return '';
      return `<div class="entry"><div class="entry-head"><span class="entry-title">${title}</span>${
        dates ? `<span class="entry-dates">${dates}</span>` : ''
      }</div>${sub}</div>`;
    })
    .join('');
  return section('Education', entries);
}

function skillsSection(skills) {
  const list = strings(skills);
  return section('Skills', list.length ? `<p class="skills">${list.map(escapeHtml).join(' · ')}</p>` : '');
}

/**
 * Fill the resume template from the resume shape:
 * `{personal:{firstName,lastName,email,phone,city,country}, summary,
 *   experience:[{company,title,start,end,bullets[]}],
 *   education:[{school,degree,end}], skills:string[]}`.
 * Every field is HTML-escaped; `templatePath` overrides the bundled template.
 */
export function resumeHtml(resume = {}, { templatePath } = {}) {
  const template = fs.readFileSync(templatePath || path.join(TEMPLATES, 'resume.html'), 'utf8');
  const personal = (resume && resume.personal) || {};
  const name = [personal.firstName, personal.lastName]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ');
  const contact = [personal.email, personal.phone, personal.city, personal.country]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .map(escapeHtml)
    .join(' · ');

  const values = {
    name: escapeHtml(name),
    contact,
    summary: summarySection(resume?.summary),
    experience: experienceSection(resume?.experience),
    education: educationSection(resume?.education),
    skills: skillsSection(resume?.skills),
  };

  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? '');
}

/** Run Chrome, resolve when it exits successfully, and time out a hung job. */
function runChrome(args, { timeoutMs = CHROME_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(chromePath(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;

    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // The process may already be gone.
      }
      finish(new Error(`Chrome timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (code === 0) finish();
      else finish(new Error(`Chrome exited with code ${code}: ${stderr.trim()}`));
    });
  });
}

/** Wait briefly for Chrome to flush the PDF to disk. */
async function waitForFile(file) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (fs.existsSync(file) && fs.statSync(file).size > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Chrome did not write ${file}`);
}

/**
 * Write `html` next to `outPath`, print it with headless Chrome (isolated
 * profile, no header/footer), remove the temporary HTML, and resolve the PDF
 * path. US Letter sizing comes from the template's `@page` rule.
 */
export async function renderPdf(html, outPath) {
  const pdfPath = path.resolve(outPath);
  fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
  // A stale PDF must never satisfy waitForFile when this print fails.
  fs.rmSync(pdfPath, { force: true });
  const htmlPath = `${pdfPath}.html`;
  fs.writeFileSync(htmlPath, String(html ?? ''));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ja-chrome-'));

  try {
    await runChrome([
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--no-pdf-header-footer',
      `--user-data-dir=${userDataDir}`,
      `--print-to-pdf=${pdfPath}`,
      pathToFileURL(htmlPath).href,
    ]);
    await waitForFile(pdfPath);
    return pdfPath;
  } finally {
    fs.rmSync(htmlPath, { force: true });
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

/**
 * Render plain text (cover letter body) through `templates/cover.html`.
 * Blank lines separate paragraphs; single newlines become line breaks.
 */
export async function renderTextPdf(title, text_, outPath) {
  const template = fs.readFileSync(path.join(TEMPLATES, 'cover.html'), 'utf8');
  const body = String(text_ ?? '')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${text(paragraph)}</p>`)
    .join('\n');
  const html = template
    .replace(/\{\{title\}\}/g, () => escapeHtml(title))
    .replace(/\{\{body\}\}/g, () => body);
  return renderPdf(html, outPath);
}
