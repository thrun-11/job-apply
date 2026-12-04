# Ashby

## URL shapes

| Page | Shape |
|---|---|
| Posting | `https://jobs.ashbyhq.com/<org>/<job_uuid>` |
| Application | `https://jobs.ashbyhq.com/<org>/<job_uuid>/application` |
| Embedded form | any employer URL with `?ashby_jid=<job_uuid>` |
| Embedded iframe src | `https://jobs.ashbyhq.com/<org>/<job_uuid>` (often with embed parameters) |

`detectAts` returns `ashby` for any `ashbyhq.com` host and for a non-Ashby URL
carrying `ashby_jid`.

## Canonical URL

Store `https://jobs.ashbyhq.com/<org>/<job_uuid>/application`. Drop tracking
parameters. The `/application` suffix is the reliable form URL; the posting URL
may show a marketing page with an `Apply` button.

For an `ashby_jid` URL on an employer domain (`canonicalUrl` returns
`needsResolve: true`):

1. Open the employer page.
2. Find the iframe whose `src` contains `jobs.ashbyhq.com`.
3. Read `<org>` and `<job_uuid>` from its path.
4. Rebuild `https://jobs.ashbyhq.com/<org>/<job_uuid>/application`.
5. If there is no readable iframe, park with
   `embedded Ashby form at <employer URL> (host <host>) needs resolution; replace canonicalUrl with the board URL`.

`ashby_jid` identifies the job but not the organization, so never build the URL
from it alone.

Resolve command when the Ashby URL is known:

```bash
node --input-type=module -e '
const url = new URL(process.argv[1]);
const parts = url.pathname.split("/").filter(Boolean);
if (parts.length < 2 || !url.hostname.endsWith("ashbyhq.com")) { console.error("not an Ashby posting"); process.exit(1); }
process.stdout.write(`https://jobs.ashbyhq.com/${parts[0]}/${parts[1]}/application\n`);
' "https://jobs.ashbyhq.com/acme/1234abcd-5678-90ef-ghij-klmnopqrstuv"
```

## Allowed hosts

`jobs.ashbyhq.com`. The employer domain is only used to discover the iframe; the
run loop navigates to the Ashby host. An unallowlisted employer host is parked
and named.

## Open and extract

```text
mcp__claude-chrome__navigate: { "url": "https://jobs.ashbyhq.com/<org>/<uuid>/application", "tabId": <TAB_ID> }
mcp__claude-chrome__computer: { "action": "wait", "duration": 3, "tabId": <TAB_ID> }
```

Ashby is a React single-page app. Wait for the form to render before extracting.
If the page shows an `Apply` control instead of the form, click it once, wait,
and extract again.

Exact extraction call:

```text
mcp__claude-chrome__javascript_tool:
  action: "javascript_exec"
  tabId: <TAB_ID>
  text: |
    <entire contents of skill/scripts/extract.js, verbatim>
```

Exact filling call (replace the JSON with `$RUN/answers-page-N.json` minified
onto one line):

```text
mcp__claude-chrome__javascript_tool:
  action: "javascript_exec"
  tabId: <TAB_ID>
  text: |
    globalThis.__jobapplyAnswers = {"ja1":"Arno","ja2":"Yes"};
    <entire contents of skill/scripts/fill.js, verbatim>
```

## Submit selector text

- Primary button text: `Submit Application`.
- Accepted variants: `Submit application`, `Submit`.
- Exact `find` query: `"Submit Application"`.
- Fallback query: `"Submit Application button"`.

The control is usually a `<button type="submit">` at the bottom of the
application, sometimes after a `Review` step. Click it once with `computer`
`left_click`.

## Known quirks

- **SPA rendering.** Fields can appear a second or two after navigation. If the
  first extract returns an empty array, wait 2–3 seconds and extract once more
  before classifying the page as `unknown`.
- **`/application` path.** Prefer the explicit application URL. On the bare
  posting URL, find and click `Apply` once, then wait for the form.
- **Single page with a possible Review step.** Ashby may show a `Review` or
  `Continue` control before the final Submit. Treat it as a multi-page step:
  click it, wait, extract, and fill anything new. The 8-page cap applies.
- **Custom questions.** Ashby renders company-specific questions, often with
  yes/no radios and free-text follow-ups. Use `field.options` verbatim.
- **Resume upload.** The file input may be labeled `Resume` or `Resume/CV`.
  Upload the rendered PDF with `file_upload`.
- **"Autofill with LinkedIn".** Do not use it. It can overwrite fields and bring
  in facts that are not in `profile.json`.
- **Location autocomplete.** Ashby often uses a searchable location control. If
  it is a role combobox, `fill.js` returns `Unsupported control`; park rather
  than forcing keystrokes. If it is a native input, set it and verify the page
  accepts the value.
- **EEO.** Optional self-identification may appear under a separate section.
  Use the decline defaults; never infer.
- **Embedded `ashby_jid`.** Resolve the iframe to the Ashby URL first; never
  fill the employer's iframe from the top page.
- **Captcha or bot wall.** Classify before submit. Park if present.
- **No account.** Ashby does not require an account to apply. A sign-in wall is
  an auth park.

## Park conditions specific to Ashby

| Condition | Reason |
|---|---|
| `ashby_jid` with no readable iframe | `embedded Ashby form at <employer URL> (host <host>) needs resolution; replace canonicalUrl with the board URL` |
| Empty field list after two waits | `Ashby form did not render at <url>; inspect the page` |
| Role-combobox location control | `unsupported control for "<label>"; fill it by hand or add a mapping` |
| Review step repeats past 8 next-page clicks | `form exceeded 8 next-page clicks without reaching submit; inspect manually` |

The general park conditions in `run-loop.md` still apply.
