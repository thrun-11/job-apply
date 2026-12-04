# Greenhouse

## URL shapes

| Page | Shape |
|---|---|
| New board | `https://job-boards.greenhouse.io/<board_token>/jobs/<job_id>` |
| Legacy board | `https://boards.greenhouse.io/<board_token>/jobs/<job_id>` |
| Apply page | the board URL with `#app` appended, for example `https://job-boards.greenhouse.io/<board_token>/jobs/<job_id>#app` |
| Embedded form | any employer URL with `?gh_jid=<job_id>` |
| Embedded iframe src | `https://job-boards.greenhouse.io/embed/job_app?for=<board_token>&token=<job_id>` (legacy host: `boards.greenhouse.io`) |

`detectAts` returns `greenhouse` for any `greenhouse.io` host and for a
non-Greenhouse URL carrying `gh_jid`.

## Canonical URL

Store `https://job-boards.greenhouse.io/<board_token>/jobs/<job_id>`. Drop
tracking parameters and the `#app` fragment when storing.

For an embedded `gh_jid` URL (`canonicalUrl` returns `needsResolve: true`):

1. Open the employer page.
2. Find the iframe whose `src` contains `greenhouse.io`.
3. Read `for` (the board token) and `token` (the job id) from its query string.
4. Rebuild `https://job-boards.greenhouse.io/<for>/jobs/<token>`.
5. If there is no such iframe, or `for`/`token` is missing, park with
   `embedded Greenhouse form at <employer URL> (host <host>) needs resolution; replace canonicalUrl with the board URL`.

Never fill the embedded iframe from the employer page. `javascript_tool` runs
in the top-level page and cannot script a cross-origin iframe.

Resolve command (when the iframe URL is already known):

```bash
node --input-type=module -e '
const url = new URL(process.argv[1]);
const token = url.searchParams.get("token");
const board = url.searchParams.get("for");
if (!token || !board) { console.error("missing token or for"); process.exit(1); }
process.stdout.write(`https://job-boards.greenhouse.io/${board}/jobs/${token}\n`);
' "https://job-boards.greenhouse.io/embed/job_app?for=acme&token=1234567"
```

## Allowed hosts

`job-boards.greenhouse.io`, `boards.greenhouse.io`. An employer's own domain is
only used to discover the iframe; the run loop then navigates to the canonical
Greenhouse host. If the employer host is not allowed by the `claude-chrome`
allowlist, park and name it rather than working around it.

## Open and extract

```text
mcp__claude-chrome__navigate: { "url": "https://job-boards.greenhouse.io/<board>/jobs/<id>", "tabId": <TAB_ID> }
mcp__claude-chrome__computer: { "action": "wait", "duration": 2, "tabId": <TAB_ID> }
```

If the page shows an `Apply` / `Apply for this job` control instead of the form,
click it once and wait, then extract.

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

- Primary button text: `Submit application`.
- Accepted variants: `Submit Application`, `Submit`, `Apply`.
- Exact `find` query: `"Submit application"`.
- Fallback query when the primary text is absent: `"Submit Application button"`.

Greenhouse's primary control is usually a `<button type="submit">` with the text
`Submit application` at the bottom of the form. Click it once with
`computer` `left_click` on the returned ref.

## Known quirks

- **One long form.** The application, custom questions, and demographic
  questions usually share one page; there is normally no Next button. If a
  `Continue` control does appear, the general 8-page loop applies.
- **Custom questions.** Each company configures its own. Use `field.options`
  verbatim; a free-text "additional information" field is open-ended and follows
  the answer policy.
- **Location autocomplete.** The location field may be a text input with a
  suggestion list. `fill.js` sets the text and fires `input`/`change`/`blur`; if
  the value is not accepted, the page may not submit. Do not click a suggestion
  unless `find` returns one that exactly matches the profile location; otherwise
  park.
- **Resume/CV upload.** Greenhouse labels it `Resume/CV`; it is a file input.
  Upload the rendered PDF with `file_upload`. A `Cover Letter` file input is
  optional unless the posting marks it required.
- **Demographic questions.** They are EEO. Use the decline defaults. Never infer
  an answer. Some boards show them on a second page after submission; if the
  page appears before Submit, fill it; if it appears after a confirmation, it is
  optional and does not block recording `SENT`.
- **"Autofill with resume".** Do not use it. It can overwrite extracted fields
  and guess values.
- **reCAPTCHA.** A Greenhouse form may show reCAPTCHA at submit. Classify before
  clicking; a visible captcha parks. Never solve it.
- **Old boards host.** `boards.greenhouse.io` behaves the same as
  `job-boards.greenhouse.io`; prefer `job-boards` for new canonical URLs.
- **`gh_jid` on a company page.** The employer page may show only a preview. Do
  not submit there; resolve the iframe and navigate to the board URL.

## Park conditions specific to Greenhouse

| Condition | Reason |
|---|---|
| `gh_jid` with no readable iframe | `embedded Greenhouse form at <employer URL> (host <host>) needs resolution; replace canonicalUrl with the board URL` |
| Location autocomplete rejects the profile city | `Greenhouse location field did not accept "<city>"; needs the operator` |
| Required EEO page with no decline option | `EEO field "<label>" has no decline option; needs the operator` |
| Captcha before submit | `captcha present before submit at <url>; solve it in Chrome, then rerun` |

The general park conditions in `run-loop.md` still apply.
