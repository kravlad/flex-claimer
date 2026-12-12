# Handoff: feat/copy-menu

- Branch: `feat/copy-menu`
- Fixed point: `b8668ab` (docs(glossary): name JSON and text agent links)
- Spec: #18 (GitHub issue "Spec: Copy icon, mobile action rows and More submenu"); it is its
  own ticket, with no sub-issues. The commit closes it with `Closes #18` once it reaches `main`.

## Work

- `src/index.html`: the Copy toggle shows an inline SVG copy icon (two overlapping rectangles,
  2px stroke, like the Share icons) and the existing CSS caret; its name and tooltip "Copy"
  come from `aria-label`/`title` with `data-i18n-aria`/`data-i18n-title`, as on Share. The menu
  top level is Copy text, Copy share link, More (`#copyMore`, `aria-expanded`,
  `aria-controls="copyMoreItems"`); `#copyMoreItems` holds Copy as one line, Copy as JSON
  object, Copy JSON link and the new Copy text link (`#copyTextLink`).
- `src/styles.css`: the 600px breakpoint wraps the action buttons instead of stacking them
  (Create email `flex:1 0 100%`, Share and Copy `flex:1 1 calc(50% - 6px)`); the 380px
  breakpoint no longer stacks them, so it follows the 600px rules. More's caret (▾/▴) and the
  grid of its items.
- `src/app.js`: More toggles on click (Enter and Space click a focused button) and collapses on
  every `toggle` event of the Copy menu; a `text` kind in `copiedLinks` (`view:'text'`) and the
  Copy text link listener, through the existing `copyShareLink`.
- `src/share-link.js`: `texts.copied.text`, the Text link status.
- `translations/ru.json`: More, Copy text link and its status, as given in the spec.
- `tests/optional-fields.browser.py`: 12 new tests (below); `copy_action` expands More for the
  items in `COPY_MORE_ITEMS`; updated tests: the Russian narrow copy test (accessible name
  instead of text, expands More), the keyboard test (4 tabs instead of 6, `#copy` as the open
  signal), copied links keep only their own view (adds `?view=text`), Copy JSON link Russian
  fallback (through More).
- `tests/share-link.test.mjs`: the texts table test expects the new status.
- `tests/README.md`: the new browser coverage.

New browser tests: `test_copy_toggle_shows_an_icon_and_caret_with_a_translated_name_and_tooltip`,
`test_phone_layout_puts_create_email_on_its_own_row_and_share_and_copy_in_equal_halves`,
`test_phone_layout_without_a_share_api_gives_copy_the_whole_second_row`,
`test_desktop_layout_keeps_the_action_buttons_in_one_row`,
`test_copy_menu_lists_text_and_share_link_then_more_which_holds_the_other_copies`,
`test_more_is_collapsed_on_every_opening_and_toggles_by_click_enter_and_space`,
`test_hovering_over_more_does_not_expand_it`,
`test_escape_outside_click_and_selecting_an_item_under_more_close_the_whole_menu`,
`test_more_is_translated`,
`test_more_shows_a_caret_that_follows_its_state_and_its_items_line_up_inside_the_viewport`,
`test_copy_text_link_copies_the_current_share_link_with_the_text_view_without_checking_the_draft`,
`test_copy_text_link_offers_the_link_in_russian_when_both_clipboard_methods_fail`.

## Problems found and decisions

- Equal halves on phones: `flex:1 1 0` (the plan) gave Share and Copy different widths, because
  Share's padding and border count at a zero basis while the Copy `details` has none. Decision:
  `flex:1 1 calc(50% - 6px)` for both (gap 10px); Copy alone still grows to the whole row.
- More collapsing: collapsing only when the menu opens left More expanded for a moment on a
  reopen (the `toggle` event is asynchronous), which made a test flaky. Decision: collapse on
  every `toggle` event, opening and closing.
- The toggle's SVG size comes from extending `.icon-only svg` to `.copy-menu>summary svg`; the
  toggle does not take the `icon-only` class, so it keeps the `.btn` padding and 44px height.
- Expanded caret: "▴", pushed to the right edge of the More button; More has the same hover
  background as the other items and no hover handler.
- Implementation decisions approved with the plan: the ids `copyMore`, `copyMoreItems` and
  `copyTextLink`, the copied link kind `text`, flex wrapping instead of a grid.

## Deviations from the spec and the plan

- `test_more_shows_a_caret_that_follows_its_state_and_its_items_line_up_inside_the_viewport` was
  not in the planned test list; it covers user story 15 (the caret shows More's state) and keeps
  the More items inside the viewport at 900, 375 and 320px.
- The dismissal test checks that focus returns to the toggle only after Escape: after an item
  with an invalid draft, the existing validation moves focus to the invalid field.

## Risks for the reviewer

- The More toggle relies on the `toggle` event of `details` for both directions; check a fast
  close and reopen, and a closing by selecting an item while More is expanded.
- The halves depend on `calc(50% - 6px)` and the 10px gap; a change of the gap breaks them.
- The test seam (the browser suite on the built page) came from the spec's Testing Decisions;
  it was not confirmed separately as the `tdd` skill asks.
- During the work, subagents used temporary CSS and JS mutations (restored) and, once, a
  `git stash push`/`pop` (restored) to show tests failing.

## Checks

- `node scripts/build.mjs` (src/, translations): passed, no warnings, 145 translations.
- `node --test tests/share-link.test.mjs` (reads the changed `src/share-link.js`): 86/86 passed.
- `tests/optional-fields.browser.py` (the built page; every test loads the changed
  `src/index.html`, `src/app.js` and `src/styles.css`): 99/99 passed. It needs Python
  Playwright and a Chromium.
- Not run: the other node tests (`optional-fields`, `template-defaults`, `template-email`,
  `template-start-time`, `template-variables`, `ui-strings`): none reads a changed file.
- No formatter or linter is configured in the repository.

## Suggested skills

`code-review`, `review-feedback`, `code-quality`, `investigation`.

## Review
- Branch: `feat/copy-menu`
- Fixed point: `b8668ab`
- Reviewed commit: `beaacad`
- Fix decision: fix all confirmed findings. Fixed: More takes no hover style; the phone halves follow a
  `--buttons-gap` variable; the copied link kinds name their menu items and one loop wires them; tests select
  menu items by id, not by class; the JSON and text link tests are merged per behaviour (97 browser tests now).
  Rejected: checks of the caret, icon and sizes, and of element ids, as markup checks (erroneous: the spec asks
  for them, and ids are the suite's convention); the handoff naming #18 and the plan (erroneous); a fast close
  and reopen leaving More expanded (unconfirmed).
- Fix commits: `57cae74`
- Checks: `node scripts/build.mjs` (reads `src/`): passed, no warnings; `tests/optional-fields.browser.py` (every
  test loads the changed `src/app.js` and `src/styles.css`): 97/97 passed. Not run: `tests/share-link.test.mjs`
  (`src/share-link.js` unchanged) and the other node tests (`tests/ui-strings.test.mjs` included): none reads a
  changed file.
