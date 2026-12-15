# Handoff: feat/live-bound-values

- Branch: `feat/live-bound-values`
- Fixed point: `e676a0e` (docs: record bound values that follow fields)
- Spec: #24 (GitHub issue "Spec: bound values follow their fields in an email with manual edits"); it is its own
  ticket, with no parent and no sub-issues. The commit closes it with `Closes #24` once it reaches `main`.
  Background: ADR 0003, GLOSSARY.md (Manual edit, Bound value).

## Work

- `src/templating.js`:
  - `emailData(used, values, emailText)`, `addedLines(body)` and `addedText(kind, data, emailText)` are taken out of
    `email()`, which now uses them; its output is unchanged.
  - The email model: `emailModel(template, values, emailText)` returns `{text(), follow(values), edit(part, start,
    end, inserted), edited, toJSON()}`. Its state is the subject, the body's `main` (the template's body) and `tail`
    (the added station, details and sign-off lines), as lists of parts: template text, manual text, values (one
    per reference, `prefix` holding the comma dropped before an empty start), conditions with both branches, and
    added lines. The template is parsed twice (`parseAsRendered`) as `render()` effectively does through
    `Handlebars.compile`.
  - `restoreModel(json, values, emailText)`, `checkModel(json)` (strict structure check, a structure nested too
    deeply fails it), `mapModelText(json, map)`, `textModel(subject, body)` (all manual, for old links) and
    `editRange(before, after, selection, inputType)` (the edit range from the selection and the input type, a text
    comparison as the fallback).
- `src/share-link.js`: the `edits` part takes an optional `model`; a model that fails `checkModel` is dropped with a
  `boundValues` problem while the edits stay as text. `texts.parts.boundValues` is "bound values".
  `replaceModelName` and `fillModelName` apply the name placeholder to every literal text of a model.
- `src/app.js`: one email model (`draft`) replaces the `edited` flag. `fieldsChanged()` makes the draft follow the
  fields (for edits from a link without a model it shows the old notice); `parametersChanged()` (template changes)
  keeps an edited draft, follows the fields and shows the notice naming the template; `render()` builds a fresh
  model. Subject and body record the selection on `beforeinput` and apply the edit on `input`. `#resetEdits`
  ("Update from template") shows next to the badge while the draft has manual edits. The share link carries
  `edits.model` with the sender's name replaced; an opened link restores it with the recipient's saved name.
- `src/index.html`, `src/styles.css`: `#resetEdits` beside `#draftBadge` in a `.draft-state` group; the notice text
  is `#pendingText`, set by `showPending()`.
- `translations/ru.json`: the template-change notice and error, "bound values".
- `docs/template-fields.md`: a section "Manual edits and bound values". `tests/README.md`: the new tests.
- Tests: `tests/email-model.test.mjs` (new, 64 tests), `tests/share-link.test.mjs` (round trips with a model,
  damaged model, name placeholders, texts table), `tests/optional-fields.browser.py` (8 new tests and a
  `type_over` helper).

## Problems found and decisions

- Trimming of the email body: only the template's whitespace at the start and end of `main` is hidden, and any
  manual part (even the empty one a deletion leaves) stops the trimming. Without this the text after an edit could
  differ from what the textarea shows (deleting the last paragraph would hide the blank lines before it).
- A condition is unbound only when an edit crosses its edge or covers it whole; an edit inside it stays in its
  branch. An unbound condition is replaced by its shown branch, so the values inside it keep following their fields
  (the spec does not say; chosen in the approved plan).
- An empty bound value strictly inside a deleted range is unbound; one at the edge of an edit stays bound.
- The model stores the fields its template uses (`fields`), so a value or added line keeps the same masking as
  `email()` after the references that made a field used are unbound.
- Edits of a link without a model open as `textModel`; their field changes show the old "block details" notice and
  error (`plainEdits`), and a template change shows the template-change notice and error, as for any edited email.

## Deviations from the spec and the plan

- Text typed at the very end of a conditional paragraph whose branch ends with trimmed whitespace (the
  `{{#unless start}}` paragraph that ends trafficLate, for example) goes into that paragraph, not after it,
  because the trimmed newline would otherwise show. Documented in `docs/template-fields.md` and covered by a test.
- The model code for edits was written together with the first step, ahead of its tests; for those tests RED was
  shown by temporary mutations of `src/templating.js` (removing the unbinding, the edge rule, the trimming stop, the
  comma prefix, the containment rule and the branch flattening), each restored right after.
- Five existing browser tests were changed because they asserted the replaced behavior: a field change on an edited
  email no longer shows the notice (`test_clearing_default_start_removes_the_subject_comma`,
  `test_copy_share_link_copies_the_current_address_without_checking_the_draft`, the
  `share_refuses` case now changes the template), and `assert_address_state` compares the link state without
  `edits.model` and checks that it is present (used by the two sender draft tests).

## Risks and what the reviewer should check

- `applyEdit` and `splice` in `src/templating.js`: positions of empty parts at an edit point, the main/tail
  boundary, and edits that cross several nested conditions.
- The subject is an `<input>`, which drops line breaks from its value; a subject whose value contains a line break
  (for example `{{details}}` with several lines) makes the model text differ from the input, so later edit ranges
  can be off. This case existed before only as text loss in the input.
- `editRange` trusts the selection recorded on `beforeinput`; when the browser fires no `beforeinput` or the
  selection does not explain the change (undo, IME, drag), the text comparison may place an insertion next to
  repeated characters on the wrong side of a value.
- Share links now carry the model (the template structure and texts again), so they are longer.
- `email-model.test.mjs` takes about 12 s because it applies many edits to every built-in template.

## Checks

Changed files against `e676a0e`: the ten modified files above and `tests/email-model.test.mjs`.

- `node --test` with `tests/email-model.test.mjs tests/optional-fields.test.mjs tests/own-templates.test.mjs
  tests/share-link.test.mjs tests/template-choice.test.mjs tests/template-defaults.test.mjs
  tests/template-email.test.mjs tests/template-start-time.test.mjs tests/template-variables.test.mjs` (every Node
  test that loads `src/templating.js` or `src/share-link.js`): 352/352 passed.
- `node scripts/build.mjs` (reads the sources, `translations/ru.json` and the templates; checks translations):
  passed, no warnings.
- `tests/optional-fields.browser.py` (the built page; every test loads `src/app.js`, `src/index.html`,
  `src/styles.css`): 207/207 passed, with Python Playwright 1.63.0 in a scratchpad venv installed with `uv` after
  the user's approval.
- Left out: `tests/ui-strings.test.mjs` and `tests/short-link.test.mjs` (none of their inputs changed). The project
  has no linter or formatter.

## Suggested skills for the next session

`code-review`, `review-feedback`, `code-quality`, `investigation`; for fixes `dev-workflow`, `git-workflow`, `tdd`,
`debugging`.

## Review
- Branch: `feat/live-bound-values`
- Fixed point: `e676a0e`
- Reviewed commit: `a83e6d8`
- Fix decision: fix all confirmed findings
- Fix commits: `7f2dde1`

Findings and outcome:

- Spec axis, all fixed:
  - P1: text typed at the end of a conditional paragraph that ends the body went into the paragraph and hid with
    it; it now stays manual text after the condition, which hides the trimmed template whitespace before it.
  - N1 (found while fixing P1): the same at the very start of the body; the manual text now goes before every part
    of `main` and hides the trimmed whitespace after it. Both flags are serialized (`{m, h: true}`,
    `{m, a: true}`).
  - P2: a details change after a template change replaced the notice; the template change now wins until "Update
    from template".
  - P3: an edit that changed nothing (start equals end, nothing inserted) unbound values; it is now ignored.
  - P4a: undo in the body was not covered; a browser test now shows it counts as a manual edit.
  - P4b: a value with line breaks in the subject; each line break now reads as a space, in `email()` and in the
    model (`subjectData`).
- Standards axis: S1, S3, S4, S5, S6, S7, S8, S10 fixed; S2 and S9 not confirmed on verification. S6 moved the model
  to `src/email-model.js` (`FlexEmailModel`); S5 renamed `draft` to `email` and `plainEdits` to
  `editsWithoutBoundValues` in `src/app.js`.
- The Work and Risks sections above name the model functions as in `src/templating.js`; they are now in
  `src/email-model.js`.
- Deviations: the P1/N1 fix also moves an edit range off the hidden whitespace at its edge; `mapModelText` still
  matches the part shapes by hand (outside S8's scope); the undo test presses Ctrl+Z five times, one per typed key.
- Checks after the fixes: the ten Node test files that load the changed modules, `tests/ui-strings.test.mjs`
  included, 376/376 passed; `node scripts/build.mjs` passed with no warnings; `tests/optional-fields.browser.py`
  209/209 passed. `tests/short-link.test.mjs` left out (none of its inputs changed).

## Merge of main

- Branch: `feat/live-bound-values`; `main` (`571098c`, the merge of `fix/template-body-date`) merged into it at
  `178cf00`, during the merge phase, because merging the branch into `main` conflicted.
- Conflicts resolved: `src/templating.js` (`emailData()` kept, `blockStart` from `main` in its data and comment),
  `tests/share-link.test.mjs` (`loadScripts` from `main`, with `src/email-model.js` added), `tests/README.md` (both
  descriptions).
- Changes beyond the conflicts, for `main`'s new derived variable `blockStart`: `FlexTemplating` exports `derived`,
  and `checkModel` refuses every derived variable in `fields` (it refused only `block`); `tests/email-model.test.mjs`
  gains `startingAt` in its `emailText`, a test that the block start follows the date and the start in an edited
  email (RED shown by removing `blockStart` from `emailData`, restored), and `blockStart` among the damaged models;
  `docs/template-fields.md` names `{{blockStart}}` among the bound values.
- Not changed: `tests/email-model.test.mjs` still loads its scripts with its own `vm` loop rather than `main`'s
  `tests/helpers/load-scripts.mjs`.
- Risks: a template that uses `{{blockStart}}` with manual edits (every built-in template now does in its first
  paragraph); the comma inside `blockStart` belongs to its value, not to the start's `prefix`.
- Checks on the merge result: `node --test` (all 12 Node test files; each has a changed input, `ui-strings.test.mjs`
  through `src/index.html` and `translations/ru.json`): 441/441 passed; `node scripts/build.mjs` passed with no
  warnings; `tests/optional-fields.browser.py`: 209/209 passed (Python Playwright 1.66.0 in a scratchpad venv
  installed with `uv` after approval, the container's Chromium).
- This merge resolved conflicts and changed code, so it is not review-exempt: the branch needs a branch review
  before its merge into `main`.

## Branch review
- Branch: `feat/live-bound-values`
- Primary branch: `main`
- Fixed point: `571098c`
- Reviewed commit: `bd8329d`
- Fix decision: fix all confirmed findings
- Fix commits: `224df6c`

Findings and outcome (spec: #24):

- Standards axis, all confirmed and fixed (judgement calls; no documented standard was broken):
  - S1: the notice causes were strings; `src/app.js` now names them in `PendingCause`.
  - S2: `parametersChanged` and `fieldsChanged` shared their start; it is now `renderUnlessEdited()`.
  - S3: the comma rule before an empty start lived in `render()` and in `partsOf`; it is now `splitStartComma` in
    `src/templating.js`, with a unit test.
  - S4: added lines were described by `addedKinds`, `addedPlaces` and an `if` cascade; one table, `addedLineKinds`,
    replaces them.
  - S5: the edit range travelled as `(start, end, inserted)`; the model's `edit(part, range)`, `applyEdit` and
    `splice` take one `{start, end, text}` object, as `editRange` returns it.
  - S6: the serialized model format (`serialize`, `readModel`, `checkModel`, `mapModelText`) moved to
    `src/email-model-format.js` (`FlexEmailModelFormat`); `FlexEmailModel` no longer exports `checkModel` and
    `mapModelText`.
  - S7: the helpers for the email model are grouped under `FlexTemplating.forModel`, apart from the public API.
  - S8: `editsWithoutBoundValues` in `src/app.js` is renamed `textOnlyEdits` (a second rename of the flag, after S5 of
    the review above).
- Spec axis:
  - P1, confirmed, recorded instead of changed: `subjectData` makes `email()` write each line break of a value in the
    subject as a space, which changes the existing email generation (#24: "the existing email generation stays the
    source of the generated text and its rules"). It came from P4b of the review above, approved there, and is
    documented in `docs/template-fields.md`; it stays as an approved deviation from #24.
  - P2, confirmed and fixed: the "Problems found and decisions" section said a template change of edits from a link
    without a model shows the "block details" notice; the code shows the template-change notice, as #24 asks.
- Rejected as erroneous:
  - S9 (Message Chains): the cited calls are nested arguments of one call, not a navigation chain.
  - P3 (sharing not blocked): the Share button goes through `validate()`, which refuses while the notice is open;
    copying a share link without checking the draft is unchanged from `main` ("as today").
- The Work and Risks sections above keep the names and signatures of their time: `edit(part, start, end, inserted)` is
  now `edit(part, range)`, and `checkModel` and `mapModelText` are in `FlexEmailModelFormat`.
- Checks after the fixes: `node --test` with the ten Node test files that load `src/templating.js`,
  `src/email-model.js` or `src/share-link.js`: 396/396 passed; `node scripts/build.mjs` passed with no warnings;
  `tests/optional-fields.browser.py`: 209/209 passed (Python Playwright 1.63.0 in a scratchpad venv, the container's
  Chromium). Left out: `tests/ui-strings.test.mjs` (reads only `scripts/ui-strings.mjs`) and
  `tests/short-link.test.mjs` (reads only `src/short-link.js` and `config.json`); none of their inputs changed.
