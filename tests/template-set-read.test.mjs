import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

// The module in a realm of its own, after the modules it reads at call time.
const {FlexTemplateSet: templateSet} = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/own-templates.js',
  'src/share-link.js', 'src/template-set.js']);
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));
const read = text => plain(templateSet.read(text));

const firstId = '0123456789abcdef', secondId = 'fedcba9876543210', thirdId = '00000000ffffffff';

// A version 1 set as drivers keep it. Later versions of the page must keep reading it, so never edit this text.
const version1 = `{"format":"flex-claimer-templates","version":1,"templates":[
  {"id":"0123456789abcdef","name":"Late again","subject":"Late {{date}}","body":"I was late.\\n",
    "base":{"key":"late","subject":"Late","body":"Late.","hidden":{"subject":"Late!","body":"Late!"}}},
  {"id":"fedcba9876543210","name":"Опоздание","subject":"","body":"",
    "base":{"id":"0123456789abcdef","subject":"S","body":"B"}},
  {"id":"00000000ffffffff","name":"Gate","subject":"Gate","body":"{{name \\"Ann\\"}}",
    "base":{"id":"1111111111111111","fingerprint":"89abcdef"}},
  {"id":"2222222222222222","name":"Blank","subject":"S","body":"B"}]}`;

test('read returns every template of a version 1 set with its base', () => {
  assert.deepEqual(read(version1), {newer: false, entries: [
    {id: firstId, name: 'Late again', subject: 'Late {{date}}', body: 'I was late.\n',
      base: {key: 'late', subject: 'Late', body: 'Late.', hidden: {subject: 'Late!', body: 'Late!'}}},
    {id: secondId, name: 'Опоздание', subject: '', body: '', base: {id: firstId, subject: 'S', body: 'B'}},
    {id: thirdId, name: 'Gate', subject: 'Gate', body: '{{name "Ann"}}', base: {id: '1111111111111111', fingerprint: '89abcdef'}},
    {id: '2222222222222222', name: 'Blank', subject: 'S', body: 'B'},
  ]});
});

test('read refuses text that is not JSON, is no object or has no format marker', () => {
  const texts = ['', 'Hello', '{"format":"flex-claimer-templates"', 'null', '1', '[]', '"flex-claimer-templates"', '{}',
    '{"format":"other","version":1,"templates":[]}', '[{"format":"flex-claimer-templates"}]'];
  for (const text of texts) assert.deepEqual(read(text), {problem: 'notSet'}, text);
});

test('read tolerates whitespace and a byte order mark around the text', () => {
  assert.deepEqual(read(`\uFEFF \n${version1}\n\u00a0`), read(version1));
});

// The result of read for a set of the given templates; parts replaces or adds parts of the set.
const readSet = (templates, parts) => read(JSON.stringify({format: 'flex-claimer-templates', version: 1, templates, ...parts}));
const entry = {id: firstId, name: 'Late', subject: 'S', body: 'B'};

test('read marks a set of any other version as newer and still reads what it recognizes', () => {
  for (const version of [2, 0, '1', null, undefined]) {
    assert.deepEqual(readSet([{...entry, color: 'red'}], {version, folders: []}), {newer: true, entries: [entry]}, String(version));
  }
  for (const templates of [undefined, null, 'x', {length: 1, 0: entry}]) assert.deepEqual(readSet(templates), {newer: false, entries: []});
});

test('read marks an entry that no stored own template could be as damaged, with its name when it has one', () => {
  const damaged = [null, 'x', [], {}, {...entry, id: 'x', name: ' Late '}, {...entry, name: ' '}, {...entry, name: 1}, {...entry, body: undefined},
    {...entry, body: '{{9}}'}];
  assert.deepEqual(readSet([...damaged, {...entry, name: ' Late '}]).entries, [
    {damaged: true}, {damaged: true}, {damaged: true}, {damaged: true}, {damaged: true, name: 'Late'}, {damaged: true}, {damaged: true},
    {damaged: true, name: 'Late'}, {damaged: true, name: 'Late'}, entry]);
});

test('read marks a repeated id of a valid entry as damaged, but neither one of a damaged entry nor a repeated name', () => {
  const broken = {...entry, body: '{{9}}'}, second = {...entry, name: 'Again'}, sameName = {...entry, id: secondId};
  assert.deepEqual(readSet([broken, entry, second, sameName]).entries,
    [{damaged: true, name: 'Late'}, entry, {damaged: true, name: 'Again'}, sameName]);
});

test('read drops a malformed base and unknown properties of a base, and keeps the entry', () => {
  for (const base of [null, 'late', {}, {id: secondId}, {id: 'x', subject: 'S', body: 'B'}, {key: 'late'}, {id: secondId, fingerprint: 'x'}]) {
    assert.deepEqual(readSet([{...entry, base}]).entries, [entry], JSON.stringify(base));
  }
  const base = {key: 'no-such-type', subject: 'S', body: 'B'};
  assert.deepEqual(readSet([{...entry, base: {...base, extra: 1, hidden: 'x'}}]).entries, [{...entry, base}]);
});

test('a set made of all templates reads back as the same templates with the same bases', () => {
  const recorded = {subject: 'S "x"', body: 'Строка\n{{name "Ann"}}'}, hidden = {subject: 'HS', body: 'HB'};
  const bases = [undefined, {key: 'late', ...recorded}, {key: 'late', ...recorded, hidden}, {id: firstId, ...recorded},
    {id: firstId, ...recorded, hidden}, {id: firstId, fingerprint: '89abcdef'}, {id: firstId, fingerprint: '89abcdef', hidden}];
  const list = bases.map((base, index) => ({...entry, id: `012345678${index}abcdef`, name: `T${index}`, ...recorded, ...(base && {base})}));
  list.unshift(entry);
  assert.deepEqual(read(templateSet.make(list, new Set(list.map(({id}) => id)))), {newer: false, entries: list});
});

test('a base left out of the set reads back as its id and fingerprint', () => {
  const list = [{...entry, base: {id: secondId, subject: 'a', body: 'b'}}, {...entry, id: secondId}];
  const base = read(templateSet.make(list, new Set([firstId]))).entries[0].base;
  // FNV-1a of "a\nb", computed outside the page's code.
  assert.deepEqual(base, {id: secondId, fingerprint: '28e4c710'});
});
