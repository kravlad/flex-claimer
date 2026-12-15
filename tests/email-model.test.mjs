import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const context = vm.createContext({});
context.window = context;
for (const file of ['vendor/handlebars.min.js', 'src/templating.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
}
const templating = context.FlexTemplating;
const emailText = {overnight: 'overnight', endingAt: 'ending at', stationLabel: 'Station:', detailsLabel: 'Details:', signoff: 'Thanks,'};
// A plain copy of a result made in the test context, so deepEqual compares values, not prototypes.
const plain = value => JSON.parse(JSON.stringify(value));
const model = (subject, body, values) => templating.emailModel({subject, body}, values, emailText);
const text = email => plain(email.text());

// The built-in templates as the build reads them: the subject from the front matter, the body after it, trimmed.
const builtins = fs.readdirSync(path.join(root, 'templates'), {recursive: true}).filter(file => file.endsWith('.md')).map(file => {
  const [, front, body] = fs.readFileSync(path.join(root, 'templates', file), 'utf8').replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  return {file, subject: front.match(/^subject:(.*)$/m)[1].trim(), body: body.trim()};
});
const fieldSets = [
  {},
  {date: '2026-10-01', start: '09:00', end: '17:30', station: 'DAX5', name: 'Ann', details: 'Late van', minutes: '7'},
  {date: '2026-10-01', end: '06:00', details: 'Line one\nLine two'},
  {start: '22:00', end: '06:00', station: ' DAX5 ', name: ' ', minutes: ''},
];

for (const template of builtins) {
  test(`a model without manual edits reads as the generated email: ${template.file}`, () => {
    for (const values of fieldSets) {
      assert.deepEqual(text(templating.emailModel(template, values, emailText)), plain(templating.email(template, values, emailText)));
    }
  });
}

const oct1 = {date: '2026-10-01'}, oct2 = {date: '2026-10-02'};
// Replaces the first occurrence of `find` (after `from`) in the shown text of a part with `replace`, as a manual edit.
function replaceText(email, part, find, replace, from = 0) {
  const start = email.text()[part].indexOf(find, from);
  assert.notEqual(start, -1, `"${find}" is not in the ${part}`);
  email.edit(part, start, start + find.length, replace);
}
// Inserts text at a position of the shown text of a part, as a manual edit.
const insert = (email, part, at, inserted) => email.edit(part, at, at, inserted);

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

test('the untouched parts of an edited email read as the template generates them, blank lines and trimming included', () => {
  const template = {subject: 'S', body: '{{#if minutes}}\nUp to {{minutes}} min.\n{{/if}}\nHello.\n\n{{#unless start}}\nNo start.\n{{/unless}}'};
  const email = templating.emailModel(template, {}, emailText);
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

test('text typed at the end of a conditional paragraph that ends the email body goes into the paragraph', () => {
  const email = model('S', 'Hi.\n{{#unless start}}\nNo start.\n{{/unless}}', {});
  insert(email, 'body', 'Hi.\nNo start.'.length, ' Sorry.');
  assert.equal(email.text().body, 'Hi.\nNo start. Sorry.\n\nThanks,');
  email.follow({start: '09:00'});
  assert.equal(email.text().body, 'Hi.\n\nThanks,');
});

test('a manual edit of the subject survives field changes', () => {
  const email = model('Late on {{date}}', 'B', oct1);
  replaceText(email, 'subject', 'Late', 'Very late');
  email.follow(oct2);
  assert.equal(email.text().subject, 'Very late on October 2, 2026');
});

// Replaces the shown text from start to end with `inserted` and checks that the email then reads exactly as the text
// the driver sees after the edit.
function checkEdit(template, values, part, start, end, inserted) {
  const email = templating.emailModel(template, values, emailText);
  const before = email.text()[part];
  email.edit(part, start, end, inserted);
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
  const restored = templating.restoreModel(json, oct2, emailText);
  assert.deepEqual(text(restored), {subject: 'Late October 2, 2026', body: 'Hello.\n\nI do not know when it started.\nBye.\n\nThanks,'});
  assert.equal(restored.edited, true);
  assert.deepEqual(plain(templating.checkModel(json)), json);
});

test('a serialized model keeps the comma of a start time, its conditions, unbound values and the added lines', () => {
  const email = model('{{date}}, {{start}} {{#if station}}at {{station}}{{else}}-{{/if}}', 'Hi {{details}}.', {...oct1, station: 'DAX5', details: 'x'});
  replaceText(email, 'subject', 'October', 'Oct');
  const restored = templating.restoreModel(JSON.parse(JSON.stringify(email)), {start: '09:00', details: 'x', name: 'Ann'}, emailText);
  assert.deepEqual(text(restored), {subject: 'Oct 1, 2026, 9:00 AM -', body: 'Hi x.\n\nThanks,'});
});

test('a serialized model that fails its check is not restored', () => {
  const json = JSON.parse(JSON.stringify(editedModel()));
  const damaged = [
    null, [], 'model', {...json, fields: 'date'}, {...json, fields: ['req:date']}, {...json, fields: ['block']}, {...json, subject: {}},
    {...json, body: undefined}, {...json, tail: [{t: 'x'}]}, {...json, tail: [{add: 'phone'}]}, {...json, subject: [{add: 'station'}]},
    {...json, subject: [{v: 'constructor'}]}, {...json, subject: [{v: 'date', p: ', '}]}, {...json, subject: [{v: 'start', p: 'x'}]},
    {...json, subject: [{t: 1}]}, {...json, subject: [{t: 'a', m: 'b'}]}, {...json, subject: [{each: 'date', then: [], else: []}]},
    {...json, subject: [{if: 'date', then: [{q: 1}], else: []}]}, {...json, subject: [{if: 'date', then: []}]}, {...json, extra: 1},
  ];
  for (const value of damaged) {
    assert.equal(templating.checkModel(value), null, JSON.stringify(value));
    assert.equal(templating.restoreModel(value, {}, emailText), null);
  }
  let deep = [];
  for (let level = 0; level < 100000; level++) deep = [{if: 'date', then: deep, else: []}];
  assert.equal(templating.checkModel({...json, subject: deep}), null);
});

test('the literal texts of a serialized model can be mapped, hidden branches included, bound values aside', () => {
  const json = JSON.parse(JSON.stringify(editedModel()));
  const mapped = templating.mapModelText(json, value => value.toUpperCase());
  const restored = templating.restoreModel(mapped, {start: '09:00', ...oct2}, emailText);
  assert.deepEqual(text(restored), {subject: 'LATE October 2, 2026', body: 'HELLO.\n\nBYE.\n\nThanks,'});
  restored.follow({});
  assert.equal(restored.text().body, 'HELLO.\n\nI DO NOT KNOW WHEN IT STARTED.\nBYE.\n\nThanks,');
});

test('a model of plain text has no bound values and counts as edited', () => {
  const email = templating.textModel('Subject {{date}}', 'Body\n');
  email.follow(oct2);
  assert.deepEqual(text(email), {subject: 'Subject {{date}}', body: 'Body\n'});
  assert.equal(email.edited, true);
  insert(email, 'body', 4, '!');
  assert.equal(email.text().body, 'Body!\n');
});

test('the edit range of an input comes from the selection the driver changed', () => {
  const range = (...args) => plain(templating.editRange(...args));
  assert.deepEqual(range('aab', 'aaab', {start: 2, end: 2}, 'insertText'), {start: 2, end: 2, text: 'a'});
  assert.deepEqual(range('aab', 'aaab', {start: 0, end: 0}, 'insertText'), {start: 0, end: 0, text: 'a'});
  assert.deepEqual(range('xaa', 'xa', {start: 2, end: 2}, 'deleteContentBackward'), {start: 1, end: 2, text: ''});
  assert.deepEqual(range('xaa', 'xa', {start: 1, end: 1}, 'deleteContentForward'), {start: 1, end: 2, text: ''});
  assert.deepEqual(range('one two', 'one ', {start: 7, end: 7}, 'deleteWordBackward'), {start: 4, end: 7, text: ''});
  assert.deepEqual(range('one two', 'one 2', {start: 4, end: 7}, 'insertText'), {start: 4, end: 7, text: '2'});
  assert.deepEqual(range('one two', 'one', {start: 3, end: 7}, 'deleteContentBackward'), {start: 3, end: 7, text: ''});
});

test('the edit range falls back to comparing the texts when the selection does not explain the change', () => {
  const range = (...args) => plain(templating.editRange(...args));
  assert.deepEqual(range('abc', 'aXc', {start: 0, end: 0}, 'historyUndo'), {start: 1, end: 2, text: 'X'});
  assert.deepEqual(range('abc', 'abc', undefined, 'historyRedo'), {start: 3, end: 3, text: ''});
  assert.deepEqual(range('aab', 'aaab'), {start: 2, end: 2, text: 'a'});
});
