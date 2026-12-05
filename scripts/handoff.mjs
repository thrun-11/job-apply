// scripts/handoff.mjs — decide what a captcha wait should do next.
//
// The browser polling is done by the run loop; this module is the pure decision:
// keep waiting, resume because the human solved the challenge, stop because the
// wait expired, or report that the page was lost. Injected time keeps it
// testable.

/** How long a run waits for a human to solve a challenge. */
export const DEFAULT_WAIT_MS = 10 * 60 * 1000;

/** How often the run loop checks whether the challenge is solved. */
export const POLL_INTERVAL_MS = 5000;

function toMillis(value) {
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Evaluate one poll of a paused captcha.
 *
 * @param {{
 *   startedAt: Date|string,
 *   now?: Date|string,
 *   waitMs?: number,
 *   urlChanged?: boolean,
 *   present?: boolean,
 *   submitDisabled?: boolean,
 *   inputFilled?: boolean,
 * }} input
 * @returns {{status: 'waiting'|'solved'|'timeout'|'lost', waitedMs?: number, nextPollMs?: number, message?: string}}
 */
export function evaluateHandoff({
  startedAt,
  now = new Date(),
  waitMs = DEFAULT_WAIT_MS,
  urlChanged = false,
  present = true,
  submitDisabled = true,
  inputFilled = false,
} = {}) {
  const start = toMillis(startedAt);
  const current = toMillis(now);
  if (start === null || current === null) {
    return { status: 'lost', message: 'cannot read the wait clock; resume the job manually' };
  }
  const waitedMs = Math.max(0, current - start);

  if (urlChanged) {
    return {
      status: 'lost',
      waitedMs,
      message: 'the page navigated while waiting; resume will restart the form',
    };
  }

  // A filled captcha input means the human typed the answer. A gone widget with
  // an enabled submit means the challenge completed itself (checkbox/token).
  if (inputFilled || (!present && submitDisabled === false)) {
    return { status: 'solved', waitedMs };
  }

  if (waitedMs >= waitMs) {
    return { status: 'timeout', waitedMs };
  }

  return { status: 'waiting', waitedMs, nextPollMs: POLL_INTERVAL_MS };
}
