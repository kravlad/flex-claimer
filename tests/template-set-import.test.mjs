import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const {FlexTemplateSetImport: setImport, FlexOwnTemplates: ownTemplates} = loadScripts(
  ['vendor/handlebars.min.js', 'src/templating.js', 'src/own-templates.js', 'src/share-link.js', 'src/template-choice.js',
    'src/template-set-import.js']);
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

const maxLength = 20;
// An id of 16 hex chars that ends in the given number, and a template (own template or set entry) with that id.
const idOf = number => String(number).padStart(16, '0');
const template = (number, name, body = `Text ${number}`) => ({id: idOf(number), name, subject: `Subject ${number}`, body});
// The entry as an own template of the driver may hold it: the same text under another id.
const withId = (item, number) => ({...item, id: idOf(number)});
const match = (entries, list) => setImport.match(entries, list, {maxLength});

test('match: a damaged entry is damaged', () => {
  assert.deepEqual(plain(match([{damaged: true, name: 'Late'}, {damaged: true}], [template(1, 'Late')])),
    [{entry: {damaged: true, name: 'Late'}, state: 'damaged'}, {entry: {damaged: true}, state: 'damaged'}]);
});

test('match: an entry with the name (ignoring case) and the text of an own template is there, whatever its id', () => {
  const mine = template(1, 'Late'), other = template(2, 'Other');
  const entry = {...withId(mine, 2), name: 'LATE'};
  assert.deepEqual(plain(match([entry], [other, mine])), [{entry, state: 'there', mine}]);
});

test('match: an entry with neither the id nor the name of an own template is new', () => {
  const entry = template(2, 'Café');
  assert.deepEqual(plain(match([entry], [template(1, 'Cafe')])), [{entry, state: 'new'}]);
});

test('match: an entry that differs matches the own template of its id, or else the one of its name', () => {
  const byId = template(1, 'Late'), byName = template(2, 'Early');
  const list = [byName, byId];
  // [entry, the own template it matches]
  for (const [entry, mine] of [
    [template(1, 'Late', 'New text'), byId],
    [template(1, 'Renamed'), byId],
    [template(1, 'early'), byId],
    [template(3, 'EARLY'), byName],
    [{...byName, subject: 'New subject'}, byName],
  ]) {
    const [row] = plain(match([entry], list));
    assert.deepEqual([row.state, row.mine], ['match', mine], entry.name);
  }
});

test('match: the copy name is the name of the entry when no own template and no other entry has it', () => {
  const list = [template(1, 'Late'), template(2, 'Early')];
  const copyNames = entries => plain(match(entries, list)).map(({copyName}) => copyName);
  assert.deepEqual(copyNames([template(1, 'Renamed')]), ['Renamed']);
  assert.deepEqual(copyNames([template(1, 'Late', 'New text')]), ['Late (2)']);
  assert.deepEqual(copyNames([template(1, 'Renamed'), template(3, 'RENAMED')]), ['Renamed (2)', undefined]);
});

test('match: a copy name takes the first number free among own names, names of the set and copy names given before', () => {
  const list = [template(1, 'Late'), template(2, 'late (2)')];
  const entries = [template(1, 'Late', 'A'), template(3, 'Late (3)'), template(4, 'LATE', 'B'), {damaged: true}];
  assert.deepEqual(plain(match(entries, list)).map(({copyName}) => copyName ?? null), ['Late (4)', null, 'LATE (5)', null]);
});

test('match: hundreds of entries with the name of an own template get their copy names in a short time', () => {
  const entries = Array.from({length: 200}, (_, index) => template(index + 2, 'Late', `New text ${index}`));
  const started = performance.now();
  const rows = match(entries, [template(1, 'Late')]);
  const elapsed = performance.now() - started;
  assert.deepEqual(rows.map(({copyName}) => copyName), entries.map((_, index) => `Late (${index + 2})`));
  assert.ok(elapsed < 3000, `match took ${Math.round(elapsed)} ms`);
});

test('match: hundreds of entries that each have the name of another own template get their copy names in a short time', () => {
  const list = Array.from({length: 400}, (_, index) => template(index + 1, `Late ${index}`));
  const started = performance.now();
  const rows = match(list.map(own => ({...own, body: 'New text'})), list);
  const elapsed = performance.now() - started;
  assert.deepEqual(rows.map(({copyName}) => copyName), list.map(({name}) => `${name} (2)`));
  assert.ok(elapsed < 1500, `match took ${Math.round(elapsed)} ms`);
});

test('match: a numbered copy name is shortened by whole characters to the maximum length, keeping the number', () => {
  const family = '👨‍👩‍👧';
  // [the taken name, its copy name], with the maximum of 20 characters
  for (const [name, expected] of [
    ['A'.repeat(16), `${'A'.repeat(16)} (2)`],
    ['A'.repeat(20), `${'A'.repeat(16)} (2)`],
    [family.repeat(20), `${family.repeat(16)} (2)`],
    [`${'A'.repeat(15)} BBBB`, `${'A'.repeat(15)} (2)`],
  ]) {
    assert.equal(match([template(1, name, 'New text')], [template(1, name)])[0].copyName, expected);
  }
});

const untick = {ticked: false, action: 'both'}, both = {ticked: true, action: 'both'};
const replace = {ticked: true, action: 'replace'}, skip = {ticked: true, action: 'skip'};
// check on the rows match makes of the entries, with one choice per entry.
const check = (entries, choices, list) => plain(setImport.check(match(entries, list), choices, list, {maxLength}));

test('check: only a ticked new entry and a ticked match with Keep both or Replace are imported', () => {
  const list = [template(1, 'Late'), template(2, 'Early')];
  const imported = (entry, choice) => check([entry], [choice], list)[0].imported;
  const fresh = template(3, 'New'), matching = template(1, 'Late', 'New text');
  for (const [entry, choice, expected] of [
    [fresh, both, true], [fresh, skip, true], [fresh, untick, false],
    [matching, both, true], [matching, replace, true], [matching, skip, false], [matching, {...replace, ticked: false}, false],
    [template(1, 'Late'), both, false], [{damaged: true, name: 'New'}, both, false],
  ]) {
    assert.equal(imported(entry, choice), expected, JSON.stringify([entry, choice]));
  }
});

test('check: the name is the typed one as typed, or the copy name for Keep both, or the name of the entry', () => {
  const list = [template(1, 'Late'), template(2, 'Early')];
  const name = (entry, choice) => check([entry], [choice], list)[0].name;
  const matching = template(1, 'Late', 'New text');
  for (const [entry, choice, expected] of [
    [matching, both, 'Late (2)'], [matching, untick, 'Late (2)'], [matching, replace, 'Late'], [matching, skip, 'Late'],
    [matching, {...both, name: ' Mine '}, ' Mine '], [matching, {...replace, name: ''}, ''],
    [template(3, 'New'), both, 'New'], [template(1, 'Late'), both, 'Late'],
    [{damaged: true, name: 'Bad'}, both, 'Bad'], [{damaged: true}, both, undefined],
  ]) {
    assert.equal(name(entry, choice), expected, JSON.stringify([entry, choice]));
  }
});

test('shownName: what the driver typed for the action, or else the copy name for Keep both or the entry name', () => {
  const [matching] = match([template(1, 'Late', 'New text')], [template(1, 'Late')]);
  const [fresh] = match([template(3, 'New')], []);
  for (const [row, choice, expected] of [
    [matching, both, 'Late (2)'], [matching, replace, 'Late'], [matching, {...replace, name: ''}, ''],
    [matching, {...both, name: ' Mine '}, ' Mine '], [fresh, both, 'New'],
  ]) {
    assert.equal(setImport.shownName(row, choice), expected, JSON.stringify([row.state, choice]));
  }
});

// [problem or null, imported] of every row of a check.
const outcome = checked => checked.map(({problem, imported}) => [problem ?? null, imported]);

test('check: an empty and a too long name are a problem of a wanted row only, and keep it from the import', () => {
  const entries = [1, 2, 3].map(number => template(number, `New ${number}`));
  const named = names => names.map(name => ({...both, name}));
  assert.deepEqual(outcome(check(entries, named([' ', 'A'.repeat(21), ` ${'A'.repeat(20)} `]), [])),
    [['empty', false], ['tooLong', false], [null, true]]);
  assert.deepEqual(outcome(check([entries[0]], [{...untick, name: ''}], [])), [[null, false]]);
  assert.equal('problem' in check([entries[0]], [both], [])[0], false);
});

test('check: a name of an own template or of an earlier valid row is taken, compared trimmed and ignoring case', () => {
  const list = [template(1, 'Late')];
  const entries = [2, 3, 4].map(number => template(number, `New ${number}`));
  const named = names => names.map(name => ({...both, name}));
  assert.deepEqual(outcome(check(entries, named([' LATE ', 'Same', 'same ']), list)),
    [['taken', false], [null, true], ['taken', false]]);
  // A row that is not imported holds no name.
  assert.deepEqual(outcome(check(entries, [{...untick, name: 'Same'}, ...named(['Same', 'Other'])], list)),
    [[null, false], [null, true], [null, true]]);
});

test('check: a replaced own template no longer holds its name, so Replace rows may keep or swap names', () => {
  const list = [template(1, 'Late'), template(2, 'Early')];
  const swapped = [template(1, 'Early', 'New'), template(2, 'Late', 'New')];
  const checked = check(swapped, [replace, replace], list);
  assert.deepEqual(outcome(checked), [[null, true], [null, true]]);
  assert.deepEqual(checked.map(({target}) => target), list);
  assert.deepEqual(outcome(check([template(1, 'Late', 'New')], [replace], list)), [[null, true]]);
  // Only an import that replaces has a target.
  assert.equal('target' in check([template(1, 'Late', 'New')], [both], list)[0], false);
  // The name goes to a new row too.
  assert.deepEqual(outcome(check([template(1, 'Renamed'), template(3, 'Late')], [replace, both], list)), [[null, true], [null, true]]);
});

test('check: an own template that a row with a problem would replace keeps its name, and so on to the last row', () => {
  const list = [template(1, 'A'), template(2, 'B'), template(3, 'C')];
  // Row 3 has no name, so C stays and row 2 cannot take its name; so B stays and row 1 cannot take that one.
  const entries = [template(1, 'B', 'New'), template(2, 'C', 'New'), template(3, 'D', 'New')];
  assert.deepEqual(outcome(check(entries, [replace, replace, {...replace, name: ''}], list)),
    [['taken', false], ['taken', false], ['empty', false]]);
  assert.deepEqual(outcome(check(entries, [replace, replace, replace], list)), [[null, true], [null, true], [null, true]]);
});

test('check: a second row that replaces the same own template is a problem, unless the first one is not imported', () => {
  const list = [template(1, 'Late')];
  // The first entry matches by id, the second by name.
  const entries = [template(1, 'Renamed'), template(2, 'Late', 'Other')];
  assert.deepEqual(outcome(check(entries, [replace, replace], list)), [[null, true], ['replacedTwice', false]]);
  for (const first of [skip, both, {...replace, ticked: false}, {...replace, name: ''}]) {
    assert.deepEqual(outcome(check(entries, [first, replace], list))[1], [null, true], JSON.stringify(first));
  }
  assert.deepEqual(outcome(check(entries, [replace, {...replace, name: ''}], list))[1], ['empty', false]);
  // The name is taken too, but another name would not solve the row.
  assert.deepEqual(outcome(check(entries, [replace, {...replace, name: 'renamed'}], list))[1], ['replacedTwice', false]);
});

// Applies the choices to the rows match makes of the entries; copies get the ids 901, 902 and so on. Every result has
// to be a list the page reads back from storage unchanged.
function apply(entries, choices, list) {
  let copies = 900;
  const result = setImport.apply(match(entries, list), choices, list, {maxLength, builtins: {}, newId: () => idOf(++copies)});
  assert.deepEqual(plain(ownTemplates.parse(plain(result.list), {})), plain(result.list));
  return result;
}

test('apply: a new entry is appended with its id, a copy with a new id, both under the trimmed shown name', () => {
  const list = [template(1, 'Late')];
  const entries = [template(1, 'Late', 'Copied'), template(2, 'New')];
  const stored = [{...entries[0], id: idOf(901), name: 'Late (2)'}, {...entries[1], name: 'Mine'}];
  const {list: result, added} = apply(entries, [both, {...both, name: ' Mine '}], list);
  assert.deepEqual(plain(result), [...list, ...stored]);
  assert.deepEqual(plain(added), stored);
});

test('apply: Replace keeps the id and the place of the own template and takes the name and the text of the entry', () => {
  const list = [template(1, 'Late'), template(2, 'Early'), template(3, 'Other')];
  // Matched by name, so the ids differ.
  const entry = template(7, 'LATE', 'New text');
  const {list: result, added, replaced} = apply([entry], [replace], list);
  const stored = {...entry, id: idOf(1)};
  assert.deepEqual(plain(result), [stored, list[1], list[2]]);
  assert.deepEqual([plain(added), plain(replaced)], [[], [stored]]);
  assert.equal(result[1], list[1]);
});

test('apply: every row that is neither added nor replaced counts as skipped, and no input is changed', () => {
  const list = [template(1, 'A'), template(2, 'B'), template(3, 'C'), template(4, 'D')];
  const entries = [template(1, 'A'), template(2, 'B', 'New'), template(3, 'C', 'New'), template(4, 'D', 'New'),
    template(5, 'E'), template(6, 'F'), {damaged: true}, template(8, 'G')];
  const choices = [both, replace, skip, both, untick, {...both, name: ''}, both, both];
  const before = plain([entries, choices, list]);
  const {added, replaced, skipped} = apply(entries, choices, list);
  assert.deepEqual([added.map(({name}) => name).join(), replaced.map(({name}) => name).join(), skipped], ['D (2),G', 'B', 5]);
  assert.deepEqual(plain([entries, choices, list]), before);
});

test('apply: of two new entries with one id the second gets a new id, so both are kept', () => {
  const entries = [template(1, 'First'), withId(template(2, 'Second'), 1)];
  assert.deepEqual(apply(entries, [both, both], []).list.map(({id}) => id).join(), [idOf(1), idOf(901)].join());
  // An entry that is not imported holds no id.
  assert.equal(apply(entries, [untick, both], []).list[0].id, idOf(1));
});
