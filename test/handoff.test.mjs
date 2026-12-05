// test/handoff.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WAIT_MS, evaluateHandoff } from '../scripts/handoff.mjs';

const start = new Date('2026-12-06T10:00:00Z');
const after = (seconds) => new Date(start.getTime() + seconds * 1000);

test('keeps waiting until the challenge is solved or the wait expires', () => {
  assert.deepEqual(
    evaluateHandoff({ startedAt: start, now: after(30) }),
    { status: 'waiting', waitedMs: 30000, nextPollMs: 5000 },
  );
});

test('a filled captcha input counts as solved', () => {
  const result = evaluateHandoff({ startedAt: start, now: after(20), inputFilled: true });
  assert.equal(result.status, 'solved');
  assert.equal(result.waitedMs, 20000);
});

test('a gone widget with an enabled submit counts as solved', () => {
  const result = evaluateHandoff({
    startedAt: start,
    now: after(15),
    present: false,
    submitDisabled: false,
  });
  assert.equal(result.status, 'solved');
});

test('a gone widget with submit still disabled is not solved', () => {
  const result = evaluateHandoff({
    startedAt: start,
    now: after(15),
    present: false,
    submitDisabled: true,
  });
  assert.equal(result.status, 'waiting');
});

test('times out at the wait window', () => {
  const result = evaluateHandoff({ startedAt: start, now: after(600), waitMs: DEFAULT_WAIT_MS });
  assert.equal(result.status, 'timeout');
  assert.equal(result.waitedMs, 600000);
});

test('a navigation loses the form state', () => {
  const result = evaluateHandoff({ startedAt: start, now: after(10), urlChanged: true });
  assert.equal(result.status, 'lost');
});
