// scripts/mail.mjs — extract verification codes/links and poll a job mailbox.
// Pure extraction helpers plus a lazy, injectable IMAP adapter. Nothing here
// connects at import time; production credentials come from the environment
// or the private $JOBAPPLY_HOME/env.sh file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CODE_KEYWORDS = /\b(?:code|verification|passcode)\b/i;

const MONTH_NAME =
  '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';

/** Date forms whose numeric parts must never be mistaken for a code. */
const DATE_PATTERNS = [
  // December 4, 2024 / Dec 4th 2024
  new RegExp(`\\b${MONTH_NAME}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, 'gi'),
  // December 2024 / Dec, 2024
  new RegExp(`\\b${MONTH_NAME}\\s*,?\\s*\\d{4}\\b`, 'gi'),
  // 4 December 2024 / 4th Dec, 2024
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH_NAME},?\\s+\\d{4}\\b`, 'gi'),
  // 2024 12 04
  /\b\d{4}\s+\d{1,2}\s+\d{1,2}\b/g,
  // 04 12 2024
  /\b\d{1,2}\s+\d{1,2}\s+\d{4}\b/g,
];

/** Blank out date substrings so their numeric parts cannot be codes. */
function withoutDates(text) {
  let masked = text;
  for (const pattern of DATE_PATTERNS) {
    masked = masked.replace(pattern, (match) => ' '.repeat(match.length));
  }
  return masked;
}

/** Return a 4–8 digit code, preferring one near "code"/"verification". */
export function extractCode(text) {
  if (typeof text !== 'string' || text.length === 0) return null;

  const nearKeyword = new RegExp(`${CODE_KEYWORDS.source}[^0-9]{0,40}(\\d{4,8})(?!\\d)`, 'i');
  const preferred = text.match(nearKeyword);
  if (preferred) return preferred[1];

  // Fallback: a standalone 4–8 digit number that is not part of a date or word.
  const standalone = /(?<![A-Za-z\d\-/.])\d{4,8}(?!\d|[A-Za-z]|[-/.]\d)/g;
  const match = standalone.exec(withoutDates(text));
  return match ? match[0] : null;
}

/** Strip trailing punctuation, dropping a closing bracket only when unbalanced. */
function trimUrlPunctuation(url) {
  let cleaned = url.replace(/[.,;:!?]+$/g, '');
  const pairs = [
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ];

  let changed = true;
  while (changed) {
    changed = false;
    for (const [open, close] of pairs) {
      if (!cleaned.endsWith(close)) continue;
      const opens = cleaned.split(open).length - 1;
      const closes = cleaned.split(close).length - 1;
      if (closes > opens) {
        cleaned = cleaned.slice(0, -1);
        changed = true;
      }
    }
  }
  return cleaned;
}

/** Return the first https link that looks like a verification action. */
export function extractLink(text) {
  if (typeof text !== 'string' || text.length === 0) return null;

  const urls = text.match(/\bhttps:\/\/[^\s<>"']+/gi) ?? [];
  for (const url of urls) {
    const cleaned = trimUrlPunctuation(url);
    if (/verify|confirm|activate/i.test(cleaned)) return cleaned;
  }
  return null;
}

const POLL_INTERVAL_MS = 2000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hintScore(message, hints) {
  const haystack = `${message?.from ?? ''} ${message?.subject ?? ''}`.toLowerCase();
  let score = 0;
  for (const hint of hints ?? []) {
    if (hint && haystack.includes(String(hint).toLowerCase())) score += 1;
  }
  return score;
}

/**
 * Poll an inbox for a verification code or link.
 *
 * `imap` is any object with `search(criteria)` returning message ids and
 * `fetchMessage(id)` returning `{ from, subject, text }`. The search runs with
 * the imapflow v2 query `{ unseen: true, since }`; messages are scored by
 * sender/subject hints and the best match that yields a code or link wins.
 * Returns null on timeout.
 */
export async function fetchVerification({ imap, since, hints = [], timeoutMs = 120000 } = {}) {
  if (!imap || typeof imap.search !== 'function' || typeof imap.fetchMessage !== 'function') {
    throw new TypeError('fetchVerification requires an imap with search and fetchMessage');
  }

  const deadline = Date.now() + Math.max(0, timeoutMs);
  const seen = new Set();

  try {
    for (;;) {
      let ids = [];
      try {
        ids = await imap.search({ unseen: true, since });
      } catch {
        ids = [];
      }

      const candidates = [];
      for (const id of Array.isArray(ids) ? ids : []) {
        if (seen.has(id)) continue;
        let message;
        try {
          message = await imap.fetchMessage(id);
        } catch {
          continue;
        }
        if (!message) continue;

        seen.add(id);
        candidates.push({ message, score: hintScore(message, hints) });
      }

      candidates.sort((a, b) => b.score - a.score);

      for (const { message } of candidates) {
        const code = extractCode(message.text);
        const link = extractLink(message.text);
        if (!code && !link) continue;

        const result = {};
        if (code) result.code = code;
        if (link) result.link = link;
        if (message.subject) result.subject = message.subject;
        return result;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      await sleep(Math.min(POLL_INTERVAL_MS, remaining));
    }
  } finally {
    if (typeof imap.close === 'function') {
      try {
        await imap.close();
      } catch {
        // A close failure must not hide the verification result.
      }
    }
  }
}

/**
 * Parse `export KEY=VALUE` lines from a private env file. Quoted values lose
 * one matching pair of surrounding quotes; everything else is taken as-is.
 */
export function parseEnvFile(text) {
  const values = {};
  for (const line of String(text).split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) continue;
    const [, key, raw] = match;
    let value = raw.trim();
    if (
      value.length >= 2 &&
      (value[0] === "'" || value[0] === '"') &&
      value.at(-1) === value[0]
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

let envLoaded = false;

/**
 * Load `$JOBAPPLY_HOME/env.sh` once, without overriding variables already set
 * in the real environment. The file is optional and expected to be private.
 */
function loadJobApplyEnv() {
  if (envLoaded) return;
  envLoaded = true;
  const home = process.env.JOBAPPLY_HOME || path.join(os.homedir(), '.jobapply');
  let text;
  try {
    text = fs.readFileSync(path.join(home, 'env.sh'), 'utf8');
  } catch {
    return;
  }
  for (const [key, value] of Object.entries(parseEnvFile(text))) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/** True for env values that explicitly disable TLS. */
function secureFromEnv(value) {
  if (value === undefined || value === '') return true;
  return /^(1|true|yes)$/i.test(value);
}

/**
 * Build the production IMAP adapter. `imapflow` and `mailparser` are imported
 * on first use, so importing this module (or calling this factory) never opens
 * a connection. Credentials are read from IMAP_HOST, IMAP_PORT, IMAP_SECURE,
 * IMAP_USER and IMAP_PASS and are never logged.
 */
export function createImapClient() {
  loadJobApplyEnv();
  const host = process.env.IMAP_HOST;
  const port = Number(process.env.IMAP_PORT) || 993;
  const secure = secureFromEnv(process.env.IMAP_SECURE);
  const user = process.env.IMAP_USER;
  const pass = process.env.IMAP_PASS;

  if (!host || !user || !pass) {
    throw new Error('IMAP_HOST, IMAP_USER and IMAP_PASS must be set');
  }

  let clientPromise;

  const getClient = () => {
    if (!clientPromise) {
      clientPromise = (async () => {
        const { ImapFlow } = await import('imapflow');
        const client = new ImapFlow({
          host,
          port,
          secure,
          auth: { user, pass },
          logger: false,
        });
        await client.connect();
        return client;
      })();
    }
    return clientPromise;
  };

  const withMailbox = async (fn) => {
    const client = await getClient();
    const lock = await client.getMailboxLock('INBOX');
    try {
      return await fn(client);
    } finally {
      lock.release();
    }
  };

  const close = async () => {
    if (!clientPromise) return;
    let client;
    try {
      client = await clientPromise;
    } catch {
      return;
    }
    if (client && typeof client.logout === 'function' && !client.isClosed) {
      try {
        await client.logout();
      } catch {
        // Best-effort logout; the connection is unusable either way.
      }
    }
  };

  return {
    async search(criteria) {
      return withMailbox(async (client) => {
        const uids = await client.search(criteria, { uid: true });
        return Array.isArray(uids) ? uids : [];
      });
    },

    async fetchMessage(uid) {
      return withMailbox(async (client) => {
        const message = await client.fetchOne(uid, { source: true, envelope: true }, { uid: true });
        if (!message || !message.source) return null;

        const { simpleParser } = await import('mailparser');
        const parsed = await simpleParser(message.source);
        const from = parsed.from?.text ?? parsed.from?.value?.[0]?.address ?? '';

        return {
          subject: parsed.subject ?? '',
          from,
          text: parsed.text ?? '',
        };
      });
    },

    close,
    logout: close,
  };
}
