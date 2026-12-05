# job-apply

A personal Claude Code skill that applies to jobs picked from Tsenta using your
real Chrome. It answers each application form from your profile, tailors the
resume honestly, fills the form, and records what happened — including boards
that require an employer account. Dry-run is the default; nothing is submitted
until you pass `--live`.

There is no Playwright, Puppeteer, headless browser, or background daemon. The
browser is the `claude-chrome` MCP driving your Chrome, and the session must stay
open while the queue runs.

## Requirements

- macOS with Node 22.19.x.
- Google Chrome at `/Applications/Google Chrome.app` (the renderer prints PDFs).
- The `claude-chrome` MCP connected and the ATS hosts allowlisted (below).
- The Tsenta MCP connected for `get-resume-profile`, `get-job-recommendations`,
  and `get-job-details`.
- A mailbox dedicated to job applications, reachable over IMAP.
- A shared employer-account password in the macOS Keychain (see below).

## Install

```bash
npm install
./install.sh
```

`install.sh` checks for Node 22, runs `npm install`, creates
`~/.claude/skills`, and symlinks `job-apply` to this repository's `skill/`
directory. It is safe to rerun. Use `./install.sh --dry` to print the commands
without changing anything.

Restart Claude Code (or run `/skills`) after installing so the `job-apply` skill
is loaded. Set `JOBAPPLY_ROOT` to this repository's absolute path in each
session:

```bash
export JOBAPPLY_ROOT="$HOME/jobapply"
cd "$JOBAPPLY_ROOT"
```

## Setup

Run setup once before queueing anything. The setup flow imports your Tsenta
resume profile (identity, work history, education, skills, work authorization)
through the Tsenta MCP, then records the facts a resume does not contain: salary
expectation, notice period, earliest start date, sponsorship need, willingness
to relocate, EEO self-identification (default: decline), and the application
email address. Sponsorship and relocation are asked explicitly and stored as
booleans; an unset value parks the question rather than answering No. The CLI
validates the resulting JSON and writes it to the profile store.

```bash
node scripts/cli.mjs setup --import profile.json
```

`profile.json` is the profile JSON described in `scripts/profile.mjs`. Setup
validates it and writes `$JOBAPPLY_HOME/profile.json` (default
`~/.jobapply/profile.json`) with owner-only permissions. No job moves to
`QUEUED` until setup succeeds.

State lives under `$JOBAPPLY_HOME`:

- `profile.json` — candidate profile, resume variants, saved answers.
- `queue.db` — applications, runs, settings.

Generated resumes, screenshots, and field snapshots go under this repository's
`artifacts/` directory, because `file_upload` only accepts paths inside the
project.

## Chrome allowlist

Add these hosts to the operator's local `claude-chrome` allowlist:

- `job-boards.greenhouse.io`
- `boards.greenhouse.io`
- `jobs.lever.co`
- `jobs.ashbyhq.com`

The driver is generic, so any board can be added: `*.myworkdayjobs.com`,
`*.myworkdaysite.com`, `*.successfactors.eu`, `career*.sapsf.*`,
`jobs.smartrecruiters.com`, `*.keka.com`, `*.zohorecruit.*`,
`*.recruitee.com`, `*.icims.com`, `*.taleo.net`.

Also add the employer's own domain when a posting embeds the application form on
a custom domain or redirects there. An unallowlisted host parks the application
with the exact host name; allow it and rerun the job. Never work around the
allowlist.

A dedicated Chrome profile is recommended so a run does not collide with normal
browsing.

## Employer accounts

Boards that require an account are driven, not parked. One shared password is
stored in the macOS Keychain under service `jobapply-employer`:

```bash
node scripts/cli.mjs account set-password   # reads the password from stdin
node scripts/cli.mjs account status
```

New accounts are capped at 5 per UTC day and every host is recorded; a host that
already exists is signed into, never registered twice. Phone/SMS verification
and social-only sign-in still park. The password is never written to the
profile, the repository or an artifact.

## Captchas

A solvable challenge is a handoff, not a dead end. The skill fills everything
else, pauses the row as `PAUSED`, notifies you, and waits up to 10 minutes while
you solve it in Chrome. It then resumes on the same page and submits. It never
solves, OCRs or outsources a captcha.

```bash
node scripts/cli.mjs resume <appId>     # after solving, if the run timed out
node scripts/cli.mjs hosts list         # per-board captcha friction
```

## Mailbox environment variables

The mail helper reads these names from the environment, or from
`$JOBAPPLY_HOME/env.sh` (default `~/.jobapply/env.sh`), which the CLI loads on
first use. Keep that file private (`chmod 600`) and never commit its values to
this repository. Variables already set in the environment take precedence.

| Variable | Meaning |
|---|---|
| `IMAP_HOST` | IMAP server host name (required). |
| `IMAP_PORT` | IMAP port; defaults to `993`. |
| `IMAP_SECURE` | `true`/`false` for TLS; defaults to `true`. Set false only for a plain/STARTTLS test server. |
| `IMAP_USER` | Mailbox login (required). |
| `IMAP_PASS` | App password (required). |

Use a dedicated jobs address so verification codes and recruiter replies stay
separate from personal mail. The helper reads only recent messages and never
logs credentials.

## First run

1. Install dependencies and the skill: `npm install && ./install.sh`.
2. Run `node scripts/cli.mjs setup --import profile.json` with a complete profile.
3. Put the five `IMAP_*` variables in `~/.jobapply/env.sh` and confirm the mailbox signs in.
4. Add the allowlist hosts above to `claude-chrome` and connect the browser.
5. Store the shared employer password: `node scripts/cli.mjs account set-password`.
6. Pick one real job from Tsenta, fetch its details, and add it to the queue:

   ```bash
   node scripts/cli.mjs queue add --file jobs.json
   node scripts/cli.mjs preflight <appId>
   ```

7. In Claude Code, ask it to run the queue for that one job. The run loop is
   dry-run by default: it tailors the resume, fills the form, and screenshots the
   result without submitting.
8. Review the answers, sources, and any parked fields. Fix the profile or answer
   library, then rerun. Only pass `--live` once the dry run is correct.

`node scripts/cli.mjs status` counts applications by status, and
`node scripts/cli.mjs parked` lists the rows that need you.

## Tests

```bash
npm test
```

The suite uses `node:test` and jsdom and never touches the network.
`test/render.test.mjs` launches the installed Chrome to print a PDF and skips
that check when Chrome is absent. `test/e2e.test.mjs` runs
extract → answer → fill against the Greenhouse fixture.

## Commands

```text
node scripts/cli.mjs setup --import <profile.json>
node scripts/cli.mjs queue add --file <jobs.json> [--tsenta-applications <file>]
node scripts/cli.mjs queue list [--status S]
node scripts/cli.mjs preflight <appId>
node scripts/cli.mjs answers --app <appId> --fields <fields.json> [--job <job.json>]
node scripts/cli.mjs answers set --question <label> --value <value>
node scripts/cli.mjs answers list
node scripts/cli.mjs render --app <appId> --resume <resume.json> --out <path>
node scripts/cli.mjs mail --since <iso> --hints <csv>
node scripts/cli.mjs record --app <appId> --status <S> [--confirmation <text>] [--parked-reason <text>] [--submit-clicked] [--force]
node scripts/cli.mjs status
node scripts/cli.mjs parked
node scripts/cli.mjs settings set <key> <value>
node scripts/cli.mjs settings get <key>
```

Every command prints one JSON document to stdout. Errors go to stderr and exit
1.

## Safety

- Never invent facts, dates, employers, degrees, metrics, demographic answers, or
  salary numbers. Unknown required fields are parked for you.
- Never submit twice after an ambiguous timeout; the status becomes
  `SENT_UNCONFIRMED` until you confirm by email.
- A visible captcha parks before Submit is clicked.
- Nothing parked is auto-submitted, and `--live` is required for submission.
