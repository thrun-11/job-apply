import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractCode, extractLink, fetchVerification, parseEnvFile } from '../scripts/mail.mjs';

test('extracts codes and links from verification emails', () => {
  assert.equal(extractCode('Your security code is 482913. It expires in 10 minutes.'), '482913');
  assert.equal(extractCode('Reference 2024-05-01, no code'), null);
  assert.equal(extractLink('Verify: https://acme.workday.com/verify?t=abc'), 'https://acme.workday.com/verify?t=abc');
});

test('does not treat month-name or space-separated dates as codes', () => {
  assert.equal(extractCode('We received your application on December 4, 2024.'), null);
  assert.equal(extractCode('Thanks for applying on 2024 12 04.'), null);
});

test('only returns https links and preserves balanced parentheses', () => {
  assert.equal(extractLink('Verify: http://acme.workday.com/verify?t=abc'), null);
  assert.equal(
    extractLink('Activate: https://acme.workday.com/confirm?token=(abc)'),
    'https://acme.workday.com/confirm?token=(abc)',
  );
  assert.equal(
    extractLink('Confirm: https://acme.workday.com/confirm?token=(abc).'),
    'https://acme.workday.com/confirm?token=(abc)',
  );
  assert.equal(extractLink('(https://acme.workday.com/verify?t=abc)'), 'https://acme.workday.com/verify?t=abc');
});

test('returns null when the inbox has nothing within the timeout', async () => {
  const imap = { search: async () => [], fetchMessage: async () => null };
  assert.equal(await fetchVerification({ imap, since: new Date(), hints: ['greenhouse'], timeoutMs: 50 }), null);
});

test('parses export lines from the private env file', () => {
  const parsed = parseEnvFile([
    '# comment',
    'export IMAP_HOST=imap.gmail.com',
    "export IMAP_PASS='abcu eoqi glbx vczd'",
    'IMAP_PORT=993',
    '  export IMAP_SECURE="true"  ',
    'not an assignment',
  ].join('\n'));
  assert.deepEqual(parsed, {
    IMAP_HOST: 'imap.gmail.com',
    IMAP_PASS: 'abcu eoqi glbx vczd',
    IMAP_PORT: '993',
    IMAP_SECURE: 'true',
  });
});

test('searches unseen mail since the given date with an imapflow v2 query object', async () => {
  let criteria;
  const imap = {
    search: async (query) => {
      criteria = query;
      return [];
    },
    fetchMessage: async () => null,
  };
  const since = new Date('2026-12-01T00:00:00Z');
  await fetchVerification({ imap, since, timeoutMs: 10 });
  assert.deepEqual(criteria, { unseen: true, since });
});

test('closes the imap adapter after a successful fetch', async () => {
  let closes = 0;
  const imap = {
    search: async () => [1],
    fetchMessage: async () => ({
      from: 'no-reply@greenhouse.io',
      subject: 'Verify your application',
      text: 'Your verification code is 123456.',
    }),
    close: async () => {
      closes += 1;
    },
  };

  assert.deepEqual(
    await fetchVerification({ imap, since: new Date(), hints: ['greenhouse'], timeoutMs: 100 }),
    { code: '123456', subject: 'Verify your application' },
  );
  assert.equal(closes, 1);
});

test('closes the imap adapter after a timeout', async () => {
  let closes = 0;
  const imap = {
    search: async () => [],
    fetchMessage: async () => null,
    close: async () => {
      closes += 1;
    },
  };

  assert.equal(await fetchVerification({ imap, since: new Date(), timeoutMs: 20 }), null);
  assert.equal(closes, 1);
});

test('prefers the message matching the sender/subject hints', async () => {
  const messages = {
    1: { from: 'digest@example.com', subject: 'Weekly newsletter', text: 'Use code 111111 for a discount.' },
    2: {
      from: 'no-reply@greenhouse.io',
      subject: 'Verify your application',
      text: 'Your verification code is 90210.',
    },
  };
  const imap = {
    search: async () => [1, 2],
    fetchMessage: async (id) => messages[id],
  };

  assert.deepEqual(
    await fetchVerification({ imap, since: new Date(), hints: ['greenhouse'], timeoutMs: 100 }),
    { code: '90210', subject: 'Verify your application' },
  );
});
