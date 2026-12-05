# Captcha handoff — design

Date: 2026-12-06
Status: approved direction (approach A + B, 10-minute wait with push)

## Intent

Boards that challenge automated access are currently parked and abandoned. The
user is present and willing to solve the challenge; the skill should make that
interaction take seconds, then finish the application itself. It must never
solve, OCR, outsource, or token-inject a captcha.

## Goals

- Detect a captcha before the application is filled or submitted.
- Fill everything else first, so the human only solves the challenge.
- Notify the user, keep the tab and form state, and resume on the same page.
- Learn which hosts challenge, and surface that friction when queueing.
- Never submit without a solved challenge; never reload a solved page.

## Non-goals

- Automated captcha solving, third-party solving services, OCR, or token
  reuse. These are bot-detection bypass and are excluded.
- Solving SMS or phone verification; the human still enters those codes.
- Keeping a run alive forever: the wait is bounded.

## Status model

`PAUSED` is new and distinct from `PARKED`.

| Status | Meaning |
|---|---|
| `PAUSED` | Waiting on a human challenge in the open tab. Resumable. |
| `PARKED` | Blocked on a profile fact, unsupported flow, or a lost page. Requires a decision, not just a solved challenge. |

`PAUSED` rows are listed by `queue list --status PAUSED` and appear in `parked`
because they carry a `parkedReason`. They do not count against the daily cap
(no submit happened).

## Detection

Three signals, in order:

1. **Text** — existing `CAPTCHA_PATTERN` in `classify.mjs`
   (reCAPTCHA, hCaptcha, Turnstile, "verify you are human").
2. **Field** — an extracted control whose label matches `/captcha/`
   (Keka renders a plain text input).
3. **Widget** — a DOM check in a new `skill/scripts/challenge.js`:
   iframes or elements for reCAPTCHA/hCaptcha/Turnstile, a visible
   `[data-sitekey]`, and whether the submit control is disabled.

`challenge.js` returns:

```json
{ "present": true, "kind": "field|widget|botwall", "inputId": "ja20", "submitDisabled": true }
```

`decision` in `flow.mjs` gains `action: "captcha"` carrying `kind` and, for a
field, `inputId`.

## Handoff flow

1. After extraction, before filling: if a challenge is present, note it and
   **continue filling the rest of the form**.
2. Before submit, re-check. If still present:
   - `record --status PAUSED --parked-reason "captcha: solve it in Chrome; resuming automatically"`
   - notify (see below)
   - log `captcha_detected` in `runs`
3. Poll every 5 seconds for up to 10 minutes:
   - the captcha input's value is non-empty and stable for 2 seconds, or
   - the widget is gone and the submit control is enabled.
   Also verify the URL has not changed. A navigation means the state is lost.
4. On solved:
   - `record --status SENDING`
   - log `captcha_solved` with the wait in seconds and update host stats
   - continue on the same page: re-extract, autofill check, then submit
5. On timeout:
   - leave `PAUSED`
   - notify once more
   - continue with the next queued job; do not hold the batch

The run never reloads the page while waiting: a reload regenerates the challenge
and discards the filled form.

## Resume

`node scripts/cli.mjs resume <appId>`:

- rejects anything not `PAUSED`
- sets `SENDING` and prints the recorded URL
- does not re-run queue preflight (the slot is already reserved; no submit
  happened)

If the tab still shows the form, continue from the current page. If it was
closed or navigated, re-open `canonicalUrl` and restart the fill; the challenge
reappears and the handoff runs again.

## Board memory

New table `host_stats`:

```sql
host TEXT PRIMARY KEY,
captcha_seen INTEGER NOT NULL DEFAULT 0,
captcha_passed INTEGER NOT NULL DEFAULT 0,
last_seen_at TEXT,
avg_wait_seconds REAL
```

- On detection: `captcha_seen += 1`, `last_seen_at = now`.
- On solve: `captcha_passed += 1`, update the rolling average wait.
- `node scripts/cli.mjs hosts list` prints the table.
- The queue step in `SKILL.md` reads it and warns before enqueueing:
  `identixweb.keka.com — captcha seen 1/1; expect a handoff`.

## Notification

Use the host's push notification when available; otherwise print one line and a
terminal bell. Content is minimal: "A job application needs a captcha solved in
Chrome." No candidate details leave the machine.

## Failure modes

| Event | Handling |
|---|---|
| Tab closed or reloaded while paused | Resume restarts the form; the challenge regenerates. |
| Challenge solved, but a validation error appears | Normal `errors` path: one repair pass, then `FAILED`. |
| Challenge solved, submit stays disabled for another reason | Re-extract, fill the named fields, re-check, then submit. |
| Multiple challenges on one page | One handoff; wait until every widget is gone. |
| Wait times out | Row stays `PAUSED`; batch continues. |
| Human solves but does not submit within the wait | The agent submits once, normally. |

## Testing

- `classifyChallenge` unit tests for text, field label, and null cases.
- `challenge.js` tested in jsdom against fixture markup (widget present/absent).
- `handoff.mjs` decision tests with an injected clock: wait, solved, timeout.
- `resume` CLI tests: only `PAUSED` accepted, `SENDING` written, no preflight.
- `host_stats` upsert and rolling average.
- `status` counts include `PAUSED`.

## Decisions taken

- Wait 10 minutes, poll every 5 seconds.
- Same-page resume; reload only when the tab is gone.
- Continue the batch after a timeout; leave the row `PAUSED`.
- Push notification if available, terminal line otherwise.
- Captcha-labelled text fields count as challenges, even when the page never
  says "captcha".
