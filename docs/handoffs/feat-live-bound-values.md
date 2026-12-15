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
- Edits of a link without a model open as `textModel`; both their field changes and template changes show the old
  "block details" notice and error (`plainEdits`).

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
