# Tests

From the repository root, with Node 22:

```sh
node --test
```

This runs the template rendering, field visibility, required field detection,
and default value syntax/validation tests using the
vendored Handlebars library, and the share link module tests
(`share-link.test.mjs`: fingerprints, name placeholders (whole words only),
compressed and uncompressed encoding, versions, damaged and partially valid links
(a name field is dropped silently), how an opened template is applied, the
notice texts, and the machine view of a link: `complete` and `problems`, and its
JSON and text formatting), without
installing npm dependencies.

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
input priority (including cleared fields), the copy menu, plain text, single-line
JSON strings, JSON email objects with validated recipients (including clipboard
fallbacks), hidden values, manual
drafts, time field layout, and the Russian mobile form. It also checks share
links: copying the link (including the manual fallback), the draft kept in the
address bar without new history entries and restored on reload, opening a link
in a fresh or a saved browser without changing its storage, the sender's name in
field values, built-in template markers, damaged links (an unreadable link stays in
the address until the first edit), links pasted into an open tab, unknown issue
types, and links without compression support. The machine view
(`?view=json` and `?view=text`) is checked for the stored email with and without a
saved name, empty required fields, damaged or missing links, a changed template, an
unknown view, and Copy JSON link (including the Russian manual fallback). Template syntax is documented in
[template-fields.md](../docs/template-fields.md). It generates no email and sends nothing.
