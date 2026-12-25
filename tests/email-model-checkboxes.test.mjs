import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/email-model-format.js', 'src/email-model.js']);
const emailText = {overnight: 'overnight', endingAt: 'ending at', startingAt: 'starting at', stationLabel: 'Station:', detailsLabel: 'Details:', signoff: 'Thanks,'};
// A plain copy of a result made in the test context, so deepEqual compares values, not prototypes.
const plain = value => JSON.parse(JSON.stringify(value));
const model = (body, values) => context.FlexEmailModel.emailModel({subject: 'S', body}, values, emailText);

test('a checkbox with another value than a ticked one hides its paragraph', () => {
  const email = model('Hi.{{#if check:a "A"}} Reason.{{else}} None.{{/if}}{{#unless any:check:b}} Day.{{/unless}}', {a: 'yes', b: 'false'});
  assert.equal(email.text().body, 'Hi. None. Day.\n\nThanks,');
  email.follow({a: 'true', b: 'true'});
  assert.equal(email.text().body, 'Hi. Reason.\n\nThanks,');
});

const filled = {station: 'DAX5', details: 'Late van', name: 'Ann'};
for (const [name, body, unticked, ticked] of [
  ['details', 'Hi.{{#if check:a}}{{#if details}} x{{/if}}{{/if}}', 'Hi.\n\nThanks,', 'Hi. x\n\nDetails:\nLate van\n\nThanks,'],
  ['a station in an else', 'Hi.{{#if check:a}} A{{else}}{{#if station}} x{{/if}}{{/if}}', 'Hi. x\n\nStation: DAX5\n\nThanks,', 'Hi. A\n\nThanks,'],
  ['a name in a nested condition', 'Hi.{{#if check:a}}{{#unless check:b}}{{#if name}} x{{/if}}{{/unless}}{{/if}}', 'Hi.\n\nThanks,', 'Hi. x\n\nThanks,\nAnn'],
  ['details used elsewhere too', 'Hi.{{#if check:a}}{{#if details}} x{{/if}}{{/if}}{{#if details}} y{{/if}}', 'Hi. y\n\nDetails:\nLate van\n\nThanks,', 'Hi. x y\n\nDetails:\nLate van\n\nThanks,'],
]) {
  test(`the added lines follow whether a checkbox hides their field: ${name}`, () => {
    const email = model(body, {...filled, a: ''});
    assert.equal(email.text().body, unticked);
    email.follow({...filled, a: 'true'});
    assert.equal(email.text().body, ticked);
    email.follow(filled);
    assert.equal(email.text().body, unticked);
  });
}

// Replaces the first occurrence of `find` in the shown body with `replace`, as a manual edit.
function replaceText(email, find, replace) {
  const start = email.text().body.indexOf(find);
  assert.notEqual(start, -1, `"${find}" is not in the body`);
  email.edit('body', {start, end: start + find.length, text: replace});
}

test('a manual edit that unbinds a condition leaves the added lines as they were', () => {
  const email = model('Hi.{{#if check:a}} Reason.{{else}}{{#if details}} x{{/if}}{{/if}} Bye.', {...filled, a: 'true'});
  assert.equal(email.text().body, 'Hi. Reason. Bye.\n\nThanks,');
  replaceText(email, 'Reason. Bye', 'Cause. See you');
  assert.equal(email.text().body, 'Hi. Cause. See you.\n\nThanks,');
  const restored = context.FlexEmailModel.restoreModel(plain(email.toJSON()), {...filled, a: 'true'}, emailText);
  assert.equal(restored.text().body, 'Hi. Cause. See you.\n\nThanks,');
  email.follow({...filled, a: ''});
  assert.equal(email.text().body, 'Hi. Cause. See you.\n\nThanks,');
});

test('a manual edit that unbinds the only shown condition on a field leaves its added line as it was', () => {
  const email = model('Hi.{{#if check:a}}{{#if details}} x{{/if}}{{/if}}{{#if details}} More.{{/if}} Bye.', filled);
  replaceText(email, 'More. Bye', 'See you');
  assert.equal(email.text().body, 'Hi. See you.\n\nDetails:\nLate van\n\nThanks,');
});

const reasons = {
  subject: 'Late {{req:date}}{{#if check:night}} at night{{/if}}, {{start}}',
  body: `Hello.

{{#if any:check:minor "Minor delay"}}
Only {{req:minutes "5"}} min.

{{/if}}
{{#if any:check:night "Nighttime block"}}
It was dark.

{{/if}}
{{#unless check:minor}}
{{#if station}}
Known station.

{{/if}}
{{/unless}}
{{#if any:details}}
Circumstances:
{{details}}

{{/if}}
Please review.

{{#unless start}}
I do not know the time.
{{/unless}}`,
};

test('the model reads as the generated email for every combination of ticks, also after following them', () => {
  const combinations = [];
  for (const minor of ['', 'true']) for (const night of ['', 'true']) for (const details of ['', 'One\nTwo']) for (const start of ['', '09:00']) {
    combinations.push({date: '2026-10-01', station: 'DAX5', name: 'Ann', minutes: '7', minor, night, details, start});
  }
  const followed = context.FlexEmailModel.emailModel(reasons, {}, emailText);
  for (const values of combinations) {
    const generated = plain(context.FlexTemplating.email(reasons, values, emailText));
    assert.deepEqual(plain(context.FlexEmailModel.emailModel(reasons, values, emailText).text()), generated, JSON.stringify(values));
    followed.follow(values);
    assert.deepEqual(plain(followed.text()), generated, JSON.stringify(values));
  }
  followed.follow({date: '2026-10-01', station: 'DAX5', name: 'Ann', minutes: '7', minor: 'true', night: 'true', details: 'Late', start: '09:00'});
  assert.deepEqual(plain(followed.text()), {
    subject: 'Late October 1, 2026 at night, 9:00 AM',
    body: 'Hello.\n\nOnly 7 min.\n\nIt was dark.\n\nCircumstances:\nLate\n\nPlease review.\n\nThanks,',
  });
});

const reason = 'Hi.\n\n{{#if any:check:minor "Minor delay"}}\nOnly {{req:minutes}} min.\n\n{{/if}}\nBye.';

test('a paragraph the driver unbound across its edge keeps its bound minutes while its checkbox is unticked', () => {
  const email = model(reason, {minor: 'true', minutes: '7'});
  replaceText(email, 'min.\n\nBye', 'minutes. Regards');
  email.follow({minor: '', minutes: '7'});
  assert.equal(email.text().body, 'Hi.\n\nOnly 7 minutes. Regards.\n\nThanks,');
  email.follow({minor: '', minutes: '9'});
  assert.equal(email.text().body, 'Hi.\n\nOnly 9 minutes. Regards.\n\nThanks,');
});

test('a ticked paragraph comes and goes in an email with manual edits, which stay, also after a round trip', () => {
  const email = model(reason, {minor: 'true', minutes: '7'});
  replaceText(email, 'Hi.', 'Hello team.');
  replaceText(email, 'Only', 'Just');
  const saved = context.FlexEmailModelFormat.checkModel(plain(email.toJSON()));
  const block = {if: 'any:check:minor', then: [{m: 'Just'}, {t: ' '}, {v: 'req:minutes'}, {t: ' min.\n\n'}], else: []};
  assert.deepEqual(plain(saved.body).find(part => part.if), block);
  const restored = context.FlexEmailModel.restoreModel(plain(saved), {minutes: '7'}, emailText);
  for (const edited of [email, restored]) {
    edited.follow({minor: '', minutes: '7'});
    assert.equal(edited.text().body, 'Hello team.\n\nBye.\n\nThanks,');
    edited.follow({minor: 'true', minutes: '8'});
    assert.equal(edited.text().body, 'Hello team.\n\nJust 8 min.\n\nBye.\n\nThanks,');
  }
});
