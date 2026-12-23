import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {readTemplates} from './helpers/templates.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const context = vm.createContext({});
context.window = context;
for (const file of ['vendor/handlebars.min.js', 'src/templating.js', 'src/email-model-format.js', 'src/email-model.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
}
const templating = context.FlexTemplating;
const emailModels = context.FlexEmailModel;
const formats = context.FlexEmailModelFormat;
const emailText = {overnight: 'overnight', endingAt: 'ending at', startingAt: 'starting at', stationLabel: 'Station:', detailsLabel: 'Details:', signoff: 'Thanks,'};
// A plain copy of a result made in the test context, so deepEqual compares values, not prototypes.
const plain = value => JSON.parse(JSON.stringify(value));
const model = (subject, body, values) => emailModels.emailModel({subject, body}, values, emailText);
const text = email => plain(email.text());

// The built-in templates as the build reads them: the subject from the front matter, the body after it, trimmed.
const builtins = readTemplates();
const fieldSets = [
  {},
  {date: '2026-10-01', start: '09:00', end: '17:30', station: 'DAX5', name: 'Ann', details: 'Late van', minutes: '7'},
  {date: '2026-10-01', end: '06:00', details: 'Line one\nLine two'},
  {start: '22:00', end: '06:00', station: ' DAX5 ', name: ' ', minutes: ''},
];

for (const template of builtins) {
  test(`a model without manual edits reads as the generated email: ${template.file}`, () => {
    for (const values of fieldSets) {
      assert.deepEqual(text(emailModels.emailModel(template, values, emailText)), plain(templating.email(template, values, emailText)));
    }
  });
}

const oct1 = {date: '2026-10-01'}, oct2 = {date: '2026-10-02'};
// Replaces the first occurrence of `find` (after `from`) in the shown text of a part with `replace`, as a manual edit.
function replaceText(email, part, find, replace, from = 0) {
  const start = email.text()[part].indexOf(find, from);
  assert.notEqual(start, -1, `"${find}" is not in the ${part}`);
  email.edit(part, {start, end: start + find.length, text: replace});
}
// Inserts text at a position of the shown text of a part, as a manual edit.
const insert = (email, part, at, inserted) => email.edit(part, {start: at, end: at, text: inserted});

test('a model follows new field values', () => {
  const email = model('Late {{date}}', 'On {{date}}.', oct1);
  email.follow(oct2);
  assert.deepEqual(text(email), {subject: 'Late October 2, 2026', body: 'On October 2, 2026.\n\nThanks,'});
  assert.equal(email.edited, false);
});

test('manual edits outside bound values stay when the fields change', () => {
  const email = model('Late {{date}}', 'Hello.\n\nOn {{date}} I was late.', oct1);
  replaceText(email, 'body', 'Hello.', 'Hi team,');
  replaceText(email, 'body', ' I was late', ' my van broke');
  email.follow(oct2);
  assert.equal(email.text().body, 'Hi team,\n\nOn October 2, 2026 my van broke.\n\nThanks,');
  assert.equal(email.edited, true);
});

test('a bound value retyped by the driver keeps their text while the other references follow the field', () => {
  const email = model('{{date}}', 'From {{date}} to {{date}}.', oct1);
  replaceText(email, 'body', 'October 1, 2026', 'Oct 1');
  email.follow(oct2);
  assert.deepEqual(text(email), {subject: 'October 2, 2026', body: 'From Oct 1 to October 2, 2026.\n\nThanks,'});
});

test('an edit inside a bound value unbinds it', () => {
  const email = model('S', 'On {{date}}.', oct1);
  insert(email, 'body', 'On Oct'.length, '.');
  email.follow(oct2);
  assert.equal(email.text().body, 'On Oct.ober 1, 2026.\n\nThanks,');
});

test('a bound value deleted by the driver stays deleted', () => {
  const email = model('S', 'On {{date}}, late.', oct1);
  replaceText(email, 'body', 'On October 1, 2026, ', '');
  email.follow(oct2);
  assert.equal(email.text().body, 'late.\n\nThanks,');
});

test('text typed right before or right after a bound value stays outside it and the value stays bound', () => {
  const email = model('S', 'On {{date}}.', oct1);
  insert(email, 'body', 'On '.length, 'Monday, ');
  insert(email, 'body', 'On Monday, October 1, 2026'.length, ' 2026');
  email.follow(oct2);
  assert.equal(email.text().body, 'On Monday, October 2, 2026 2026.\n\nThanks,');
});

test('text typed between two adjacent bound values stays outside both', () => {
  const email = model('{{date}}{{station}}', 'B', {...oct1, station: 'DAX5'});
  insert(email, 'subject', 'October 1, 2026'.length, ' at ');
  email.follow({...oct2, station: 'DCK6'});
  assert.equal(email.text().subject, 'October 2, 2026 at DCK6');
});

test('a manual edit that covers several bound values unbinds each of them', () => {
  const email = model('{{station}} on {{date}}', 'B', {...oct1, station: 'DAX5'});
  replaceText(email, 'subject', 'AX5 on Oct', 'x');
  email.follow({...oct2, station: 'DCK6'});
  assert.equal(email.text().subject, 'Dxober 1, 2026');
});

test('an empty bound value inside a deleted range is unbound, one at its edge stays bound', () => {
  const email = model('A {{station}} B {{details}}', 'Body', {});
  replaceText(email, 'subject', 'A  B', 'C');
  email.follow({station: 'DAX5', details: 'Late'});
  assert.equal(email.text().subject, 'C Late');
});

const unknownStart = 'Hi.\n\n{{#unless start}}\nI do not know the start time.\n{{/unless}}\nBye.';

test('a paragraph a condition shows appears and disappears with its field in an edited email', () => {
  const email = model('S', unknownStart, {});
  replaceText(email, 'body', 'Hi.', 'Hello.');
  assert.equal(email.text().body, 'Hello.\n\nI do not know the start time.\nBye.\n\nThanks,');
  email.follow({start: '09:00'});
  assert.equal(email.text().body, 'Hello.\n\nBye.\n\nThanks,');
  email.follow({});
  assert.equal(email.text().body, 'Hello.\n\nI do not know the start time.\nBye.\n\nThanks,');
});

test('manual edits inside a conditional paragraph come back with it', () => {
  const email = model('S', unknownStart, {});
  replaceText(email, 'body', 'the start time', 'when it started');
  email.follow({start: '09:00'});
  assert.equal(email.text().body, 'Hi.\n\nBye.\n\nThanks,');
  email.follow({});
  assert.equal(email.text().body, 'Hi.\n\nI do not know when it started.\nBye.\n\nThanks,');
});

test('the else branch of a condition switches with its field in an edited email', () => {
  const email = model('{{#if station}}At {{station}}{{else}}No station{{/if}}, late', 'B', {});
  replaceText(email, 'subject', 'late', 'very late');
  email.follow({station: 'DAX5'});
  assert.equal(email.text().subject, 'At DAX5, very late');
  email.follow({});
  assert.equal(email.text().subject, 'No station, very late');
});

test('text typed right after a conditional paragraph stays outside it', () => {
  const email = model('A{{#if station}} at {{station}}{{/if}}.', 'B', {station: 'DAX5'});
  insert(email, 'subject', 'A at DAX5'.length, '!');
  email.follow({});
  assert.equal(email.text().subject, 'A!.');
});

test('a manual edit across the edge of a conditional paragraph unbinds it and keeps the text given to it', () => {
  const email = model('S', unknownStart, {});
  replaceText(email, 'body', '.\n\nI do not', ', I do not');
  email.follow({start: '09:00'});
  assert.equal(email.text().body, 'Hi, I do not know the start time.\nBye.\n\nThanks,');
});

test('bound values inside a conditional paragraph follow their fields, also after the paragraph is unbound', () => {
  const email = model('Late {{#if station}}at {{station}} on {{date}}{{/if}}', 'B', {...oct1, station: 'DAX5'});
  assert.equal(email.text().subject, 'Late at DAX5 on October 1, 2026');
  insert(email, 'subject', 'Late at DAX5'.length, ' today');
  email.follow({...oct2, station: 'DCK6'});
  assert.equal(email.text().subject, 'Late at DCK6 today on October 2, 2026');
  replaceText(email, 'subject', 'Late at', 'Late, seen at');
  email.follow({...oct1, station: ''});
  assert.equal(email.text().subject, 'Late, seen at  today on October 1, 2026');
});

test('the station line, the details and the sign-off follow their fields in an edited email', () => {
  const email = model('{{station}} {{details}} {{name}}', 'Hello.', {});
  replaceText(email, 'body', 'Hello.', 'Hi.');
  email.follow({station: 'DAX5', details: 'Late van', name: 'Ann'});
  assert.equal(email.text().body, 'Hi.\n\nStation: DAX5\n\nDetails:\nLate van\n\nThanks,\nAnn');
  email.follow({station: '', details: 'Flat tyre', name: 'Bo'});
  assert.equal(email.text().body, 'Hi.\n\nDetails:\nFlat tyre\n\nThanks,\nBo');
  email.follow({});
  assert.equal(email.text().body, 'Hi.\n\nThanks,');
});

test('an added line retyped by the driver keeps their text, and text typed after the last line stays outside it', () => {
  const email = model('{{station}} {{name}}', 'Hello.', {station: 'DAX5', name: 'Ann'});
  replaceText(email, 'body', 'Station: DAX5', 'Station DAX5 (north)');
  insert(email, 'body', email.text().body.length, '\nPS: call me.');
  email.follow({station: 'DCK6', name: 'Bo'});
  assert.equal(email.text().body, 'Hello.\n\nStation DAX5 (north)\n\nThanks,\nBo\nPS: call me.');
});

test('the comma before an empty start time appears and disappears with the start time in an edited email', () => {
  const email = model('Late {{date}}, {{start}}', 'B', oct1);
  replaceText(email, 'subject', 'Late', 'Late block');
  assert.equal(email.text().subject, 'Late block October 1, 2026');
  email.follow({...oct1, start: '09:00'});
  assert.equal(email.text().subject, 'Late block October 1, 2026, 9:00 AM');
  email.follow(oct2);
  assert.equal(email.text().subject, 'Late block October 2, 2026');
});

test('the block, its overnight note and its "ending at" wording follow the date and the times in an edited email', () => {
  const email = model('Late: {{block}}', 'B', {...oct1, start: '09:00', end: '17:00'});
  replaceText(email, 'subject', 'Late:', 'Block');
  email.follow({...oct2, start: '22:00', end: '06:00'});
  assert.equal(email.text().subject, 'Block October 2, 2026, 10:00 PM–6:00 AM (overnight)');
  email.follow({...oct2, end: '06:00'});
  assert.equal(email.text().subject, 'Block October 2, 2026 (ending at 6:00 AM)');
});

test('the block start follows the date and the start in an edited email', () => {
  const email = model('S', 'Hello.\n\nMy block on {{blockStart}}.', {...oct1, start: '09:00'});
  replaceText(email, 'body', 'Hello.', 'Hi.');
  email.follow({...oct2, start: '22:00'});
  assert.equal(email.text().body, 'Hi.\n\nMy block on October 2, 2026, starting at 10:00 PM.\n\nThanks,');
  email.follow(oct2);
  assert.equal(email.text().body, 'Hi.\n\nMy block on October 2, 2026.\n\nThanks,');
});

test('the untouched parts of an edited email read as the template generates them, blank lines and trimming included', () => {
  const template = {subject: 'S', body: '{{#if minutes}}\nUp to {{minutes}} min.\n{{/if}}\nHello.\n\n{{#unless start}}\nNo start.\n{{/unless}}'};
  const email = emailModels.emailModel(template, {}, emailText);
  replaceText(email, 'body', 'Hello.', 'Hi.');
  for (const values of [{minutes: '5'}, {start: '09:00'}, {minutes: '5', start: '09:00'}, {}]) {
    email.follow(values);
    assert.equal(email.text().body, templating.email(template, values, emailText).body.replace('Hello.', 'Hi.'));
  }
});

test('deleting the text at the end of the email body keeps the blank lines before it', () => {
  const email = model('S', 'Hello.\n\nWorld.', {});
  replaceText(email, 'body', 'World.', '');
  assert.equal(email.text().body, 'Hello.\n\n\n\nThanks,');
});

test('text typed at the end of a conditional paragraph that ends the email body stays after the paragraph', () => {
  const email = model('S', 'Hi.\n{{#unless start}}\nNo start.\n{{/unless}}', {});
  insert(email, 'body', 'Hi.\nNo start.'.length, ' Sorry.');
  assert.equal(email.text().body, 'Hi.\nNo start. Sorry.\n\nThanks,');
  email.follow({start: '09:00'});
  assert.equal(email.text().body, 'Hi. Sorry.\n\nThanks,');
  email.follow({});
  assert.equal(email.text().body, 'Hi.\nNo start. Sorry.\n\nThanks,');
});

test('text typed after a conditional paragraph that ends the email body and then deleted leaves the paragraph bound', () => {
  const email = model('S', 'Hi.\n{{#unless start}}\nNo start.\n{{/unless}}', {});
  insert(email, 'body', 'Hi.\nNo start.'.length, ' Sorry.');
  replaceText(email, 'body', ' Sorry.', '');
  assert.equal(email.text().body, 'Hi.\nNo start.\n\nThanks,');
  email.follow({start: '09:00'});
  assert.equal(email.text().body, 'Hi.\n\nThanks,');
  email.follow({});
  assert.equal(email.text().body, 'Hi.\nNo start.\n\nThanks,');
});

test('text typed at the start of the email body before a conditional paragraph with hidden leading whitespace stays before the paragraph', () => {
  const email = model('S', '{{#if start}}\n\nStarted.\n{{/if}}\nHi.', {start: '09:00'});
  insert(email, 'body', 0, 'Note: ');
  assert.equal(email.text().body, 'Note: Started.\nHi.\n\nThanks,');
  email.follow({});
  assert.equal(email.text().body, 'Note: Hi.\n\nThanks,');
  email.follow({start: '09:00'});
  assert.equal(email.text().body, 'Note: Started.\nHi.\n\nThanks,');
});

test('text typed at the start of the email body before a conditional paragraph and then deleted leaves the paragraph bound', () => {
  const email = model('S', '{{#if start}}\n\nStarted.\n{{/if}}\nHi.', {start: '09:00'});
  insert(email, 'body', 0, 'Note: ');
  replaceText(email, 'body', 'Note: ', '');
  assert.equal(email.text().body, 'Started.\nHi.\n\nThanks,');
  email.follow({});
  assert.equal(email.text().body, 'Hi.\n\nThanks,');
  email.follow({start: '09:00'});
  assert.equal(email.text().body, 'Started.\nHi.\n\nThanks,');
  insert(email, 'body', 0, 'PS: ');
  assert.equal(email.text().body, 'PS: Started.\nHi.\n\nThanks,');
  email.follow({});
  assert.equal(email.text().body, 'PS: Hi.\n\nThanks,');
});

test('a manual edit of the subject survives field changes', () => {
  const email = model('Late on {{date}}', 'B', oct1);
  replaceText(email, 'subject', 'Late', 'Very late');
  email.follow(oct2);
  assert.equal(email.text().subject, 'Very late on October 2, 2026');
});

test('a value with line breaks reads as one line in the subject and stays bound after text typed after it', () => {
  const email = model('Late {{details}}', 'B', {details: 'Line one\nLine two'});
  assert.equal(email.text().subject, 'Late Line one Line two');
  insert(email, 'subject', 'Late Line one Line two'.length, '!');
  email.follow({details: 'Gate\nclosed'});
  assert.equal(email.text().subject, 'Late Gate closed!');
});

test('an edit that changes nothing leaves the email without manual edits', () => {
  const email = model('Late {{date}}', 'On {{date}}.', oct1);
  insert(email, 'body', 0, '');
  insert(email, 'subject', 'Late'.length, '');
  assert.equal(email.edited, false);
  email.follow(oct2);
  assert.deepEqual(text(email), {subject: 'Late October 2, 2026', body: 'On October 2, 2026.\n\nThanks,'});
});

// Replaces the shown text from start to end with `inserted` and checks that the email then reads exactly as the text
// the driver sees after the edit.
function checkEdit(template, values, part, start, end, inserted) {
  const email = emailModels.emailModel(template, values, emailText);
  const before = email.text()[part];
  email.edit(part, {start, end, text: inserted});
  assert.equal(email.text()[part], before.slice(0, start) + inserted + before.slice(end), `${part} ${start}-${end} "${inserted}"`);
}

for (const template of builtins) {
  test(`every manual edit reads exactly as the driver typed it: ${template.file}`, () => {
    for (const values of fieldSets.slice(0, 3)) {
      const shown = templating.email(template, values, emailText);
      for (const part of ['subject', 'body']) {
        for (let start = 0; start <= shown[part].length; start += 5) {
          checkEdit(template, values, part, start, start, '#');
          checkEdit(template, values, part, start, Math.min(shown[part].length, start + 9), '');
          checkEdit(template, values, part, start, Math.min(shown[part].length, start + 3), '\n');
        }
      }
    }
  });
}

// An edited model of the unknownStart body with a {{date}} subject: a manual edit inside the paragraph, hidden by a
// start time, and one outside it.
function editedModel() {
  const email = model('Late {{date}}', unknownStart, oct1);
  replaceText(email, 'body', 'the start time', 'when it started');
  replaceText(email, 'body', 'Hi.', 'Hello.');
  email.follow({...oct1, start: '09:00'});
  return email;
}

test('a serialized model restores with its manual edits, its hidden ones included, and follows the new fields', () => {
  const json = JSON.parse(JSON.stringify(editedModel()));
  const restored = emailModels.restoreModel(json, oct2, emailText);
  assert.deepEqual(text(restored), {subject: 'Late October 2, 2026', body: 'Hello.\n\nI do not know when it started.\nBye.\n\nThanks,'});
  assert.equal(restored.edited, true);
  assert.deepEqual(plain(formats.checkModel(json)), json);
});

test('a serialized model keeps the comma of a start time, its conditions, unbound values and the added lines', () => {
  const email = model('{{date}}, {{start}} {{#if station}}at {{station}}{{else}}-{{/if}}', 'Hi {{details}}.', {...oct1, station: 'DAX5', details: 'x'});
  replaceText(email, 'subject', 'October', 'Oct');
  const restored = emailModels.restoreModel(JSON.parse(JSON.stringify(email)), {start: '09:00', details: 'x', name: 'Ann'}, emailText);
  assert.deepEqual(text(restored), {subject: 'Oct 1, 2026, 9:00 AM -', body: 'Hi x.\n\nThanks,'});
});

test('a serialized model keeps text typed after a conditional paragraph that ends the email body reading as typed', () => {
  const email = model('S', 'Hi.\n{{#unless start}}\nNo start.\n{{/unless}}', {});
  insert(email, 'body', 'Hi.\nNo start.'.length, ' Sorry.');
  const restored = emailModels.restoreModel(plain(email.toJSON()), {}, emailText);
  assert.equal(restored.text().body, 'Hi.\nNo start. Sorry.\n\nThanks,');
  restored.follow({start: '09:00'});
  assert.equal(restored.text().body, 'Hi. Sorry.\n\nThanks,');
});

test('a serialized model keeps text typed at the start of the email body before a conditional paragraph reading as typed', () => {
  const email = model('S', '{{#if start}}\n\nStarted.\n{{/if}}\nHi.', {start: '09:00'});
  insert(email, 'body', 0, 'Note: ');
  const restored = emailModels.restoreModel(plain(email.toJSON()), {start: '09:00'}, emailText);
  assert.equal(restored.text().body, 'Note: Started.\nHi.\n\nThanks,');
  restored.follow({});
  assert.equal(restored.text().body, 'Note: Hi.\n\nThanks,');
});

test('a serialized model holds manual text that hides the whitespace before it only as {m, h: true} outside the tail', () => {
  const json = plain(editedModel().toJSON());
  for (const item of [{m: 'x', h: false}, {m: 'x', h: 'yes'}]) {
    assert.equal(formats.checkModel({...json, body: [item]}), null, JSON.stringify(item));
  }
  assert.equal(formats.checkModel({...json, tail: [{m: 'x', h: true}]}), null);
  assert.deepEqual(plain(formats.checkModel({...json, body: [{m: 'x', h: true}]})).body, [{m: 'x', h: true}]);
});

test('a serialized model holds manual text that hides the whitespace after it only as {m, a: true} outside the tail', () => {
  const json = plain(editedModel().toJSON());
  for (const item of [{m: 'x', a: false}, {m: 'x', a: 'yes'}]) {
    assert.equal(formats.checkModel({...json, body: [item]}), null, JSON.stringify(item));
  }
  assert.equal(formats.checkModel({...json, tail: [{m: 'x', a: true}]}), null);
  assert.deepEqual(plain(formats.checkModel({...json, body: [{m: 'x', a: true}]})).body, [{m: 'x', a: true}]);
});

test('a serialized model that fails its check is not restored', () => {
  const json = JSON.parse(JSON.stringify(editedModel()));
  const damaged = [
    null, [], 'model', {...json, fields: 'date'}, {...json, fields: ['req:date']}, {...json, fields: ['block']}, {...json, fields: ['blockStart']}, {...json, subject: {}},
    {...json, body: undefined}, {...json, tail: [{t: 'x'}]}, {...json, tail: [{add: 'phone'}]}, {...json, subject: [{add: 'station'}]},
    {...json, subject: [{v: 'constructor'}]}, {...json, subject: [{v: 'date', p: ', '}]}, {...json, subject: [{v: 'start', p: 'x'}]},
    {...json, subject: [{t: 1}]}, {...json, subject: [{t: 'a', m: 'b'}]}, {...json, subject: [{each: 'date', then: [], else: []}]},
    {...json, subject: [{if: 'date', then: [{q: 1}], else: []}]}, {...json, subject: [{if: 'date', then: []}]}, {...json, extra: 1},
  ];
  for (const value of damaged) {
    assert.equal(formats.checkModel(value), null, JSON.stringify(value));
    assert.equal(emailModels.restoreModel(value, {}, emailText), null);
  }
  let deep = [];
  for (let level = 0; level < 100000; level++) deep = [{if: 'date', then: deep, else: []}];
  assert.equal(formats.checkModel({...json, subject: deep}), null);
});

test('the literal texts of a serialized model can be mapped, hidden branches included, bound values aside', () => {
  const json = JSON.parse(JSON.stringify(editedModel()));
  const mapped = formats.mapModelText(json, value => value.toUpperCase());
  const restored = emailModels.restoreModel(mapped, {start: '09:00', ...oct2}, emailText);
  assert.deepEqual(text(restored), {subject: 'LATE October 2, 2026', body: 'HELLO.\n\nBYE.\n\nThanks,'});
  restored.follow({});
  assert.equal(restored.text().body, 'HELLO.\n\nI DO NOT KNOW WHEN IT STARTED.\nBYE.\n\nThanks,');
});

test('mapping the literal texts of a serialized model keeps manual text hiding the whitespace before it', () => {
  const json = plain(editedModel().toJSON());
  const mapped = plain(formats.mapModelText({...json, body: [{t: 'a'}, {m: 'b', h: true}]}, value => value.toUpperCase()));
  assert.deepEqual(mapped.body, [{t: 'A'}, {m: 'B', h: true}]);
});

test('mapping the literal texts of a serialized model keeps manual text hiding the whitespace after it', () => {
  const json = plain(editedModel().toJSON());
  const mapped = plain(formats.mapModelText({...json, body: [{m: 'a', a: true}, {t: 'b'}]}, value => value.toUpperCase()));
  assert.deepEqual(mapped.body, [{m: 'A', a: true}, {t: 'B'}]);
});

test('a model of plain text has no bound values and counts as edited', () => {
  const email = emailModels.textModel('Subject {{date}}', 'Body\n');
  email.follow(oct2);
  assert.deepEqual(text(email), {subject: 'Subject {{date}}', body: 'Body\n'});
  assert.equal(email.edited, true);
  insert(email, 'body', 4, '!');
  assert.equal(email.text().body, 'Body!\n');
});

test('an empty model has no text, no added lines and no manual edits until the driver writes in it', () => {
  const email = emailModels.emptyModel();
  email.follow(oct2);
  assert.deepEqual(text(email), {subject: '', body: ''});
  assert.equal(email.edited, false);
  insert(email, 'subject', 0, 'Gate');
  insert(email, 'body', 0, 'It is locked.');
  assert.deepEqual(text(email), {subject: 'Gate', body: 'It is locked.'});
  assert.equal(email.edited, true);
});

test('the edit range of an input comes from the selection the driver changed', () => {
  const range = (...args) => plain(emailModels.editRange(...args));
  assert.deepEqual(range('aab', 'aaab', {start: 2, end: 2}, 'insertText'), {start: 2, end: 2, text: 'a'});
  assert.deepEqual(range('aab', 'aaab', {start: 0, end: 0}, 'insertText'), {start: 0, end: 0, text: 'a'});
  assert.deepEqual(range('xaa', 'xa', {start: 2, end: 2}, 'deleteContentBackward'), {start: 1, end: 2, text: ''});
  assert.deepEqual(range('xaa', 'xa', {start: 1, end: 1}, 'deleteContentForward'), {start: 1, end: 2, text: ''});
  assert.deepEqual(range('one two', 'one ', {start: 7, end: 7}, 'deleteWordBackward'), {start: 4, end: 7, text: ''});
  assert.deepEqual(range('one two', 'one 2', {start: 4, end: 7}, 'insertText'), {start: 4, end: 7, text: '2'});
  assert.deepEqual(range('one two', 'one', {start: 3, end: 7}, 'deleteContentBackward'), {start: 3, end: 7, text: ''});
});

test('the edit range falls back to comparing the texts when the selection does not explain the change', () => {
  const range = (...args) => plain(emailModels.editRange(...args));
  assert.deepEqual(range('abc', 'aXc', {start: 0, end: 0}, 'historyUndo'), {start: 1, end: 2, text: 'X'});
  assert.deepEqual(range('abc', 'abc', undefined, 'historyRedo'), {start: 3, end: 3, text: ''});
  assert.deepEqual(range('aab', 'aaab'), {start: 2, end: 2, text: 'a'});
});
