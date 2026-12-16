import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';
import {readTemplate} from './helpers/templates.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js']);
const templating = context.FlexTemplating;
const {emailText} = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));

// The built-in template of the "old entries" issue type, read as the build reads it: the subject from the front
// matter, the body after it.
const {subject, body} = readTemplate('undelivered-packages/oldIssues.md');

// The number of times text occurs in a string.
const count = (string, text) => string.split(text).length - 1;

test('oldIssues: the template shows a required duration field that defaults to six weeks', () => {
  const fields = templating.fields(subject, body);
  assert.ok(fields.visible.includes('duration'));
  assert.ok(fields.required.includes('duration'));
  assert.equal(fields.defaults.duration, 'six weeks');
});

test('oldIssues: the email with the default duration names six weeks in the subject and twice in the body, and no two months', () => {
  const duration = templating.fields(subject, body).defaults.duration;
  const email = templating.email({subject, body}, {date: '2026-10-01', duration}, emailText);
  assert.ok(email.subject.includes('older than six weeks'), `subject: ${email.subject}`);
  assert.equal(count(email.body, 'more than six weeks'), 2, `body: ${email.body}`);
  assert.ok(!email.subject.includes('two months'), `subject: ${email.subject}`);
  assert.ok(!email.body.includes('two months'), `body: ${email.body}`);
});

test('oldIssues: the email with another duration names it in the subject and in both sentences of the body, and no two months', () => {
  const email = templating.email({subject, body}, {date: '2026-10-01', start: '09:00', duration: '8 weeks'}, emailText);
  assert.ok(email.subject.includes('older than 8 weeks'), `subject: ${email.subject}`);
  assert.ok(email.body.includes('remained in my standing for more than 8 weeks'), `body: ${email.body}`);
  assert.ok(email.body.includes('still affecting it after more than 8 weeks.'), `body: ${email.body}`);
  assert.ok(!email.body.includes('six weeks'), `body: ${email.body}`);
  assert.ok(!email.subject.includes('two months'), `subject: ${email.subject}`);
  assert.ok(!email.body.includes('two months'), `body: ${email.body}`);
});
