import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js']);
const templating = context.FlexTemplating;
// A plain copy of a result made in the test context, so deepEqual compares values, not prototypes.
const plain = value => JSON.parse(JSON.stringify(value));

test('any: is accepted on custom and standard variables, in text and in conditions, and renders the plain value', () => {
  const source = '{{any:day "Monday"}} {{any:station}} {{any:block}}{{#if any:day}} yes{{/if}}{{#unless any:station}} no{{/unless}}';
  assert.equal(templating.check(source), null);
  assert.equal(templating.render(source, {day: 'Friday', station: 'DAX5', block: 'October 1, 2026'}), 'Friday DAX5 October 1, 2026 yes');
  assert.equal(templating.render(source, {day: '', station: '', block: ''}), '   no');
});

test('a condition on a checkbox, with or without a label, holds only while the checkbox is ticked', () => {
  const source = '{{#if check:traffic "Traffic congestion"}}Jam.{{else}}Clear.{{/if}}{{#unless any:check:night}} Day.{{/unless}}{{#if any:check:night "Night"}} Night.{{/if}}';
  assert.equal(templating.check(source), null);
  assert.equal(templating.ticked, 'true');
  assert.equal(templating.render(source, {traffic: 'true', night: ''}), 'Jam. Day.');
  assert.equal(templating.render(source, {traffic: '', night: 'true'}), 'Clear. Night.');
  assert.equal(templating.render(source, {traffic: 'yes', night: 'false'}), 'Clear. Day.');
});

// Runs one test per case: [name, sources, the problem check() reports, or null].
function checks(cases) {
  for (const [name, sources, problem] of cases) test(name, () => assert.deepEqual(plain(templating.check(...sources)), problem));
}
checks([
  ['a quoted text after a text field condition is an error', ['Hi {{#if day "Day"}}a{{/if}}'], {message: 'Template error: ', detail: '{{#if day "Day"}}'}],
  ['a quoted text after an any: text field condition is an error', ['{{#unless any:day "Day"}}a{{/unless}}'], {message: 'Template error: ', detail: '{{#unless any:day "Day"}}'}],
  ['a quoted text after a req: text field condition is an error', ['{{#if req:day "Day"}}a{{/if}}'], {message: 'Template error: ', detail: '{{#if req:day "Day"}}'}],
  ['two labels are an error', ['{{#if check:x "A" "B"}}a{{/if}}'], {message: 'Template error: ', detail: '{{#if check:x "A" "B"}}'}],
  ['a label that is not quoted is an error', ['{{#if check:x traffic}}a{{/if}}'], {message: 'Template error: ', detail: '{{#if check:x traffic}}'}],
  ['a number as a label is an error', ['{{#if check:x 5}}a{{/if}}'], {message: 'Template error: ', detail: '{{#if check:x 5}}'}],
  ['a named label is an error', ['{{#if check:x label="A"}}a{{/if}}'], {message: 'Template error: ', detail: '{{#if check:x label="A"}}'}],
  ['a label without a variable is an error', ['{{#if 5 "A"}}a{{/if}}'], {message: 'Template error: ', detail: '{{#if 5 "A"}}'}],
]);
checks([
  ['a checkbox in the text is an error', ['Hello {{check:x}}!'], {message: 'Checkbox outside a condition: ', detail: '{{check:x}}'}],
  ['an any: checkbox in the text is an error', ['Subject', '{{#if check:x}}{{any:check:x}}{{/if}}'], {message: 'Checkbox outside a condition: ', detail: '{{any:check:x}}'}],
  ['a checkbox with a quoted text in the text is an error', ['{{check:x "Label"}}'], {message: 'Checkbox outside a condition: ', detail: '{{check:x "Label"}}'}],
]);
for (const name of ['any:req:x', 'req:any:x', 'req:check:x', 'check:any:x', 'check:req:x', 'any:any:x', 'check:check:x', 'any:check:any:x', 'any:', 'check:', 'any:check:', 'any:this']) {
  checks([
    [`${name} is an invalid name in the text`, [`{{${name}}}`], {message: 'Invalid variable name: ', detail: `{{${name}}}`}],
    [`${name} is an invalid name in a condition`, [`{{#if ${name}}}a{{/if}}`], {message: 'Invalid variable name: ', detail: `{{#if ${name}}}`}],
  ]);
}
checks(['date', 'start', 'end', 'block', 'blockStart', 'station', 'name', 'details'].map(key =>
  [`a checkbox on the standard variable ${key} is an error`, [`{{#unless any:check:${key} "Label"}}a{{/unless}}`],
    {message: 'Checkbox on a standard variable: ', detail: `{{#unless any:check:${key} "Label"}}`}]));
const mixed = {message: 'Both a checkbox and a text field: ', detail: 'x'};
checks([
  ['a checkbox that is also written into the text is an error', ['{{#if check:x}}{{x}}{{/if}}'], mixed],
  ['a required text field that is also a checkbox is an error', ['{{req:x}}', '{{#if any:check:x}}a{{/if}}'], mixed],
  ['an any: text field with a default that is also a checkbox is an error', ['{{any:x "1"}}', '{{#if check:x}}a{{/if}}'], mixed],
  ['a text field condition on a checkbox is an error', ['{{#if check:x}}a{{/if}}', '{{#unless x}}b{{/unless}}'], mixed],
  ['a checkbox after an any: text field condition is an error', ['{{#if any:x}}a{{/if}}', '{{#unless check:x}}b{{/unless}}'], mixed],
]);
const relabelled = {message: 'Conflicting checkbox labels: ', detail: 'x'};
checks([
  ['two labels of one checkbox in one source are an error', ['{{#if check:x "A"}}a{{/if}}{{#unless any:check:x "B"}}b{{/unless}}'], relabelled],
  ['two labels of one checkbox across the subject and the body are an error', ['{{#if check:x "A"}}a{{/if}}', '{{#if check:x}}b{{/if}}{{#if check:x "B"}}c{{/if}}'], relabelled],
  ['a checkbox may repeat, omit or leave its label blank', ['{{#if check:x "A"}}a{{/if}}', '{{#if check:x}}b{{/if}}{{#unless check:x " "}}c{{/unless}}{{#if any:check:x "A"}}d{{/if}}'], null],
]);

test('fields lists the checkboxes with their labels among the custom fields in template order', () => {
  const rules = templating.fields('{{route}} {{date}}', '{{#if check:minor "Minor delay"}}{{req:minutes "5"}}{{/if}}{{#unless check:night}}{{#if check:jam " "}}{{details}}{{/if}}{{/unless}}{{#if check:minor}}{{note}}{{/if}}{{#if check:night "Night"}}a{{/if}}');
  assert.deepEqual(plain(rules.checkboxes), {minor: 'Minor delay', night: 'Night', jam: ''});
  assert.equal(Object.getPrototypeOf(rules.checkboxes), null);
  assert.deepEqual(plain(rules.visible), ['date', 'details', 'route', 'minor', 'minutes', 'night', 'jam', 'note']);
  assert.deepEqual(plain(rules.required), ['minutes']);
  assert.deepEqual(plain(rules.defaults), {minutes: '5'});
});

for (const [name, subject, body, any] of [
  ['no any: field', '{{req:date}}', '{{#if check:x}}{{day}}{{/if}}', []],
  ['checkboxes, custom and standard fields in order of first appearance', '{{any:zone}}', '{{#if any:check:x "X"}}{{any:day "Monday"}}{{/if}}{{#unless any:details}}a{{/unless}}{{any:zone}}{{any:date}}', ['zone', 'x', 'day', 'details', 'date']],
  ['a derived variable marks each of its fields once', '{{any:end}}', '{{any:blockStart}} {{any:block}}', ['end', 'date', 'start']],
  ['a field marked in one of its references', '{{day}} {{req:day}}', '{{any:day}}', ['day']],
]) {
  test(`fields lists the group of fields marked any: ${name}`, () => {
    assert.deepEqual(plain(templating.fields(subject, body).any), any);
  });
}

const minor = '{{#if any:check:minor "Minor delay"}}{{req:minutes "5"}}{{/if}}';
const branches = '{{#if check:a}}{{one}}{{else}}{{two}}{{/if}}{{#unless check:a}}{{three}}{{else}}{{four}}{{/unless}}';
const nested = '{{#if check:a}}{{#unless check:b}}{{any:station}}{{else}}{{req:one}}{{/unless}}{{/if}}';
const chained = '{{#if check:a}}{{one}}{{else if check:b "B"}}{{two}}{{else}}{{three}}{{/if}}';
for (const [name, subject, body, values, visible, required, any] of [
  ['the minutes are hidden and not required while their checkbox is unticked', 'S', minor, {minor: '', minutes: '7'}, ['minor'], [], ['minor']],
  ['the minutes are shown and required while their checkbox is ticked', 'S', minor, {minor: 'true', minutes: ''}, ['minor', 'minutes'], ['minutes'], ['minor']],
  ['a checkbox without a value is unticked', 'S', minor, {}, ['minor'], [], ['minor']],
  ['a checkbox with another value than a ticked one is unticked', 'S', minor, {minor: 'yes'}, ['minor'], [], ['minor']],
  ['a ticked checkbox shows the body of if and the else of unless', 'S', branches, {a: 'true'}, ['a', 'one', 'four'], [], []],
  ['an unticked checkbox shows the else of if and the body of unless', 'S', branches, {a: ''}, ['a', 'two', 'three'], [], []],
  ['a checkbox in a hidden branch hides its own branches too', 'S', nested, {b: 'true', one: 'x'}, ['a'], [], []],
  ['nested checkboxes, only the outer one ticked', 'S', nested, {a: 'true'}, ['station', 'a', 'b'], [], ['station']],
  ['nested checkboxes, both ticked', 'S', nested, {a: 'true', b: 'true'}, ['a', 'b', 'one'], ['one'], []],
  ['chained conditions, none ticked', 'S', chained, {}, ['a', 'b', 'three'], [], []],
  ['chained conditions, the second ticked', 'S', chained, {b: 'true'}, ['a', 'b', 'two'], [], []],
  ['a field used elsewhere too stays, required and in the group as in the whole template', '{{x}} {{date}}', '{{#if check:a}}{{req:x}}{{any:block}}{{/if}}', {}, ['date', 'x', 'a'], ['x'], ['date']],
  ['a condition on a text field hides nothing', '{{#if day}}{{one}}{{else}}{{two}}{{/if}}', '{{#unless station}}{{req:end}}{{/unless}}', {station: 'DAX5'}, ['end', 'station', 'day', 'one', 'two'], ['end'], []],
]) {
  test(`shown fields: ${name}`, () => {
    const rules = plain(templating.shownFields({subject, body}, values));
    assert.deepEqual({visible: rules.visible, required: rules.required, any: rules.any}, {visible, required, any});
  });
}

test('shown fields keep the defaults and the checkboxes of the whole template', () => {
  const rules = templating.shownFields({subject: 'S', body: minor + '{{#if check:a}}{{#if check:b "B"}}x{{/if}}{{/if}}'}, {});
  assert.deepEqual(plain(rules.defaults), {minutes: '5'});
  assert.deepEqual(plain(rules.checkboxes), {minor: 'Minor delay', a: '', b: 'B'});
});

const reasons = '{{#if any:check:jam}}a{{/if}}{{#if any:check:night}}b{{/if}}{{#if any:details}}{{details}}{{/if}}';
for (const [name, body, values, unfilled] of [
  ['no group', '{{req:day}}{{#if check:jam}}a{{/if}}', {}, false],
  ['no values', reasons, {}, true],
  ['only empty values', reasons, {jam: '', night: '', details: ''}, true],
  ['a ticked checkbox', reasons, {night: 'true'}, false],
  ['a checkbox with another value than a ticked one', reasons, {night: 'false'}, true],
  ['filled in details', reasons, {details: 'Road closed'}, false],
  ['details that are only whitespace', reasons, {details: ' \n\t'}, true],
  ['a field outside the group', reasons + '{{day}}', {day: 'Monday'}, true],
  ['standard fields, none filled in', '{{any:station}} {{any:block}}', {station: ' ', date: ''}, true],
  ['standard fields, one filled in', '{{any:station}} {{any:block}}', {end: '09:00'}, false],
  ['a default the driver has cleared', '{{any:day "Monday"}}', {day: ''}, true],
  ['a filled in field hidden by its unticked checkbox', '{{any:zone}}{{#if check:jam}}{{any:day}}{{/if}}', {day: 'Monday'}, true],
]) {
  test(`the group of fields is ${unfilled ? 'unfilled' : 'not unfilled'}: ${name}`, () => {
    assert.equal(templating.unfilledGroup(templating.shownFields({subject: 'S', body}, values), values), unfilled);
  });
}

const emailText = {overnight: 'overnight', endingAt: 'ending at', startingAt: 'starting at', stationLabel: 'Station:', detailsLabel: 'Details:', signoff: 'Thanks,'};
const all = {station: 'DAX5', details: 'Late van', name: 'Ann'};
for (const [name, body, values, expected] of [
  ['hidden details add no line', 'Hi.{{#if check:a}}{{#if details}} x{{/if}}{{/if}}', all, 'Hi.\n\nThanks,'],
  ['shown details add their line', 'Hi.{{#if check:a}}{{#if details}} x{{/if}}{{/if}}', {...all, a: 'true'}, 'Hi. x\n\nDetails:\nLate van\n\nThanks,'],
  ['a hidden station adds no line', 'Hi.{{#unless check:a}}{{#if station}} x{{/if}}{{/unless}}', {...all, a: 'true'}, 'Hi.\n\nThanks,'],
  ['a hidden name does not sign the email', 'Hi.{{#if check:a}}{{#if name}} x{{/if}}{{/if}}', all, 'Hi.\n\nThanks,'],
  ['a shown name signs the email', 'Hi.{{#if check:a}}{{#if name}} x{{/if}}{{/if}}', {...all, a: 'true'}, 'Hi. x\n\nThanks,\nAnn'],
  ['details used elsewhere too keep their line', 'Hi.{{#if check:a}}{{#if details}} x{{/if}}{{/if}}{{#if details}} y{{/if}}', all, 'Hi. y\n\nDetails:\nLate van\n\nThanks,'],
]) {
  test(`the generated email with checkboxes: ${name}`, () => {
    assert.deepEqual(plain(templating.email({subject: 'S', body}, values, emailText)), {subject: 'S', body: expected});
  });
}
