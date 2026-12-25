# Tests

From the repository root, with Node 22:

```sh
node --test
```

This runs, without installing npm dependencies:

- the template rendering, field visibility, required field detection, and default value
  syntax/validation tests using the vendored Handlebars library;
- the email generation tests (`template-email.test.mjs`: date and time wording, the block and the
  block start, hidden fields, custom fields, line breaks of a value written as spaces in the
  subject, and the appended station, details and sign-off);
- the built-in template date tests (`template-body-date.test.mjs`: a template that uses the date
  writes it in the first paragraph of the body, with and without a start time);
- the template source tests (`template-source.test.mjs`: `tests/helpers/templates.mjs` reads a
  built-in template as the build does: CRLF line endings read as LF, the trimmed subject and body,
  and an error for text without front matter or without a subject line);
- the old undelivered-package entries template tests (`template-old-issues.test.mjs`: the required
  `duration` field with its `six weeks` default, the period it names in the subject and in both
  sentences of the body, and no "two months" left);
- the checkbox syntax tests (`template-checkboxes.test.mjs`: the `any:` and `check:` prefixes, a
  condition on a checkbox holding only while it is ticked, every template error of checkboxes and
  labels, the fields, labels and group that a template lists, the fields shown and required for
  given ticks, whether the group is filled in, and the generated email when a field is hidden);
- the built-in late-delivery reasons template tests (`late-reasons.test.mjs`: the subject, the email
  body for every combination of the three reasons, the details and the start time, also as the email
  model reads it, the minutes shown and required only with a minor delay, the group of reasons and
  details, the checkbox labels, and the three removed templates);
- the email model tests (`email-model.test.mjs`, loading `src/email-model-format.js` and
  `src/email-model.js`: a model without manual edits reads as the generated email for every
  built-in template, bound values following field changes after manual edits in, at the edge of
  and across values, conditional paragraphs (both branches, edits kept while hidden, edits across
  their edge, values inside them, text typed at the trimmed start or end of the body staying
  outside the paragraph next to it), the added lines, the comma before an empty start, the block,
  trimming, the subject (a value with line breaks read as one line), an edit that changes nothing,
  every edit of the built-in templates reading exactly as typed, serialized models (restored,
  checked, their text mapped, and manual text that hides the whitespace before or after it),
  plain text models and the empty model of an email without a template);
- the email model checkbox tests (`email-model-checkboxes.test.mjs`: paragraphs that follow ticks,
  also after manual edits and a serialized round trip, the added lines of hidden fields, and the
  model reading as the generated email for every combination of ticks);
- the edit range module tests (`edit-range.test.mjs`, loading `src/edit-range.js`: the edit range of
  an input from the selection the driver changed, and from comparing the texts when the selection
  does not explain the change);
- the leftover template variable tests (`template-variables.test.mjs`);
- the UI text tests of the build's translation check (`ui-strings.test.mjs`: the texts found by
  parsing the page's HTML and scripts, so comments, strings and character references are handled
  correctly);
- the share link module tests (`share-link.test.mjs`: fingerprints, name placeholders (whole words
  only, also in the text of the bound values of manual edits), manual edits with and without their
  bound values (damaged bound values dropped on their own, manual text that hides the whitespace
  before or after it), compressed and uncompressed encoding, versions, damaged and partially valid
  links (a name field is dropped silently), an own template's name and id (the name kept trimmed;
  a damaged name, or an id that is not valid or comes without a name, drops the template), how an
  opened template is applied (a named template opens for no issue type), the notice texts, and the
  machine view of a link: what it reads from a link and the templates (template choice, field
  defaults, missing fields, the mismatch warning and the removed type note; for a link without a
  template or with a damaged one no missing fields and no mismatch), `complete` and `problems`, and its JSON and text formatting);
- the share link checkbox tests (`share-link-checkboxes.test.mjs`: ticks through an encoded and
  decoded link, and the machine view of a template with checkboxes: the unfilled group as a problem,
  hidden fields not reported as missing, and the mismatch warning following the ticks);
- the short link module tests (`short-link.test.mjs`: each shortener's request and answer with a
  fake `fetch` and clock (the URL encoding of the long link, the spoo.me expiry from the lifetime,
  service errors read before the HTTP status, HTTP errors, unreadable answers and network errors),
  the result as a tagged value (`ok: true` with the short link, or `ok: false` with every
  failure), walking the list of shorteners (the first success wins, each failure moves on, all
  fail with every reason), the in-memory cache (a repeated or concurrent call for the same link
  makes one request, a failure is not kept, a short link with a lifetime is asked for again once
  the lifetime has passed on a movable clock, a permanent one is kept), the status texts for a
  given copied text with and without translation, and the check of the `shortLinks` section of
  `config.json` (a lifetime must be a positive whole number, `null` is rejected));
- the own templates module tests (`own-templates.test.mjs`: menu keys and ids, names compared
  without case, the alphabetical order, reading stored own templates and their bases (invalid
  entries and bases are dropped), name checks (the length counts characters as the user sees
  them), saving, replacing (a template replaced from itself keeps its base) and overwriting a
  template, renaming one (over another template of the same name, whose dependents then follow the
  renamed one) and removing one (templates based on a removed one lose their base), and following
  the base: the menu key and the template it names, its current text, the base note with its
  hidden text, and taking the base text again);
- the own templates fingerprint tests (`own-templates-fingerprint.test.mjs`: a base that holds a
  fingerprint in place of its text, as an imported base may: reading it, dropping a damaged one, the
  base note, and taking the base text again or hiding the note);
- the template set making tests (`template-set.test.mjs`: the ticked templates in list order, what
  travels of a base in and outside the set, taking the saved name out of plain text, defaults,
  comments and raw blocks while the template stays valid, the bases left out, the templates that
  hold the saved name, and the file name);
- the template set reading tests (`template-set-read.test.mjs`: a version 1 set kept as literal
  text, text that is no set, sets of another version, damaged entries and bases, and a set that
  reads back as the templates it was made of);
- the template set import tests (`template-set-import.test.mjs`: the state of each template of a
  set against the stored ones, the suggested names, the name checks, and the added, replaced and
  skipped templates; `template-set-import-bases.test.mjs`: what the bases of imported templates
  point to afterwards);
- the link templates module tests (`link-templates.test.mjs`: the templates opened from a share link: a new object
  holds nothing, and clearing drops the texts and the sender's own template, keeping the same object of texts);
- the template choice module tests (`template-choice.test.mjs`: the template text, trimming and
  comparing it, telling edited text from the stored one, and what a type menu key stands for: the share link's, the own or the built-in
  template and the base a template saved from it gets, none for a share link's own template, and
  nothing at all for the empty key of no chosen template);
- the translation module tests (`translation.test.mjs`, loading `src/translation.js`: the Google Translate
  link (escaping, the Chinese codes, the name dropped as a whole word), the translation language and its
  default, the text of an email, the check of the `translation` section of `config.json`, and the calls to a
  fake Translator API: support, the availability of a language pair, creation and download progress, and
  translating line by line, with aborts and failures);
- the preferences module tests (`preferences.test.mjs`, loading `src/preferences.js`: what is read from
  storage, damaged values, wrong types and storage that throws, a translation language that the config
  does not list, and what is written: it reads back the same, and a storage that throws gives false).

The Node tests share `tests/helpers/values.mjs` (a plain copy of a result of the test context, and the words
of the generated email).

Browser checks use Python 3 and Playwright. Install Playwright in a virtual
environment (`python -m pip install playwright`) and provide Chromium: the runner
uses system `chromium` or `chromium-browser` when available, otherwise install
Playwright's browser with `python -m playwright install chromium`.

Build the current sources before each browser run:

```sh
node scripts/build.mjs
for file in tests/*.browser.py; do python3 "$file" || break; done
```

Each file also runs on its own (`python3 tests/optional-fields.browser.py`). They share the page setup and
the actions in `tests/helpers/browser.py` (also the fake clipboards and the copy menu), `empty_start.py`,
`export_dialog.py`, `import_dialog.py`, `shorteners.py` (the fake link shorteners), `translator.py` (the
fake Translator API of the browser), `email_translation.py` and `details_translation.py`.

The browser suite loads the built HTML through a local Playwright route; it needs
no server or external network access. Each test gets fresh browser storage.

The empty start (the page with no template chosen) has its own files, which share
`tests/helpers/empty_start.py` (opening a fresh browser, reading the email, the shown fields and the
draft in the address, and the check that no template is chosen):

- `empty-start.browser.py`: the page without a draft (also with a saved name and own templates), the
  address without a draft while there is nothing in it, the type button in both languages, choosing a
  template and a reload, "Blank" as the preselected base of "New template…", an email written without
  a template (empty, created, copied, as a share link, then with a template chosen, emptied again),
  and the deletion of an own template with and without a base template, also when storage refuses it;
- `empty-start-links.browser.py`: links without a template or with a damaged one (the edits open as
  text, also with bound values; empty edits; recipients; fields that show once a template is chosen)
  and an unreadable link, which stays in the address until the first edit;
- `clear.browser.py`: the "Clear" button: when it shows, also for an opened link, what it resets
  (compared with the page opened without a draft, also after a reload), the templates and the notice
  of a link gone for good, what stays in the browser's storage, template defaults filling the fields
  again, when it asks first and when it does not, a declined question, and Russian on a narrow screen.

The checkboxes have their own files:

- `late-reasons.browser.py`: the built-in late-delivery reasons template: its checkboxes and their
  labels in both languages, the paragraphs they add, the minutes field, sending refused without a
  reason by "Create email", "Copy text" and "Share", ticks in a share link and after manual edits,
  "Clear", focus, and Russian on a narrow screen;
- `checkbox-templates.browser.py`: checkboxes in a driver's own template: the labels, the messages of
  an unfilled group, the template errors in the editor, a field whose kind the editor changes, and
  saved, exported, imported and linked templates.

The copy menu items that copy a link have their own file:

- `link-copying.browser.py`: without a draft each long and short link item copies nothing, asks no
  shortener and says that there is nothing to share yet (also in Russian, following a language switch),
  and an unreadable link stays in the address until the first edit; "Clear" drops a copy that still waits
  for its link, for a shortener or for the clipboard (nothing is copied after it, and there is no status
  and no dialog), a copy made after "Clear" works, and a second copy without "Clear" does not drop the
  first one.

The template sets have their own files:

- `template-set-export.browser.py`: what the export window lists, ticks and warns about (unsaved
  edits, a base left out, the saved name), in both languages and on a narrow screen;
- `template-set-export-actions.browser.py`: the downloaded and the shared file, the copied text and
  its fallback, the replaced name, and statuses that come too late;
- `template-set-import.browser.py`: choosing, dropping and pasting a set, errors, and which of several
  files wins;
- `template-set-import-preview.browser.py`, `-choices`, `-problems`: the rows with their states and
  texts, Keep both, Replace, Skip and the choice for all, and the name problems;
- `template-set-import-apply.browser.py`, `-summary`, `-page`: what is stored, the editor and the email
  after an import, the summary and its names, a double tap, storage failure, Russian and a narrow screen;
- `template-set-round-trip.browser.py`: a downloaded set imported into an empty browser, twice.

The translation has its own files. No test reaches the real translator or Google: the Translator API is a
fake, and a request to `translate.google.com` that a test does not answer itself is aborted:

- `translation-language.browser.py`: the language picker: what it offers and names in both interface
  languages, the stored choice and its fallback, share links and the machine view without it, and every width;
- `translation-links.browser.py`: what the Google Translate links of the email and the details hand over
  (without the name), when they are inactive, what they follow, the new tab they open (no Referer, no
  opener), and Russian on a narrow screen;
- `translation-email.browser.py`: the read-only email translation: showing and closing it, a browser without
  the API, how it follows the email after a pause, late answers, "Clear", a reload, that it never leaves
  the page, and Russian on a narrow screen;
- `translation-email-download.browser.py`: its failures, the download progress, a tap or an edit while it is
  made, and a change of the translation language;
- `translation-details.browser.py`: "Translate to English" and "Restore original text", what stops a
  translation, "Clear", an edited email, and that the original text stays out of the link and the storage;
- `translation-details-download.browser.py`: its failures, the download progress, both translations at the
  same time, and Russian on a narrow screen.

`optional-fields.browser.py` holds the rest. It
checks default templates, the "My templates" group and its order, "New template…" and its dialog (the base choices and their preselection, creating from a built-in, an own or a blank base, the name rules, Cancel and Escape), the "Made from" line, "Use base template text", the base note and Hide, bases gone on load, renaming and deleting own templates (the confirmation, the templates that lose their base, the selection afterwards and manual email edits kept), live template editing (manual email edits kept, invalid text keeping the last valid email and disabling the save buttons), Discard edits, Save as a separate template and Save, the name rules and the replace question (naming the templates based on the replaced one, which then follow the new text), own templates across reloads and without browser storage, stored per-type replacements ignored and dropped, the machine view of a link without a template (no required fields checked, the email compared with no template), conditions and
comments, required field validation, custom text fields, defaults and manual
input priority (including cleared fields), bound values of an edited email following field
changes (a retyped value unbound, a conditional paragraph coming back with its manual edits,
the browser's undo counted as a manual edit),
"Update from template" next to the badge while the email has manual edits, the template change
notice and its error, manual edits of a link without bound values keeping the details notice
on a field change and naming the template after a template change,
a share link carrying bound values to a recipient whose field change updates the sender's edited
email, damaged bound values in a link, the copy menu (its icon toggle with a
translated name and tooltip, the More group: collapsed on every opening, its
keyboard toggling and the closing rules), the action button rows on phones (with
and without a share API) and on a desktop, plain text, single-line
JSON strings, JSON email objects with validated recipients (including clipboard
fallbacks), sharing the email body, hidden values, manual
drafts, time field layout, and the Russian mobile form. It also checks share
links: copying the link (including the manual fallback), the draft kept in the
address bar without new history entries and restored on reload, opening a link
in a fresh or a saved browser without changing its storage, the sender's name in
field values, built-in template markers, links with an own template (its name, id
and text without a base, opened under its name at the end of "My templates" without
changing storage, or as a page-only edit of the stored own template with that id,
"Save as a separate template" prefilled with its name, damaged names), the hint of
"Other issue" in both languages, damaged links (an unreadable link stays in
the address until the first edit), links pasted into an open tab, unknown issue
types (opened as "Other issue", which no longer opens the editor), and links without
compression support. The machine view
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
