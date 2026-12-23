import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

// The bases of the own templates an import of a template set stores (FlexTemplateSetImport.apply).
const {FlexTemplateSetImport: setImport, FlexOwnTemplates: ownTemplates} = loadScripts(
  ['vendor/handlebars.min.js', 'src/templating.js', 'src/own-templates.js', 'src/share-link.js', 'src/template-choice.js',
    'src/template-set-import.js']);
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

const builtins = {late: {subject: 'Late', body: 'I was late.'}};
// An id of 16 hex chars that ends in the given number, and a template (own template or set entry) with that id.
const idOf = number => String(number).padStart(16, '0');
const template = (number, name, base) =>
  ({id: idOf(number), name, subject: `Subject ${number}`, body: `Text ${number}`, ...base && {base}});
const text = {subject: 'Base subject', body: 'Base text'};
const hidden = {subject: 'Hidden subject', body: 'Hidden text'};
// A base on the own template or the entry with the number.
const on = number => ({id: idOf(number), ...text});
const untick = {ticked: false, action: 'both'}, both = {ticked: true, action: 'both'};
const replace = {ticked: true, action: 'replace'}, skip = {ticked: true, action: 'skip'};

// The list after the import, with the ids 901, 902 and so on for copies. Every result has to be a list the page
// reads back from storage unchanged, bases included.
function imported(entries, choices, list) {
  let copies = 900;
  const options = {maxLength: 20, builtins, newId: () => idOf(++copies)};
  const result = plain(setImport.apply(setImport.match(entries, list, options), choices, list, options).list);
  assert.deepEqual(plain(ownTemplates.parse(result, builtins)), result);
  return result;
}
// The base of the template with the name after the import, or null.
const baseOf = (name, entries, choices, list) =>
  imported(entries, choices, list).find(other => other.name === name).base ?? null;

test('a base on a built-in template is kept whole when the template exists and dropped otherwise', () => {
  const base = {key: 'late', ...text, hidden};
  assert.deepEqual(baseOf('New', [template(1, 'New', base)], [both], []), base);
  for (const key of ['gone', 'toString']) {
    assert.equal(baseOf('New', [template(1, 'New', {...base, key})], [both], []), null, key);
  }
});

test('a base in the set leads to what its entry became, wherever the entry stands in the set', () => {
  const list = [template(1, 'Late')];
  const changed = {...template(1, 'Late'), body: 'New text'};
  // [the entry of the base, its choice, the id the base leads to]
  for (const [entry, choice, id] of [
    [template(5, 'Added'), both, idOf(5)],
    [changed, both, idOf(901)],
    [changed, replace, idOf(1)],
    [{...changed, id: idOf(5)}, replace, idOf(1)],
    [{...template(1, 'Late'), id: idOf(5)}, both, idOf(1)],
  ]) {
    const based = template(6, 'Based', {id: entry.id, ...text, hidden});
    const expected = {id, ...text, hidden};
    assert.deepEqual(baseOf('Based', [entry, based], [choice, both], list), expected);
    assert.deepEqual(baseOf('Based', [based, entry], [both, choice], list), expected);
  }
});

test('a base whose entry is not imported or not in the set leads to the own template with its id, or is dropped', () => {
  const list = [template(1, 'Late')];
  const changed = {...template(1, 'Late'), body: 'New text'}, fresh = template(5, 'Added');
  // [entries beside the based one, their choices, the number the base names, whether it stays]
  for (const [entries, choices, number, stays] of [
    [[changed], [skip], 1, true], [[changed], [untick], 1, true], [[changed], [{...both, name: ''}], 1, true],
    [[{damaged: true, name: 'Late'}], [both], 1, true], [[], [], 1, true],
    [[fresh], [untick], 5, false], [[fresh], [{...both, name: ''}], 5, false], [[], [], 5, false],
  ]) {
    for (const base of [on(number), {id: idOf(number), fingerprint: '0123abcd', hidden}]) {
      const based = template(6, 'Based', base);
      assert.deepEqual(baseOf('Based', [...entries, based], [...choices, both], list), stays ? base : null, JSON.stringify([entries, choices]));
    }
  }
});

test('a base that leads to the template itself is dropped', () => {
  // The replaced template takes the text of an entry made from it: by name, with the base not in the set.
  assert.equal(baseOf('Late', [template(5, 'Late', on(1))], [replace], [template(1, 'Late')]), null);
  assert.equal(baseOf('New', [template(5, 'New', on(5))], [both], []), null);
});

test('Replace takes the base of the entry, or none, and templates based on the replaced one stay as they are', () => {
  const list = [template(1, 'Late', {key: 'late', ...text}), template(2, 'Based', on(1))];
  const entry = {...template(1, 'Late'), body: 'New text'};
  assert.deepEqual(imported([entry], [replace], list), [entry, list[1]]);
  const based = {...entry, base: {id: idOf(3), ...text}};
  assert.deepEqual(imported([based, template(3, 'New')], [replace, both], list), [based, list[1], template(3, 'New')]);
});

test('a set imported into an empty browser gives the same templates with the same bases', () => {
  const entries = [template(1, 'One', {key: 'late', ...text, hidden}), template(2, 'Two', {...on(3), hidden}),
    template(3, 'Three', on(2)), template(4, 'Four')];
  assert.deepEqual(imported(entries, entries.map(() => both), []), entries);
});

test('of entries that repeat an id, a base leads to the first imported one', () => {
  const entries = [template(1, 'First'), {...template(2, 'Second'), id: idOf(1)}, template(3, 'Based', on(1))];
  assert.equal(baseOf('Based', entries, [both, both, both], []).id, idOf(1));
  assert.equal(baseOf('Based', entries, [untick, both, both], []).id, idOf(1));
  const [, second, based] = entries;
  assert.equal(baseOf('Based', [{...second, name: 'Late'}, second, based], [both, both, both], [template(9, 'Late')]).id, idOf(901));
});
