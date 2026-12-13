# Tests

From the repository root, with Node 22:

```sh
node --test
```

This runs the template rendering, field visibility, required field detection,
and default value syntax/validation tests using the
vendored Handlebars library, the email generation tests (`template-email.test.mjs`:
date and time wording, the block, hidden fields, custom fields and the appended
station, details and sign-off), the leftover template variable tests
(`template-variables.test.mjs`), the UI text tests of the build's translation check
(`ui-strings.test.mjs`: the texts found by parsing the page's HTML and scripts, so comments, strings and character references are handled correctly), and the share link module tests
(`share-link.test.mjs`: fingerprints, name placeholders (whole words only),
compressed and uncompressed encoding, versions, damaged and partially valid links
(a name field is dropped silently), how an opened template is applied, the
notice texts, and the machine view of a link: what it reads from a link and the
templates (template choice, field defaults, missing fields, the mismatch warning and
the removed type note), `complete` and `problems`, and its
JSON and text formatting), and the short link module tests (`short-link.test.mjs`:
each shortener's request and answer with a fake `fetch` and clock (the URL encoding of the
long link, the spoo.me expiry from the lifetime, service errors read before the HTTP status,
HTTP errors, unreadable answers and network errors), the result as a tagged value (`ok: true`
with the short link, or `ok: false` with every failure), walking the list of shorteners
(the first success wins, each failure moves on, all fail with every reason), the in-memory
cache (a repeated or concurrent call for the same link makes one request, a failure is not
kept, a short link with a lifetime is asked for again once the lifetime has passed on a
movable clock, a permanent one is kept), the status texts for a given copied text with
and without translation, and the check of the `shortLinks` section of `config.json` (a
lifetime must be a positive whole number, `null` is rejected)), without installing npm
dependencies.

Browser checks use Python 3 and Playwright. Install Playwright in a virtual
environment (`python -m pip install playwright`) and provide Chromium: the runner
uses system `chromium` or `chromium-browser` when available, otherwise install
Playwright's browser with `python -m playwright install chromium`.

Build the current sources before each browser run:

```sh
node scripts/build.mjs
python3 tests/optional-fields.browser.py
```

The browser suite loads the built HTML through a local Playwright route; it needs
no server or external network access. Each test gets fresh browser storage. It
checks default templates, template editing/reset/persistence, conditions and
comments, required field validation, custom text fields, defaults and manual
input priority (including cleared fields), the copy menu (its icon toggle with a
translated name and tooltip, the More group: collapsed on every opening, its
keyboard toggling and the closing rules), the action button rows on phones (with
and without a share API) and on a desktop, plain text, single-line
JSON strings, JSON email objects with validated recipients (including clipboard
fallbacks), sharing the email body, hidden values, manual
drafts, time field layout, and the Russian mobile form. It also checks share
links: copying the link (including the manual fallback), the draft kept in the
address bar without new history entries and restored on reload, opening a link
in a fresh or a saved browser without changing its storage, the sender's name in
field values, built-in template markers, damaged links (an unreadable link stays in
the address until the first edit), links pasted into an open tab, unknown issue
types, and links without compression support. The machine view
(`?view=json` and `?view=text`) is checked for the stored email with and without a
saved name and problems, empty required fields (a required name without a saved name
is not empty), missing recipients, damaged or missing links, a changed template, a removed issue type, an
unknown view, no form and no saving while a link is read, and Copy JSON link and
Copy text link (each including the Russian manual fallback); copied links keep only their own view from
the page's query. Short links are checked with the shorteners' endpoints answered by
`page.route`, so no test reaches a real service (a request to a shortener that a test does
not answer fails): each of the three short copy items sends the long link of its kind to
spoo.me and copies the short link it returns, with the lifetime in its status, falls back
to is.gd (named in the status, with the permanent-link warning) when spoo.me fails and asks
no other shortener, shows every reason and copies nothing when all fail, shows the waiting
status while the request runs, makes no new request for a repeated copy of an unchanged
draft but one after an edit, falls back to v.gd when spoo.me and is.gd fail, leaves
`localStorage` and `sessionStorage` unchanged, and the long link items make no outside
request; where the browser can write a `ClipboardItem` (a fake clipboard that takes only a
`text/plain` Blob), the write starts in the click, before the shortener answers, and is
rejected so that nothing is copied when no short link is made, and the text is written
afterwards when the clipboard refuses the pending write; the labels
and statuses are checked in Russian (a language switch translates a status again) and the
manual fallback offers the short link in the dialog. The open copy menu stays inside the
viewport at the end of the page (900 and 375px wide, 812px high) and scrolls inside itself to
reach every item. Template syntax is documented in
[template-fields.md](../docs/template-fields.md). It generates no email and sends nothing.
