import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractCode, extractLink, fetchVerification } from '../scripts/mail.mjs';

test('extracts codes and links from verification emails', () => {
  assert.equal(extractCode('Your security code is 482913. It expires in 10 minutes.'), '482913');
  assert.equal(extractCode('Reference 2024-05-01, no code'), null);
  assert.equal(extractLink('Verify: https://acme.workday.com/verify?t=abc'), 'https://acme.workday.com/verify?t=abc');
});

test('returns null when the inbox has nothing within the timeout', async () => {
  const imap = { search: async () => [], fetchMessage: async () => null };
  assert.equal(await fetchVerification({ imap, since: new Date(), hints: ['greenhouse'], timeoutMs: 50 }), null);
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
