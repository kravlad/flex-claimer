# Handoff: fix/template-body-date

- Branch: `fix/template-body-date`
- Fixed point: `28dfc02` (docs(adr): renumber own templates ADR to 0002)
- Spec: none (free-form request: check that every template writes the date in the
  body, not only in the subject)
- Ticket: none

## Problem found

`{{start}}` renders only the start time (`src/templating.js`, `email`), so 12 built-in
templates with `{{req:date}}` in the subject wrote no date in the body: their first
sentence read `my block on 9:00 AM.`, or `my block on .` without a start time.
Templates that already wrote it: `forgotCompletion`, `customerNotReceived`,
`incorrectDelivery` (`{{date}}`) and `overtime` (`{{block}}`). `accountPause` has no
date in the subject or the body and is unchanged.

## Work

- `late`, `standing`, `custom`, `minorLate`, `onTime`, `trafficLate`, `payment`,
  `damaged`, `noAccess`, `noAccessNoAnswer`, `oldIssues`, `undelivered`:
  `on {{start}}` became `on {{date}}{{#if start}}, starting at {{start}}{{/if}}`.
- `tests/template-body-date.test.mjs` (new): for every template whose subject uses the
  date (`date` or `block`), the email body holds the date with and without a start time.
- `tests/README.md`: the new test file.

## Decisions

- Wording copied from `forgotCompletion.md`, chosen by the user over `{{block}}`.
- New test file rather than an extension of `template-start-time.test.mjs`
  (user's choice).

## Risks for the reviewer

- The test finds dated templates through `FlexTemplating.fields(subject)`; a template
  with the date only in the body is not checked.

## Checks

- `node --test tests/template-body-date.test.mjs` (templates): 12/16 failed before the
  fix (RED), 16/16 passed after.
- `node --test tests/template-start-time.test.mjs` (templates): passed (33/33 together
  with the new test).
- `node scripts/build.mjs` (templates): passed, 17 templates, no warnings.
- `tests/optional-fields.browser.py` (built page with the templates): 199/199 passed.
- Left out: `tests/own-templates.test.mjs`, `tests/share-link.test.mjs`,
  `tests/template-choice.test.mjs`, `tests/optional-fields.test.mjs`,
  `tests/template-defaults.test.mjs`, `tests/template-email.test.mjs`,
  `tests/template-variables.test.mjs`, `tests/short-link.test.mjs`,
  `tests/ui-strings.test.mjs`: none reads a changed file.

## Suggested skills

`code-review`, `review-feedback`, `code-quality`.

## Review
- Branch: `fix/template-body-date`
- Fixed point: `28dfc02`
- Reviewed commit: `a53060b`
- Fix decision: Fix all confirmed findings (6 confirmed, none rejected), plus the
  `blockStart` hint in the template editor approved during the fixes
- Fix commits: `54e3219`
