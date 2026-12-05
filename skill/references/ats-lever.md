# Lever

## URL shapes

| Page | Shape |
|---|---|
| Posting | `https://jobs.lever.co/<company>/<posting_uuid>` |
| Apply page | `https://jobs.lever.co/<company>/<posting_uuid>/apply` |
| Embedded / sourced | any URL carrying `lever-origin` |
| Embedded iframe src | `https://jobs.lever.co/<company>/<posting_uuid>/apply` (sometimes with `lever-origin=app`) |

`detectAts` returns `lever` for any `lever.co` host and for a non-Lever URL
carrying `lever-origin`.

## Canonical URL

Store `https://jobs.lever.co/<company>/<posting_uuid>/apply`. Drop
`lever-origin`, `lever-source`, and other tracking parameters. Navigating
straight to `/apply` avoids the posting page's extra click.

For a `lever-origin` URL on an employer domain (`canonicalUrl` returns
`needsResolve: true`):

1. Open the employer page.
2. Find the iframe or apply link whose URL contains `jobs.lever.co`.
3. Read `<company>` and `<posting_uuid>` from that URL.
4. Rebuild `https://jobs.lever.co/<company>/<posting_uuid>/apply`.
5. If neither the iframe nor the link exposes the board URL, park with
   `embedded Lever form at <employer URL> (host <host>) needs resolution; replace canonicalUrl with the board URL`.

`lever-origin` alone does not identify the company or posting, so never guess
them from the employer's domain.

Resolve command when the Lever URL is known:

```bash
node --input-type=module -e '
const url = new URL(process.argv[1]);
const parts = url.pathname.split("/").filter(Boolean);
if (parts.length < 2 || !url.hostname.endsWith("lever.co")) { console.error("not a Lever posting"); process.exit(1); }
process.stdout.write(`https://jobs.lever.co/${parts[0]}/${parts[1]}/apply\n`);
' "https://jobs.lever.co/acme/1234abcd-5678-90ef-ghij-klmnopqrstuv?lever-origin=app"
```

## Allowed hosts

`jobs.lever.co`. An employer domain is only used to discover the Lever URL; the
run loop navigates to the Lever host. An unallowlisted employer host is parked
and named, never bypassed.

## Open and extract

```text
mcp__claude-chrome__navigate: { "url": "https://jobs.lever.co/<company>/<uuid>/apply", "tabId": <TAB_ID> }
mcp__claude-chrome__computer: { "action": "wait", "duration": 2, "tabId": <TAB_ID> }
```

If the posting page is open instead, find `Apply for this job`, click it once,
wait, and confirm the URL now ends in `/apply`.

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
- Accepted variants: `Submit Application`, `Submit`.
- Exact `find` query: `"Submit application"`.
- Fallback query: `"Submit Application button"`.

Lever's control is usually a `<button type="submit">` at the bottom of the
single application page. Click it once with `computer` `left_click`.

## Known quirks

- **Apply URL.** The posting URL is not the form. Navigate to `/apply` or click
  `Apply for this job` once. Do not extract from the posting page and assume the
  form is missing.
- **Single page.** The Lever application is normally one page: resume upload,
  name, email, phone, current company, location, custom questions, and optional
  EEO. Multi-page behavior is unusual; the general 8-page cap still applies if a
  Continue control appears.
- **Resume/CV.** Lever labels the file input `Resume/CV`. Upload the rendered
  PDF. A cover letter file input is optional unless the posting requires it.
- **"How did you hear about us?"** Usually a select with a fixed option list.
  Use `profile.answers["how did you hear about us"]` only when it exactly
  matches; otherwise park if required. Do not pick `Other` and invent details.
- **Custom questions.** Lever renders them as cards with labels above the
  control. Use the extracted `label` and `options`; do not infer from card
  order.
- **Location.** May be a text input or an autocomplete. If the value is not
  accepted, do not start clicking suggestions blindly; park.
- **EEO.** Gender, race, and veteran questions appear at the bottom of the page
  as optional self-identification. Use the decline defaults. They never block
  submission.
- **Embedded `lever-origin`.** The employer page may show a short description
  and an iframe. Resolve to the Lever URL first; never fill the iframe from the
  employer page.
- **Captcha or bot wall.** Classify before submit. Park if present.
- **No account.** Lever does not require an account to apply. A sign-in wall is
  an auth park, not a prompt to register.

## Park conditions specific to Lever

| Condition | Reason |
|---|---|
| `lever-origin` with no readable Lever URL | `embedded Lever form at <employer URL> (host <host>) needs resolution; replace canonicalUrl with the board URL` |
| Posting page has no `Apply for this job` control | `Lever apply control not found at <url>; inspect the posting` |
| Location autocomplete rejects the profile city | `Lever location field did not accept "<city>"; needs the operator` |

The general park conditions in `run-loop.md` still apply.

## Resume autofill

Uploading a resume makes Lever parse it and write into the form, including
fields already answered. After the upload, wait, re-extract and re-apply the
answer map. Common clobbers:

- `Current location` becomes a country code such as `IND`.
- `Current company` becomes the most recent employer from the resume, even when
  that role ended.
- Employer names can pick up capitalisation typos from the PDF text.

## Location autocomplete

`input[name=location]` is backed by `input[name=selectedLocation]`. Typing text
without choosing a suggestion leaves the hidden id pointing at the old value.
Type the city, wait for the suggestion list, click the best match, and confirm
`selectedLocation` changed before moving on.
