# Handoff: feat/empty-start

- Branch: `feat/empty-start`
- Fixed point: `6ec5882` (merge of `feat/template-export-import`)
- Spec: #27 (GitHub issue "Spec: empty start without a template, and a Clear button"); it is its
  own ticket, with no sub-issues. The commit closes it with `Closes #27` once it reaches `main`.

## Work

- Empty start: the page opens with no template chosen (`#type` is `''`; `FlexTemplateChoice.resolve('')`
  returns no parts). `loadEditor`, `render`, `showDraftState`, `parametersChanged` and `shareState` in
  `src/app.js` handle this state; `FlexEmailModel.emptyModel()` is the email nobody has written yet.
  `hasDraft()` decides whether the address holds a draft.
- "Clear": `src/clear.js` holds the visibility, the question and the reset.
- Links: a link without a usable template opens with no template chosen, its edits as plain text. The
  machine view of such a link checks no required fields and compares no email (`src/share-link.js`,
  `src/machine-view.js`). The format version stays 1.
- Own templates: deleting one without a live base leaves no template chosen; a deletion that storage
  refuses is then told in the new `#typeStatus` under the issue type, as the editor is hidden.
- `FlexTypeMenu` lost `firstKey`, which has no user any more.
- Moves out of `src/app.js` without a change of behavior: the recipients (`src/recipients.js`), the
  block fields (`src/block-fields.js`) and the opening of a share link (`src/link-opening.js`). The file
  went from 589 to 485 lines; it was over the 500-line limit, so it could not take the new code.
- Tests: new `tests/empty-start.browser.py`, `tests/empty-start-links.browser.py`,
  `tests/clear.browser.py` and `tests/helpers/empty_start.py`; one new test each in
  `tests/email-model.test.mjs` and `tests/template-choice.test.mjs`. Existing tests that expected the
  first template changed in `tests/optional-fields.browser.py` (10 tests) and
  `tests/share-link.test.mjs` (3 tests); none was removed or skipped.
- Docs: `GLOSSARY.md` (Empty start, Email, Share link), `docs/template-fields.md`, `tests/README.md`.

## Problems found and decisions

- Entered fields: a field counts when it was edited here or set by a link and is not empty. So "Clear"
  does not ask after a driver only emptied a default. The name never counts (since the review).
- "Clear" also asks when a link's changed template, or the sender's own template, is on the page but
  another type is selected, because the reset drops them.
- An own template edited in the editor and not saved counts as an edited template text.
- A link's changed template that the driver typed back to the base text still makes "Clear" ask:
  "Discard edits" would bring the link's text back.
- Without a template only the "Template" badge is hidden; "Edited by you" shows for a written email.
- A language switch after "Clear" crashed, because the text of a removed custom field was still
  registered. `applyLanguage` now forgets texts whose element is gone.
- `#clearDraft` has negative vertical margins, so the form does not jump by 8px when it shows.

## Deviations from the spec

- The three moves out of `src/app.js` are not in the spec; the user approved each.
- "Clear" does not ask after only the name was typed, although the spec counts every entered field: the
  name stays, so nothing is lost. Approved by the user in the review.
- Not in the spec, approved in the review: without a draft the six link items of the copy menu copy
  nothing and say that there is nothing to share yet, and "Clear" drops a link copy in progress.

## Risks for the reviewer

- `src/block-fields.js`, `src/recipients.js` and `src/link-opening.js` hold moved code: compare them with
  `src/app.js` at the fixed point.
- "Clear" cannot take back what a link copy has already handed to the clipboard or to a link shortener.
- After an email written by hand, choosing a template blocks sending until "Update from template", as
  the template change notice always did.
- An empty hint box shows under the type menu for own templates. By the code it did so before this work.
- `src/app.js` (426 lines), `src/share-link.js` (372) and `src/email-model.js` (341) are over the
  300-line target; `tests/optional-fields.browser.py` and `tests/share-link.test.mjs` are over 500 and
  did not grow.

## Checks

- `node scripts/build.mjs` (reads `src/`, `translations/`): passed, no warnings, 237 translations.
- `node --test` (the whole unit suite; it reads the changed scripts and translations): 521/521 passed.
- `tests/*.browser.py` (every test loads the built page): 305/305 passed.
- New tests that passed at once were shown to fail with mutations of a copy of the built page: 15 for
  the empty start, 27 for "Clear".
- No formatter or linter is configured in the repository.

## Suggested skills

`code-review`, `review-feedback`, `code-quality`, `investigation`; for fixes `dev-workflow`,
`git-workflow`, `tdd`, `debugging`.

## Review

- Branch: `feat/empty-start`
- Fixed point: `6ec5882`
- Reviewed commit: `bad83ba`
- Fix decision: fix all confirmed findings (Standards S1–S5, Spec P1–P3); two rejected (R1, R2)
- Fix commits: `95cb103`
