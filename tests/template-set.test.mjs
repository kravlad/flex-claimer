import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

// The module in a realm of its own, after the modules it reads at call time.
const page = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/own-templates.js', 'src/share-link.js', 'src/template-set.js']);
const {FlexShareLink: shareLink, FlexTemplating: templating, FlexTemplateSet: templateSet} = page;
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

const firstId = '0123456789abcdef', secondId = 'fedcba9876543210', thirdId = '00000000ffffffff';
// An own template as the page stores it.
const own = (id, name, base, subject = `${name} subject`, body = `${name} body`) => ({id, name, subject, body, ...(base && {base})});

test('replaceName takes another replacement: a text or a function of the match, its offset and the text', () => {
  assert.equal(shareLink.replaceName('Al, Also Al', 'Al', 'name'), 'name, Also name');
  assert.equal(shareLink.replaceName('Al, Also Al', ' Al ', (match, offset, text) => `<${match} ${offset}/${text.length}>`),
    '<Al 0/11>, Also <Al 9/11>');
});

test('make writes the ticked templates in list order as a compact version 1 set of known fields', () => {
  const list = [{...own(firstId, 'Late'), extra: 1}, own(secondId, 'Gate'), own(thirdId, 'App')];
  assert.equal(templateSet.make(list, new Set([thirdId, firstId])),
    `{"format":"flex-claimer-templates","version":1,"templates":[` +
    `{"id":"${firstId}","name":"Late","subject":"Late subject","body":"Late body"},` +
    `{"id":"${thirdId}","name":"App","subject":"App subject","body":"App body"}]}`);
});

// The entries of the set of the templates of list with the ids.
const made = (list, ids, options) => JSON.parse(templateSet.make(list, new Set(ids), options)).templates;
const text = (subject, body) => ({subject, body});

test('a base on a built-in template travels as recorded, with its hidden text and nothing unknown', () => {
  const base = {key: 'late', ...text('S', 'B'), hidden: text('HS', 'HB')};
  assert.deepEqual(made([own(firstId, 'Late', {...base, extra: 1})], [firstId])[0].base, base);
});

test('a base on an own template outside the set travels as its id and the fingerprint of its text, never the text', () => {
  const base = {id: secondId, ...text('Secret subject', 'Secret body'), hidden: text('Secret hidden', 'Secret too')};
  const json = templateSet.make([own(firstId, 'Late', base), own(secondId, 'Gate')], new Set([firstId]));
  // FNV-1a of "Secret subject\nSecret body", computed outside the page's code.
  assert.deepEqual(JSON.parse(json).templates[0].base, {id: secondId, fingerprint: '4aa67467'});
  assert.doesNotMatch(json, /Secret/);
});

test('a stored fingerprint of a base outside the set travels as it is, without the hidden text', () => {
  const base = {id: secondId, fingerprint: '89abcdef', hidden: text('HS', 'HB')};
  assert.deepEqual(made([own(firstId, 'Late', base)], [firstId])[0].base, {id: secondId, fingerprint: '89abcdef'});
});

test('a base on an own template in the set travels as stored, its text or fingerprint with its hidden text', () => {
  const recorded = {id: secondId, ...text('S', 'B'), hidden: text('HS', 'HB')};
  const printed = {id: secondId, fingerprint: '89abcdef', hidden: text('HS', 'HB')};
  const list = [own(firstId, 'Late', recorded), own(secondId, 'Gate'), own(thirdId, 'App', printed)];
  assert.deepEqual(made(list, [firstId, secondId, thirdId]).map(({base}) => base), [recorded, undefined, printed]);
});

test('make puts {{name}} for the saved name in the subject and body, not in the name, and only when asked', () => {
  const list = [own(firstId, 'Ivan', undefined, 'Ivan here', 'Ivanov, Ivan')];
  const [entry] = made(list, [firstId], {replaceName: ' Ivan '});
  assert.deepEqual(entry, {id: firstId, name: 'Ivan', subject: '{{name}} here', body: 'Ivanov, {{name}}'});
  for (const options of [undefined, {}, {replaceName: ''}, {replaceName: '  '}]) assert.deepEqual(made(list, [firstId], options), list);
});

test('make replaces the name in both texts of a base in the set and before the fingerprint of one outside it', () => {
  const base = {id: secondId, ...text('Hi', 'I am Ivan'), hidden: text('Ivan', 'x')};
  const list = [own(firstId, 'Late', base), own(secondId, 'Gate')];
  assert.deepEqual(made(list, [firstId, secondId], {replaceName: 'Ivan'})[0].base,
    {id: secondId, ...text('Hi', 'I am {{name}}'), hidden: text('{{name}}', 'x')});
  // FNV-1a of "Hi\nI am {{name}}", computed outside the page's code.
  assert.deepEqual(made(list, [firstId], {replaceName: 'Ivan'})[0].base, {id: secondId, fingerprint: 'ac944f56'});
});

test('a fingerprint of the current text of a base in the list is the one of that text without the name', () => {
  // FNV-1a of "Hi\nI am Ivan" and of "Hi\nI am {{name}}", computed outside the page's code.
  const base = {id: secondId, fingerprint: '0defb491'};
  const list = [own(firstId, 'Late', base), own(secondId, 'Gate', undefined, 'Hi', 'I am Ivan')];
  assert.deepEqual(made(list, [firstId, secondId], {replaceName: 'Ivan'})[0].base, {id: secondId, fingerprint: 'ac944f56'});
});

test('a fingerprint that is not the one of the current text of its base stays, as the base has changed since', () => {
  const base = {id: secondId, fingerprint: '89abcdef'};
  const list = [own(firstId, 'Late', base), own(secondId, 'Gate', undefined, 'Hi', 'I am Ivan')];
  assert.deepEqual(made(list, [firstId, secondId], {replaceName: 'Ivan'})[0].base, {id: secondId, fingerprint: '89abcdef'});
});

test('a fingerprint of the current text of a base outside the set is the one of that text without the name', () => {
  const base = {id: secondId, fingerprint: '0defb491'};
  const list = [own(firstId, 'Late', base), own(secondId, 'Gate', undefined, 'Hi', 'I am Ivan')];
  const json = templateSet.make(list, new Set([firstId]), {replaceName: 'Ivan'});
  assert.deepEqual(JSON.parse(json).templates[0].base, {id: secondId, fingerprint: 'ac944f56'});
  assert.doesNotMatch(json, /I am/);
});

test('make never changes a base on a built-in template, as its text ships with the page', () => {
  const base = {key: 'late', ...text('Ivan', 'Ivan'), hidden: text('Ivan', 'Ivan')};
  assert.deepEqual(made([own(firstId, 'Late', base)], [firstId], {replaceName: 'Ivan'})[0].base, base);
});

// The body of a template after make took the name Ivan (or another one) out of it.
const cleaned = (body, name = 'Ivan') => made([own(firstId, 'T', undefined, '', body)], [firstId], {replaceName: name})[0].body;
// Checks the body [source, expected] of each row, and that both are templates the page accepts.
function checkCleaned(rows, name) {
  for (const [source, expected] of rows) {
    assert.equal(templating.check(source), null, source);
    assert.equal(cleaned(source, name), expected);
    assert.equal(templating.check(expected), null, expected);
  }
}

test('a brace or backslash next to the name is kept off the braces of {{name}}', () => {
  checkCleaned([
    ['{Ivan}', '{ {{name}} }'],
    ['C:\\Ivan\\x', 'C:\\ {{name}}\\x'],
    ['Ivan{Ivan', '{{name}}{ {{name}}'],
    ['{{date}}Ivan{{end}}', '{{date}}{{name}}{{end}}'],
  ]);
});

test('a quoted default that holds the name goes with the whitespace before it, other defaults stay', () => {
  checkCleaned([
    ['{{name "Ivan"}}', '{{name}}'],
    ["{{req:driver  'Ivan P' }}", '{{req:driver }}'],
    ['{{name "Ivanov"}} {{driver "Ann"}}', '{{name "Ivanov"}} {{driver "Ann"}}'],
    ['{{{name "Ivan"}}} {{&name "Ivan"}} {{~name\n"Ivan"~}}', '{{{name}}} {{&name}} {{~name~}}'],
    ['{{driver "a}} Ivan"}} Ivan', '{{driver}} {{name}}'],
    ['{{driver "a}}b"}} Ivan', '{{driver "a}}b"}} {{name}}'],
    ['{{driver "a \\" Ivan"}} "Ivan"', '{{driver}} "{{name}}"'],
    ["{{driver 'a \\' Ivan'}}", '{{driver}}'],
  ]);
  checkCleaned([['{{driver "Ivan \\"Vanya\\" P"}}', '{{driver}}']], 'Ivan "Vanya" P');
});

test('variable names stay, also when the saved name is one', () => {
  checkCleaned([['{{Ivan}} {{#if Ivan}}Ivan{{else}}Ivan{{/if}}', '{{Ivan}} {{#if Ivan}}{{name}}{{else}}{{name}}{{/if}}']]);
  checkCleaned([['{{name}} name {{#if name}}x{{/if}}', '{{name}} {{name}} {{#if name}}x{{/if}}']], 'name');
});

test('in a comment the name becomes the plain word name', () => {
  checkCleaned([
    ['{{! Ivan }}{{!Ivan}}{{~!-- "Ivan}} \' --~}}Ivan', '{{! name }}{{!name}}{{~!-- "name}} \' --~}}{{name}}'],
    ['{{!--}} Ivan {{! it\'s "}} Ivan', '{{!--}} {{name}} {{! it\'s "}} {{name}}'],
  ]);
});

test('a tag escaped with one backslash is plain text, after two backslashes it is a tag', () => {
  checkCleaned([
    ['\\{{Ivan}}', '\\{{ {{name}} }}'],
    ['\\{{ "Ivan" {{name "Ivan"}}', '\\{{ "{{name}}" {{name}}'],
    ['\\{{x \\{{! Ivan', '\\{{x \\{{! {{name}}'],
    ['\\\\{{name "Ivan"}}', '\\\\{{name}}'],
  ]);
});

test('the content of a raw block is plain text, whatever braces it holds', () => {
  checkCleaned([['{{{{if name}}}}{{ Ivan {{{{/if}}}} Ivan', '{{{{if name}}}}{{ {{name}} {{{{/if}}}} {{name}}'],
    ['{{{{if name}}}}{{{{/if}}{{ Ivan{{{{/if}}}}', '{{{{if name}}}}{{{{/if}}{{ {{name}}{{{{/if}}}}']]);
});

test('missingBases lists, in menu order, the ticked templates based on an own template that is not ticked', () => {
  const fourthId = '1111111111111111', base = id => ({id, ...text('S', 'B')});
  const list = [own(firstId, 'late', base(thirdId)), own(secondId, 'App', base(thirdId)), own(thirdId, 'Gate', base(fourthId)),
    own(fourthId, 'Zone', {key: 'late', ...text('S', 'B')})];
  const missing = ids => plain(templateSet.missingBases(list, new Set(ids)));
  assert.deepEqual(missing([firstId, secondId, fourthId]), [{template: list[1], base: list[2]}, {template: list[0], base: list[2]}]);
  assert.deepEqual(missing([thirdId]), [{template: list[2], base: list[3]}]);
  assert.deepEqual(missing([firstId, secondId, thirdId, fourthId]), []);
});

test('namedTemplates lists, in menu order, the ticked templates whose name, subject or body holds the saved name', () => {
  const list = [own(firstId, 'late', undefined, 'S', 'I am Ivan'), own(secondId, 'By Ivan'), own(thirdId, 'Gate', undefined, 'Ivan', 'B'),
    own('1111111111111111', 'App', undefined, 'Ivanov', 'B')];
  const named = (ids, name) => plain(templateSet.namedTemplates(list, new Set(ids), name)).map(({id}) => id);
  const all = list.map(({id}) => id);
  assert.deepEqual(named(all, ' Ivan '), [secondId, thirdId, firstId]);
  assert.deepEqual(named([firstId], 'Ivan'), [firstId]);
  for (const blank of ['', '  ', undefined]) assert.deepEqual(named(all, blank), []);
});

test('namedTemplates also counts the texts of a base on an own template that travel with the set', () => {
  const ticked = [firstId, secondId];
  const isNamed = (base, ids = ticked) =>
    templateSet.namedTemplates([own(firstId, 'Late', base), own(secondId, 'Gate')], new Set(ids), 'Ivan').length === 1;
  assert.equal(isNamed({id: secondId, ...text('S', 'Ivan')}), true);
  assert.equal(isNamed({id: secondId, ...text('S', 'B'), hidden: text('Ivan', 'B')}), true);
  assert.equal(isNamed({id: secondId, fingerprint: '89abcdef', hidden: text('Ivan', 'B')}), true);
  assert.equal(isNamed({id: secondId, ...text('S', 'B')}), false);
  assert.equal(isNamed({id: secondId, ...text('Ivan', 'Ivan'), hidden: text('Ivan', 'B')}, [firstId]), false);
  assert.equal(isNamed({key: 'late', ...text('Ivan', 'Ivan'), hidden: text('Ivan', 'B')}), false);
});

test('namedTemplates finds a name with quotes in a default where they are escaped', () => {
  const list = [own(firstId, 'Late', undefined, 'S', '{{driver "Ivan \\"Vanya\\" P"}}')];
  assert.equal(templateSet.namedTemplates(list, new Set([firstId]), 'Ivan "Vanya" P').length, 1);
});

test('fileName holds the local date and the extension', () => {
  assert.equal(templateSet.fileName(new Date(2026, 0, 5, 0, 1), 'json'), 'flex-claimer-templates-2026-01-05.json');
  assert.equal(templateSet.fileName(new Date(2026, 11, 31, 23, 59), 'txt'), 'flex-claimer-templates-2026-12-31.txt');
});

test('without the name a valid template stays valid and holds the name in variable names only', () => {
  const sources = [
    'Ivan', '{ Ivan }', '}Ivan{', '\\Ivan\\', '\\\\Ivan', '\\\\\\{{name "Ivan"}}', '\\{{{Ivan}}}', '\\{{"Ivan}} Ivan"',
    '{{{name \'Ivan\'}}}Ivan}', '{{name "Ivan"}}{{name "Ivan"}}', '{{name "\\\\x"}} Ivan {{station "Ivan"}}', '{{name "a\\"}} Ivan',
    '{{station "}} {{! Ivan"}}Ivan', '{{station "\' Ivan"}} \'Ivan\'', '{{!-- }} {{name "Ivan"}} --}}Ivan', '{{!-}} Ivan --}}', '{{! Ivan"}}"Ivan"',
    '{{#if Ivan}}{Ivan}{{else}}\\Ivan{{/if}}', '{{#unless name}}Ivan{{^}}Ivan{{/unless}}', '{{#if name~}} Ivan {{~else if Ivan~}} Ivan {{~/if}}',
    '{{{{if Ivan}}}}{Ivan}{{name "Ivan"}}{{{{/if}}}}Ivan', '{{[name]"Ivan"}}', 'Ivan\r\n\u2028Ivan\r{{name\r"Ivan"\n}}Ivan',
  ];
  for (const source of sources) {
    assert.equal(templating.check(source), null, source);
    const result = cleaned(source);
    assert.equal(templating.check(result), null, result);
    const withoutVariables = result.replace(/\{\{(?:#if |\{\{if |~else if )?Ivan(?=[~}])/g, '');
    assert.equal(shareLink.replaceName(withoutVariables, 'Ivan'), withoutVariables, result);
  }
});
