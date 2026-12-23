# Handoff: feat/template-export-import

- Branch: `feat/template-export-import`
- Fixed point: `3012963` (docs(adr): record the template set format)
- Spec and ticket: #26 (GitHub issue "Spec: export and import of own templates as a template set"). The commit closes it with
  `Closes #26` once it reaches `main`.
- Format decision: `docs/adr/0004-template-sets-as-json.md`; terms: `GLOSSARY.md`.

## Work

- `src/template-set.js` (new, `FlexTemplateSet`, no DOM): `make`, `missingBases`, `namedTemplates`, `fileName`, `read`.
- `src/template-set-import.js` (new, `FlexTemplateSetImport`, no DOM): `match`, `check`, `apply`.
- `src/template-set-export-dialog.js`, `src/template-set-import-dialog.js` (new): the two windows. The preview rows of the import are in
  `src/template-set-import-rows.js`.
- `src/own-templates.js`: a base may hold a `fingerprint` in place of its text; `plainBase`, `validEntry`, the two menu keys.
- `src/template-choice.js`: `edited(text, stored)` compares texts as the editor shows them.
- `src/own-template-actions.js`: creates both windows, wires the Export… button, returns the menu actions.
- `src/share-link.js`: `replaceName` takes another replacement.
- Prefactor without a change of behaviour: `src/clipboard.js` (from `src/app.js`; its fallback field now goes into an open dialog),
  `src/dom.js` (from `src/type-menu.js`), `tests/helpers/browser.py` (from `tests/optional-fields.browser.py`).
- `src/index.html`, `src/styles.css`, `translations/ru.json`, `tests/README.md`,
  `docs/template-fields.md` (approved separately).

## Decisions where the spec is silent

Approved with the plan:
- the set is compact JSON `{"format":"flex-claimer-templates","version":1,"templates":[…]}`; an unknown or missing version is read
  with the warning of a newer set;
- the hidden base text ("Hide") travels when the base is built-in or itself in the set;
- the saved-name warning also covers the recorded base text that travels;
- the name replacement never changes a base on a built-in template, runs before the fingerprint of a base outside the set, writes
  the plain word `name` in template comments and leaves variable names;
- a repeated id makes the second entry damaged, a repeated name marks the row as taken;
- a row with a bad name is not imported, the others are; one own template can be replaced by one row only;
- "skipped" counts everything not imported;
- when the clipboard refuses, the export window shows the set's text selected in a field.

Made on the way:
- the content of a raw block and an escaped tag count as plain text for the name replacement;
- `namedTemplates` still reports a template whose variable has the saved name, because variable names stay;
- names of damaged entries count as taken for the suggested "(2)" names; a shortened suggested name is trimmed;
- a row shows one problem, in the order empty or too long, replaced twice, taken;
- export: when only a template's name holds the saved name, the notice still offers "Replace my name with {{name}}"; the tick then
  changes nothing, and the notice says to rename the template first;
- export: the link of a download lives 40 seconds, as a browser may ask the driver before it reads the file;
- import: a Replace row shows a name field only when its name cannot be taken, so that the driver can change it in the row;
- import: the switch for all matching rows changes the choices, not the ticks, and shows only with two or more such rows;
- import: a file dropped on the preview or the summary is ignored; of several dropped files the first is read;
- import: "Choose another set" in the preview leads back to the source step, and the window is outlined while a file is dragged over it;
- import: a storage failure is told in the summary; the second click of a double tap on Import does not reach the summary's buttons.

## Problems found, risks, what to check

- A second row can keep the "replaced twice" mark when the first row for the same template is itself not imported because of its
  name. Nothing wrong is imported.
- An "already there" row whose own template another row replaces loses that text; it takes an explicit Replace.
- The template name in the page's address changes only with the next edit after an import, as with Rename.
- A saved name made only of punctuation (`-`, `!`) could damage the delimiters of a template comment; not handled.
- Very deep nesting of blocks makes the existing template check slow: 20,000 levels finish, 100,000 did not within 11 minutes. A set
  with such a template would freeze the page while it is read. Not handled.
- `AGENTS.md` names the tracker with another owner than the git remote; not changed.
- Replacing a template that is not open drops edits a share link opened for it, without a warning: the spec asks for the warning on
  the open template only. When the open template holds such edits and Replace changes only its name, the warning shows although the
  edits stay. Both from reading the code, not tested.
- Safari and Firefox were not checked: the share menu, the download prompt, the double tap and dropping a file ran in Chromium only.
- `src/share-link.js` (374 lines) and `tests/own-templates.test.mjs` (467) are over the soft limit; `src/app.js` and
  `tests/optional-fields.browser.py`, over the hard one before, got shorter.

## Checks

- `node --test`: 513 pass, 0 fail. Covers `src/template-set*.js`, `src/own-templates.js`, `src/template-choice.js`,
  `src/share-link.js` and the page's texts (`ui-strings`). The whole suite ran, as the skill asks for one full run at the end; the
  tests of the email, the built-in templates and the short links read no changed file.
- `node scripts/build.mjs`: no warnings; 48 new Russian texts, none unused.
- All `tests/*.browser.py` on that build: 273 pass, 0 fail (209 in `optional-fields`, 63 for the two windows, 1 round trip).
- Left out: linters and formatters, as the project has none.

## Suggested skills for the next session

`code-review`, `review-feedback`, `code-quality`, `investigation`; before a fix `dev-workflow`, `git-workflow`, `tdd`, `debugging`.

## Review
- Branch: `feat/template-export-import`
- Fixed point: `3012963`
- Reviewed commit: `142d4d5`
- Fix decision: fix all confirmed findings (Standards S1–S7 and S9, Spec P1–P3) except S8, by the user's decision:
  `src/template-set.js` keeps its own reading of Handlebars tags in place of `Handlebars.parse`; none rejected
- Fix commits: `1eb3ecf`
