# Generic ATS driver

Greenhouse, Lever and Ashby have note files because their quirks are known.
Everything else — Workday, SuccessFactors, SmartRecruiters, Keka, Zoho Recruit,
UltiRecruit, Recruitee, iCIMS, Taleo, company-built forms — runs through this
same loop. There is no per-board allowlist any more.

## The loop

1. Open `canonicalUrl` and wait 2–3 seconds.
2. Write `$RUN/page-N.json` from the visible text and current URL.
3. Run `flow classify --page ... [--fields ...] [--account-exists]`.
4. Act on the result:
   - `fill` → answer, fill, upload, then look for `Next` / `Continue` /
     `Save and continue`; click it and go to 1.
   - `login` → step 5a in `run-loop.md`.
   - `create_account` → step 5a in `run-loop.md`.
   - `verify_email` → step 5a in `run-loop.md`.
   - `park` → record the row with the exact reason.
5. Stop when a Submit control is present (step 12). Eight next-page clicks
   without a Submit control is a park.

## Account steps

The shared password lives in the Keychain, service `jobapply-employer`, account
set to the profile email. `account status` reports whether it is configured,
whether auto-creation is on, and how many accounts were created today (cap 5).
`account list` shows every host already seen; a host in that list is signed
into, never registered again.

Account creation is a normal page: extract, fill the email and password controls
with `extract.js`/`fill.js`, click the create control once, then handle the
email step. When the board accepts the account, record it:

```bash
node scripts/cli.mjs account record <host> --status created
```

Signing into an existing account is recorded the same way with
`--status existing`.

## Unfamiliar controls

When `extract.js` returns a control that `fill.js` cannot set (Workday's
div-based comboboxes, custom date pickers, drag-and-drop uploads), use the
browser tools directly rather than guessing:

```text
mcp__claude-chrome__read_page: { "filter": "interactive", "tabId": <TAB_ID> }
mcp__claude-chrome__find: { "query": "<the question text>", "tabId": <TAB_ID> }
mcp__claude-chrome__form_input: { "ref": "<ref>", "value": "<answer>", "tabId": <TAB_ID> }
```

Re-extract after the interaction: the page usually re-renders and the ids
change. Never type into a control `extract.js` did not return — that is how
honeypots stay empty.

If a custom control cannot be driven at all, park with the field label. A parked
row is better than a wrong value.

## Board notes

- **Workday** (`*.myworkdayjobs.com`, `*.myworkdaysite.com`): the first screen
  is usually `Create Account` or `Sign In`. A `Create Account` form asks for
  email, password, and password confirmation, then a verification code. After
  that the application is 5–8 steps; use `Save and Continue`, never `Submit`
  until the review step. Some tenants disable account creation for external
  candidates and only offer sign-in — park if no create option exists.
- **SuccessFactors** (`*.successfactors.eu`, `career*.sapsf.*`): account
  creation is separate from the application and often requires a password plus
  a security question. A security question with no truthful answer parks.
- **SmartRecruiters** (`jobs.smartrecruiters.com`): some postings allow guest
  apply, others require an account. Follow what the page shows; do not force
  registration when a guest form is present.
- **Keka** (`*.keka.com`): usually a single-page guest form with resume upload.
  A good first target for a new board.
- **Zoho Recruit** (`*.zohorecruit.*`): single-page form, occasionally asks for
  a code.
- **iCIMS / Taleo**: multi-step, account-first, and the most likely to show a
  bot wall. Park on the wall.

## Parks

Every park names the exact page, host, or field:

- `CAPTCHA` — a solvable challenge is a handoff, not a park: fill the rest,
  pause as `PAUSED`, notify, wait up to 10 minutes, resume on the same page
  (run-loop step 12). A hard `BOT_WALL` denial still parks.
- `PHONE_VERIFICATION` — the skill reads email only; verify the phone yourself.
- `SSO_ONLY` — social sign-in cannot be driven; sign in yourself.
- `NO_FORM` — extraction found no controls; inspect the page.
- `CLOSED` — the posting is gone; the user decides whether to remove the row.
- Account cap reached — stop creating accounts for the day; existing accounts
  still work.

Never solve a captcha, spoof a bot check, or create an account on a page whose
terms forbid it. The run parks and the user decides.

## Shadow DOM

Some boards render the whole form inside web components (SmartRecruiters Easy
Apply is one). `extract.js`, `fill.js`, `values.js` and `challenge.js` traverse
open shadow roots, so fields are still found and filled. Two limits:

- The claude-chrome accessibility tree does not expose controls inside shadow
  roots, so `find` sees only the host element. Drive these fields through
  extract/fill, not `form_input`.
- A file input inside a shadow root cannot be reached by `file_upload`, which
  only accepts a real input ref. When a required resume upload is shadow-
  encapsulated, park with the exact reason: the user uploads it manually, or
  the bridge needs deep-DOM file support.
