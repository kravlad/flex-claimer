# Handoff: feat/own-templates

- Branch: `feat/own-templates`
- Fixed point: `fed7fa8` (docs: define own templates in glossary and ADR)
- Spec: #19 (GitHub issue "Own templates: named templates under "My templates""), its first ticket.
- Ticket: #20 (GitHub issue "Own templates: "My templates" group, saving and editing"). The commit
  closes it with `Closes #20` once it reaches `main`; #19 stays open (#21 and #22 are open).

## Work

- `src/type-menu.js` (prefactor): a group node may carry an `id`; `setItems(id, items)` replaces that
  group's leaves with untranslated labels (no `data-i18n`). `sync`, keyboard, hover and click find leaves
  in the DOM, so later leaves work. A group without leaves does not open; focus stays on it.
- `src/own-templates.js` (new, `FlexOwnTemplates`, no DOM): `menuKey`/`idOf` (`own:<id>`), `newId`
  (16 hex chars from `crypto.getRandomValues`), `sameName`/`sorted` (`localeCompare`, sensitivity
  `accent`), `parse` (stored list with the drop rules below), `checkName`, `saveAs` (new or replace in
  place), `overwrite`. Loaded by `src/index.html` after `share-link.js`.
- `src/app.js`:
  - per-type replacements (`templates`) are no longer read or written;
  - `preferences.ownTemplates` is read with `FlexOwnTemplates.parse` and always written;
  - the "My templates" group (`id: 'own'`) ends the menu;
  - `activeTemplate()` is the link template, else the selected own template, else the built-in one;
  - the editor edits a working copy (`workingTemplate`): valid edits rebuild the email through
    `parametersChanged`, so manual edits stay with the pending notice; an empty subject or body, or a failed
    `FlexTemplating.check`, shows the error in `#templateStatus` and keeps the last valid email;
  - Discard edits, Save as a separate template (prompt for a name; base = the edited template: built-in
    key with its shipped text, or the own template's id with its stored text), Save (own template only;
    hidden otherwise), both save buttons disabled while the text fails;
  - name rules: required, trimmed, at most `config.ownTemplates.nameMaxLength`, a clash asks to replace;
  - the page-only status when storage fails;
  - an own template's name on the menu button through `setPlainText` (never translated);
  - share link state from the working copy.
- `src/share-link.js`, `src/machine-view.js`: `machineInput` and `show` take no `templates`; a link
  without a template uses the built-in template of the first type.
- `src/index.html`: buttons `#saveOwnTemplate` (hidden), `#saveAsTemplate`, `#discardTemplateEdits`;
  `#saveTemplate` and `#resetTemplate` removed; the first editor hint replaced.
- `config.json`: `ownTemplates.nameMaxLength: 80`; `scripts/build.mjs` checks it is a positive integer and
  documents it.
- `translations/ru.json`: texts of the approved plan added; "Apply and save", "Restore default", the two
  confirm texts, the old storage status and the old first hint removed.
- `docs/template-fields.md` (approved separately), `tests/README.md`: updated to the new behaviour.

Tests: `tests/own-templates.test.mjs` (new, 27 tests), `tests/share-link.test.mjs` (machineInput tests
without saved templates), `tests/optional-fields.browser.py` (23 new tests, helpers `answer_dialogs`,
`stored_own_templates`, `seed_own_templates`, `own_template`, `own_menu_names`, `editor_text`; existing
tests rewritten for the new behaviour, none deleted).

## Problems found and decisions

Decisions approved with the plan:
- menu key `own:<id>`;
- storage shape `ownTemplates: [{id, name, subject, body, base?}]`, with base `{key|id, subject, body}`;
- the drop rules on load;
- the config key;
- `window.prompt` and `window.confirm` for the name and the replace question;
- name comparison;
- empty subject or body fails the check;
- buttons, ids and texts;
- an empty group does not open;
- the link carries an own template as text under `custom` until #22;
- a link template of built-in K gets base K;
- Discard edits rebuilds like an edit;
- `machineInput` without `templates`.

During the work:
- Plan change (approved): the old buttons were removed in step 4, with live editing, instead of step 2,
  so the suite never ran without a way to apply a template.
- Plan change (approved): `docs/template-fields.md` added to the documentation step.
- Reload tests: `page.reload()` keeps the share link fragment, which carries the template text, so a
  reload alone no longer proves storage. The rewritten tests open the page without the fragment
  (`open_link(URL)`).
- Three tests expected an edited template to survive switching type and back; switching now resets the
  editor (decision 14), so they re-enter the template.
- Module details the plan left open, chosen in the module and covered by its tests:
  - a duplicate id is dropped only against entries already kept;
  - base subject and body only need to be strings;
  - stored subject and body are kept as stored, and only the name is trimmed on load;
  - `saveAs` does no validation, and with `replace` it matches `replace.id`;
  - `maxLength` counts UTF-16 code units;
  - `overwrite` of a missing id returns an unchanged copy.
- `ownTemplates: []` is written even when empty.
- The too-long status is set with `setPlainText` after `t()` and replacement, so it is not re-translated
  on a later language change. `{name}` in the replace question uses a function replacer, so `$` in a
  name stays literal.
- "Template saved in this browser." is kept: it is the status after a successful save.

## Deviations from the spec and the plan

- Until #22, an own template travels in a share link as text under `custom`. Reopening such a link,
  including the sender's own reload with the draft in the address bar, opens it as a page-only edit of
  "Custom template", not as the selected own template.
- The second and third editor hints still speak of "applying the template" (left unchanged by decision 9).

## Risks for the reviewer

- `setItems` does not handle a selected key whose leaf is gone (relevant for deletion in #21).
- The working copy is the source of the email and the link: check type switches, link opening and Discard
  edits keep it in step with the editor.
- `test_untouched_values_follow_template_defaults_and_reload`,
  `test_conflicting_defaults_are_rejected_without_changing_the_working_template` and
  `test_default_name_does_not_become_a_manual_preference` pass their reload part through the share link,
  not through storage.
- The test seams come from the spec (seams 1 and 2) and the user's answer (seam 3, own-templates module).
- During the work, subagents used temporary code mutations (restored) to show tests failing.

## Checks

- `node scripts/build.mjs` (src/, config.json, translations/, templates): passed, no warnings, 149
  translations.
- `node --test tests/share-link.test.mjs tests/own-templates.test.mjs` (they load the changed
  `src/share-link.js` and the new `src/own-templates.js`): 113/113 passed.
- `tests/optional-fields.browser.py` (the built page; every test loads the changed sources): 120/120
  passed. It needs Python Playwright and a Chromium.
- Not run: `tests/optional-fields.test.mjs`, `template-defaults`, `template-email`,
  `template-start-time`, `template-variables` (they read `src/templating.js` and templates, unchanged) and
  `ui-strings.test.mjs` (reads `scripts/ui-strings.mjs`, unchanged).
- No formatter or linter is configured in the repository.

## Suggested skills

`code-review`, `review-feedback`, `code-quality`, `investigation`.

## Review

- Branch: `feat/own-templates`
- Fixed point: `fed7fa8`
- Reviewed commit: `30f27d6`
- Fix decision: Fix all confirmed findings
- Fix commits: `d89fc54`

Findings fixed elsewhere, as proposed: a share link made from an own template reopens as an edit of
"Custom template" (#22), and `setItems` keeps a selected key whose leaf is gone (#21). `idOf`, named in
"Work" above, was removed by the fix commit.

# Handoff: feat/own-templates, ticket #21

- Branch: `feat/own-templates`
- Fixed point: `2fe81d9` (docs(handoff): record own templates review)
- Spec: #19 (GitHub issue "Own templates: named templates under "My templates"").
- Ticket: #21 (GitHub issue "Own templates: base template, "New template…", rename and delete"). The commit
  closes it with `Closes #21` once it reaches `main`; #19 and #22 stay open, #20 closes with its own commit.

## Work

- `src/own-templates.js`: `parse` keeps an empty subject or body (a blank template) and reads `base.hidden`
  (`{subject, body}` strings; a malformed one is dropped, the base kept). New: `rename`, `remove` (templates
  based on the removed one lose their base), `dependents` (in menu order), `baseText` (current text of a live
  base), `baseNoteShown`, `takeBase`, `hideBaseNote`.
- `src/type-menu.js`: action leaves `{key, label, action: true}` (role `menuitem`, translated, no selection
  mark); activating one closes the menu and calls `onAction(key)` without changing the input. `setItems`
  replaces only the leaves an earlier call added; the group's tree leaves stay first.
- `src/app.js`, `src/index.html`, `src/styles.css`:
  - "New template…" (`own:new`) is the first leaf of "My templates" and opens the `#newTemplateDialog`
    `<dialog>` (Name, Base template, status line, Create, Cancel). Base choices: Blank, the built-in templates
    as the menu holds them (groups as optgroups), the own templates under "My templates" (left out when there
    are none); the current `#type` value is preselected. Create: name rules in the dialog, which stays open on
    a problem or a declined replacement; it stores, selects, opens the editor, the email follows like an edit.
  - Shared helpers `checkedTemplateName(input, statusId, exceptId?)` and `storeOwnTemplate(template, clash)`,
    used by Save as and Create (Save as behaves as before).
  - `showBase()` (called by `loadEditor`): the editor's "Made from:" line (`#baseInfo`, built-in label
    translated, own name as typed) and "Use base template text"; the base note `#baseNotice` under the menu
    with "Use base template text" and "Hide".
  - "Use base template text": confirm, `takeBase`, store, reload the editor, email follows like an edit.
    "Hide": `hideBaseNote`, store, `showBase()`, no status.
  - "Rename" (`#renameOwnTemplate`): prompt prefilled with the name; a confirmed clash removes the other
    template first; the editor, the working copy and the email stay as they are.
  - "Delete template" (`#deleteOwnTemplate`): confirm naming the template and, on a new line, its dependents;
    then remove, select the base while it exists, else the first issue type, `loadEditor` +
    `parametersChanged`, status deleted / page-only.
  - Save, Rename and Delete are shown only for an own template; Rename and Delete are not disabled by a failing
    check.
- `translations/ru.json`: the plan's texts.
- `docs/template-fields.md`, `tests/README.md`: updated.

Tests: `tests/own-templates.test.mjs` (36 tests, one rewritten for empty text), `tests/optional-fields.browser.py`
(new tests for each acceptance criterion; `test_the_empty_my_templates_group_does_not_open` rewritten as
`test_with_no_own_templates_my_templates_opens_with_new_template_as_its_only_item_translated`;
`test_the_editor_has_no_apply_and_save_or_restore_default_buttons_in_either_language` lists Rename and Delete).

## Problems found and decisions

Approved with the plan (one question each): test seams 1 and 3; the form is a modal `<dialog>`; Blank stores an
empty text; "Use base template text" asks and stores at once; Hide is stored as `base.hidden` (the note shows
again when the base changes once more); the "Made from" line and button in the editor, the note under the menu;
a rename clash, once confirmed, deletes the other template. Plan decisions: the action leaf, the base choices
and preselection, Create's name rules, Delete's confirmation and selection, no status on Hide, share links
unchanged (#22), and the texts in English and Russian.

During the work:
- A subject or body of only whitespace is also kept by `parse` (they are strings and pass the check); the
  editor still refuses to save one.
- The "My templates" optgroup is left out of the base choices when there are no own templates.
- Base option values are menu keys, so preselection is `#type`'s value.
- A rename shows "Template saved in this browser.", which replaces a template check error in the status while
  the text fails the check (the save buttons stay disabled).
- Renaming to the same name stores it again, with no special case.
- Delete checks that the base still exists with `baseText`; after `parse` and `remove` a recorded base is
  always live, so the first-issue-type fallback is reached through a template without a base.
- The #20 review finding "`setItems` keeps a selected key whose leaf is gone (#21)": Delete selects the next
  key right after `showOwnTemplates`, and a rename clash never removes the selected template, so no selected
  key is left without a leaf.
- `tests/__pycache__/` is bytecode written by the browser suite runner; not part of the work.

## Deviations from the spec and the plan

- None beyond the decisions above. The share link still carries an own template as text under `custom` (#22).

## Risks for the reviewer

- `showBase` must stay in step with every change of the selection or the stored list: check Save on a base,
  Rename, Delete, Create and Use base text.
- Rename deliberately does not call `loadEditor`; check the menu button, the base line and the note after it.
- A blank own template builds an email with an empty subject and only the appended lines.
- The dialog relies on `<dialog>.showModal()`; Escape closes it through the browser's cancel.

## Checks

- `node scripts/build.mjs` (src/, translations/): passed, no warnings, 167 translations.
- `node --test tests/own-templates.test.mjs tests/template-choice.test.mjs` (both load the changed
  `src/own-templates.js`): 43/43 passed.
- `tests/optional-fields.browser.py` (built page; every test loads the changed sources): 164/164 passed. It
  needs Python Playwright and a Chromium.
- Not run: `optional-fields`, `template-defaults`, `template-email`, `template-start-time`,
  `template-variables` (they read `src/templating.js` and templates, unchanged), `share-link.test.mjs` (reads
  `src/share-link.js`, unchanged) and `ui-strings.test.mjs` (reads `scripts/ui-strings.mjs`, unchanged). The
  changed documentation is read by no check.
- No formatter or linter is configured in the repository.

## Suggested skills

`code-review`, `review-feedback`, `code-quality`, `investigation`.

## Review

- Branch: `feat/own-templates`
- Fixed point: `2fe81d9`
- Reviewed commit: `ac6a4eb`
- Fix decision: Fix all confirmed findings
- Fix commits: `f7370f3`

The review read `d593f18`; as one of the fixes, that commit was split into `c03ede1` (the feature, same
message) and `ac6a4eb` (this handoff), with the same tree, and the branch was force-pushed. Choices made
on the way: the base note keeps only "Hide"; on a replaced name clash the templates based on the replaced
one follow the replacement in Create, Save as and Rename, and a renamed template keeps its own base as
`saveAs` does. The finding that "Custom template" is not yet "Other issue" stays with #22. The finding
that the "Rename" label is scope creep was rejected: the spec asks for renaming.

# Handoff: feat/own-templates, ticket #22

- Branch: `feat/own-templates`
- Fixed point: `cb65353` (docs(handoff): record own templates #21 review)
- Spec: #19 (GitHub issue "Own templates: named templates under "My templates"").
- Ticket: #22 (GitHub issue "Own templates in share links; "Other issue" type"), the last ticket of the spec. The
  commit closes it and #19 with `Closes #22` and `Closes #19` once it reaches `main`; #20 and #21 close with their
  own commits.

## Work

- `src/share-link.js`: the template part may carry `name` beside `subject` and `body` (opened trimmed); a name that
  is not a string, is empty after trimming, or comes with a built-in marker drops the part (template problem).
  `openTemplate` opens a named template as `{name, template}` with no key and no note, whatever its key; its text
  failing the check is `{problem}` alone. `machineInput` then keeps the first type and uses the link's text. The
  `typeRemoved` note now says "opened as “Other issue”".
- `src/template-choice.js`: `resolve` of a key that only a share link template stands for gives that text with no
  own, built-in or base.
- `src/app.js`:
  - a share link's own template is the page-only menu item `own:link` (`LINK_KEY`), last in "My templates" after
    the sorted own templates, labelled with the link's name (untranslated); `linkName` holds the name;
  - `templateName(choice)`: the own template's or the link's name; the menu button shows it, there is no type hint,
    and Save, Rename and Delete stay hidden for `own:link`;
  - `shareState`: a stored own template or `own:link` travels as `{key: 'custom', name, subject, body}` (working
    copy, no base);
  - Save as on `own:link`: the prompt is prefilled with the link's name, the template has no base, and the
    `own:link` item and its text leave the page once the name passes the checks;
  - "New template…" preselects Blank while `own:link` is selected;
  - selecting `custom` no longer opens the editor.
- `templates/custom.md`: label "Other issue"; `translations/ru.json`: "Other issue" → "Другая проблема" (replaces
  "Custom template"), the new `typeRemoved` text.
- `docs/template-fields.md`, `tests/README.md`: updated.

Tests: `tests/share-link.test.mjs` (named template round trip, trimmed name, damaged names, `openTemplate` and
`machineInput` of a named template, the new note text), `tests/template-choice.test.mjs` (link-only key),
`tests/optional-fields.browser.py` (8 new tests: the link carries name and working text, opening under the name at
the end of "My templates" without changing storage, coming back after a type switch and Discard edits, Save as
prefilled and without base dropping the link item, Save as on a built-in template with an empty name, a damaged name,
"New template…" preselecting Blank, "Other issue" in both languages without opening the editor; helper `open_editor`,
`named_link`).

## Problems found and decisions

Approved with the plan (one question each): test seams 1, 2 and template-choice; the link format
`{key: 'custom', name, subject, body}` (an older page opens it as an edit of "Other issue"); the `own:link` item at
the end of "My templates"; damaged names = not a string, empty after trimming, or a name with a built-in marker (no
length check: the name rules apply on saving, as in `parse`); the `own:link` item is removed after Save as; only the
`typeRemoved` note changes, the hint of the custom type stays. Plan decisions: `openTemplate` returns no key for a
named template; `machineInput` ignores the name; `resolve` gives no base for a link-only key; the prompt is prefilled
only for `own:link`; `shareState` sends the name for stored and link own templates, so the sender's reload opens
their template as `own:link`, not as their stored template.

During the work:
- The `check-bans` hook read the answer "Только заметку" as a ban on tests, documentation, specifications and
  dependencies; the user lifted it ("Снимаю запрет…").
- The browser suite needed Python Playwright; installed in a scratchpad venv with `uv` after the user's approval,
  run with the preinstalled Chromium on `PATH`.
- Many browser tests opened the editor only through the removed side effect of selecting `custom` (also after
  `seed_own_templates`, whose reload reopens the setUp link's `custom` type). Root cause fixed in the tests: `setUp`,
  `apply_template` and `seed_own_templates` open the editor with `open_editor()`, and three tests on fresh pages open
  it explicitly. No assertion was weakened. The first full run was stopped (with the user's confirmation) because
  every such test waited 30 s.
- Found while implementing (approved: "Предвыбирать Blank"): "New template…" left the base select without a value
  while `own:link` was selected.
- Two new browser tests passed before the app change (the damaged name, rejected by step 1, and the empty prompt of a
  built-in template, unchanged behaviour); they stay as regression tests.
- `tests/__pycache__/` is bytecode written by the browser suite runner; not part of the work.

## Deviations from the spec and the plan

- None beyond the decisions above. The plan gained the Blank preselection (approved during the work).

## Risks for the reviewer

- `own:link` lives only in `linkName` and `linkTemplates`; check that every path that rebuilds the menu
  (`showOwnTemplates`) keeps it, and that Save as with a declined replacement or a failing name keeps it.
- `shareState` treats every non-built-in choice as named: check that no other key reaches it without `linkName`.
- A shared own template whose name equals a stored own template's shows two items with the same name until it is
  saved (Save as then asks to replace).
- The sender's own reload reopens their template as `own:link` (decision above), so Save, Rename and Delete are
  hidden after a reload with the link in the address bar.

## Checks

- `node scripts/build.mjs` (src/, templates/custom.md, translations/ru.json): passed, no warnings, 166 translations.
- `node --test tests/share-link.test.mjs tests/template-choice.test.mjs tests/template-start-time.test.mjs` (they
  load the changed `src/share-link.js`, `src/template-choice.js`, and all `templates/*.md`): 118/118 passed.
- `tests/optional-fields.browser.py` (built page; every test loads the changed sources): 178/178 passed.
- Not run: `own-templates.test.mjs` (loads `src/own-templates.js`, unchanged), `optional-fields`,
  `template-defaults`, `template-email`, `template-variables` (they read `src/templating.js`, unchanged) and
  `ui-strings.test.mjs` (reads `scripts/ui-strings.mjs`, unchanged). The changed documentation is read by no check.
- No formatter or linter is configured in the repository.

## Suggested skills

`code-review`, `review-feedback`, `code-quality`, `investigation`.

## Review

- Branch: `feat/own-templates`
- Fixed point: `cb65353`
- Reviewed commit: `2d85146`
- Fix decision: Fix all confirmed findings
- Fix commits: `0934b28`

Choices made on the way: a share link made from an own template also carries its id (16 lowercase hex
characters), and a link whose id names an own template stored in the opening browser selects that template with
the link's text as a page-only edit; an invalid id, or an id without a name, drops the template part. This
replaces the plan decision that the sender's reload opens their template as `own:link`. The "Other issue" hint is
now "Describe the issue in the email before sending it." ("Опиши проблему в письме перед отправкой."), replacing
the decision to keep the old hint. `FlexTemplateChoice.resolve` takes `linkOwn` and returns `name` and `shared`;
the link item's key is `FlexOwnTemplates.linkKey`.

## Branch review

- Branch: `feat/own-templates`
- Primary branch: `main`
- Fixed point: `6715a8f`
- Reviewed commit: `5a2c8b7`
- Fix decision: Fix all confirmed findings
- Fix commits: `c538c0c`

Spec: #19 with its tickets #20, #21 and #22. Found while verifying the reports and fixed: a share link edit of a stored
own template outlived Save and "Use base template text" (stale `linkTemplates` entry). The own template actions moved
to `src/own-template-actions.js`. The deviations approved during the work (the link's id, a link naming a stored own
template, bases following a replacement, the "Other issue" hint) are now recorded in #19 under "Decisions made during
implementation". Rejected as erroneous: "template text" as a glossary clash, Save on a link edit as a storage leak,
the "Rename" button as scope creep, the stale entry after Delete as reachable, and the base of Save as from a link
edit of a built-in template.

Checks: `node scripts/build.mjs` (no warnings, 166 translations); `node --test tests/own-templates.test.mjs
tests/share-link.test.mjs tests/template-choice.test.mjs` (154/154); `tests/optional-fields.browser.py` (183/183).
