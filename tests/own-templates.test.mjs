import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

// Loads the module into its own realm with only the given web APIs, after the scripts the page loads
// before it (template checks come from templating.js), and share-link.js, whose fingerprint a base may hold.
function load(apis) {
  const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/own-templates.js', 'src/share-link.js'], apis);
  return context.FlexOwnTemplates;
}

const ownTemplates = load({});
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

test('menuKey prefixes the id with own:', () => {
  assert.equal(ownTemplates.menuKey('0123456789abcdef'), 'own:0123456789abcdef');
});

test('isId accepts what newId makes and rejects anything else', () => {
  const crypto = {getRandomValues: array => (array.set([0, 15, 16, 171, 205, 239, 127, 255]), array)};
  assert.equal(ownTemplates.isId(load({crypto}).newId()), true);
  for (const value of ['0123456789ABCDEF', '0123456789abcde', '0123456789abcdef0', '0123456789abcdeg', '', 1234567890123456, null, undefined, ['0123456789abcdef']]) {
    assert.equal(ownTemplates.isId(value), false, String(value));
  }
});

test('isOwnBase is true for a base on an own template and false for a base on a built-in template', () => {
  assert.equal(ownTemplates.isOwnBase({id: firstId, subject: 'S', body: 'B'}), true);
  assert.equal(ownTemplates.isOwnBase({key: 'late', subject: 'S', body: 'B'}), false);
});

test('baseMenuKey is the built-in key of a built-in base and the own menu key of an own base', () => {
  assert.equal(ownTemplates.baseMenuKey({key: 'late', subject: 'S', body: 'B'}), 'late');
  assert.equal(ownTemplates.baseMenuKey({id: firstId, subject: 'S', body: 'B'}), `own:${firstId}`);
});

test('newId is 16 lowercase hex chars of 8 random bytes from crypto.getRandomValues', () => {
  const bytes = [0x00, 0x0f, 0x10, 0xab, 0xcd, 0xef, 0x7f, 0xff];
  const crypto = {getRandomValues: array => (array.set(bytes), array)};
  assert.equal(load({crypto}).newId(), '000f10abcdef7fff');
});

test('sameName ignores case but not accents', () => {
  assert.equal(ownTemplates.sameName('Late block', 'LATE Block'), true);
  assert.equal(ownTemplates.sameName('Опоздание', 'опоздание'), true);
  assert.equal(ownTemplates.sameName('Cafe', 'Café'), false);
  assert.equal(ownTemplates.sameName('Late', 'Later'), false);
});

test('sorted returns a new list ordered by name ignoring case, keeping the order of names that compare equal', () => {
  const list = [{id: '1', name: 'beta'}, {id: '2', name: 'Alpha'}, {id: '3', name: 'gamma'}, {id: '4', name: 'alpha'}];
  assert.deepEqual(plain(ownTemplates.sorted(list).map(({id}) => id)), ['2', '4', '1', '3']);
  assert.deepEqual(list.map(({id}) => id), ['1', '2', '3', '4']);
});

// The built-in templates by issue type key, as the page passes them to parse.
const builtins = {late: {subject: 'Late', body: 'I was late.'}, other: {subject: 'Other', body: 'Something else.'}};
const firstId = '0123456789abcdef', secondId = 'fedcba9876543210', thirdId = '00000000ffffffff';

test('parse reads no own templates from a stored value that is not a list', () => {
  for (const value of [undefined, null, 'late', 1, {}, {length: 1, 0: {}}]) {
    assert.deepEqual(plain(ownTemplates.parse(value, builtins)), []);
  }
});

test('parse keeps valid entries as plain data in stored order, with the name trimmed and other fields left out', () => {
  const value = [
    {id: firstId, name: '  Late again ', subject: 'Late {{date}}', body: 'I was late.\n', extra: true},
    {id: secondId, name: 'Other', subject: 'Other', body: 'Body'},
  ];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [
    {id: firstId, name: 'Late again', subject: 'Late {{date}}', body: 'I was late.\n'},
    {id: secondId, name: 'Other', subject: 'Other', body: 'Body'},
  ]);
});

// A valid stored entry with the given id and name.
const entry = (id, name, more = {}) => ({id, name, subject: 'Subject', body: 'Body', ...more});

test('parse drops entries that are not objects or whose id is not 16 lowercase hex chars', () => {
  const value = [
    null, 'late', 7, [firstId],
    entry(undefined, 'No id'), entry(12, 'Number id'), entry('0123456789ABCDEF', 'Upper case'),
    entry('0123456789abcde', 'Short'), entry('0123456789abcdef0', 'Long'), entry('0123456789abcdeg', 'Not hex'),
    entry(firstId, 'Kept'),
  ];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [entry(firstId, 'Kept')]);
});

test('parse keeps only the first entry of an id that is stored more than once', () => {
  const value = [entry(firstId, 'First'), entry(secondId, 'Second'), entry(firstId, 'Repeated')];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [entry(firstId, 'First'), entry(secondId, 'Second')]);
});

test('parse drops entries whose name is not a string or is empty after trimming', () => {
  const value = [entry(firstId, undefined), entry(secondId, 5), entry(thirdId, ' \n\t'), entry('1111111111111111', 'Kept')];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [entry('1111111111111111', 'Kept')]);
});

test('parse keeps only the first kept entry of a name, comparing trimmed names without case', () => {
  const value = [
    entry(firstId, 'late'), entry(secondId, 'Late'), entry(thirdId, ' LATE '), entry('1111111111111111', 'Láte'),
  ];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [entry(firstId, 'late'), entry('1111111111111111', 'Láte')]);
});

test('parse drops entries whose subject or body is not a string, and keeps ones where either is empty', () => {
  const value = [
    entry(firstId, 'No subject', {subject: undefined}), entry(secondId, 'Number body', {body: 3}),
    entry(thirdId, 'Empty subject', {subject: ''}), entry('1111111111111111', 'Empty body', {body: ''}),
    entry('2222222222222222', 'Blank', {subject: '', body: ''}), entry('3333333333333333', 'Kept'),
  ];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [
    entry(thirdId, 'Empty subject', {subject: ''}), entry('1111111111111111', 'Empty body', {body: ''}),
    entry('2222222222222222', 'Blank', {subject: '', body: ''}), entry('3333333333333333', 'Kept'),
  ]);
});

test('parse drops entries whose subject and body fail the template check, so a later entry may take their name', () => {
  const value = [
    entry(firstId, 'Late', {subject: 'Late {{date'}), entry(secondId, 'Other', {body: '{{#if note}}Note'}),
    entry(thirdId, 'Conflict', {subject: '{{date "2026-01-01"}}', body: '{{date "2026-01-02"}}'}),
    entry('1111111111111111', 'late'),
  ];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [entry('1111111111111111', 'late')]);
});

test('parse keeps a base on a built-in template as plain data', () => {
  const base = {key: 'late', subject: 'Late', body: 'I was late.', extra: 1};
  const kept = entry(firstId, 'Late again', {base: {key: 'late', subject: 'Late', body: 'I was late.'}});
  assert.deepEqual(plain(ownTemplates.parse([entry(firstId, 'Late again', {base})], builtins)), [kept]);
});

test('parse keeps a base on another kept own template, also one stored after it', () => {
  const base = {id: secondId, subject: 'Subject', body: 'Body'};
  const value = [entry(firstId, 'Copy', {base: {...base, extra: 1}}), entry(secondId, 'Original')];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [entry(firstId, 'Copy', {base}), entry(secondId, 'Original')]);
});

test('parse drops a malformed base or one naming a missing template, and keeps the entry without it', () => {
  const text = {subject: 'Base subject', body: 'Base body'};
  const bases = [
    null, 'late', {key: 'late'}, {key: 'late', subject: 1, body: 'Body'}, {key: 'late', subject: 'Subject', body: null},
    {key: 'missing', ...text}, {key: 'toString', ...text}, {key: 1, ...text},
    {id: 'aaaaaaaaaaaaaaaa', ...text}, {id: thirdId, ...text}, {...text},
  ];
  const ids = bases.map((_, index) => index.toString(16).padStart(16, '0'));
  const value = [...bases.map((base, index) => entry(ids[index], `Template ${index}`, {base})), entry(thirdId, '', {base: null})];
  // The last stored base points at its own entry.
  value.push(entry(secondId, 'Self', {base: {id: secondId, ...text}}));
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)),
    [...ids.map((id, index) => entry(id, `Template ${index}`)), entry(secondId, 'Self')]);
});

test('parse keeps the hidden base text of a base as plain data and drops a malformed one, keeping the base', () => {
  const text = {subject: 'Late', body: 'I was late.'};
  const base = {key: 'late', ...text};
  const hidden = {subject: 'Hidden subject', body: ''};
  assert.deepEqual(plain(ownTemplates.parse([entry(firstId, 'Hid', {base: {...base, hidden: {...hidden, extra: 1}}})], builtins)),
    [entry(firstId, 'Hid', {base: {...base, hidden}})]);
  const value = [null, 'x', {subject: 'S'}, {subject: 'S', body: 3}, {subject: 4, body: 'B'}, {body: 'B'}].map(
    (bad, index) => entry(index.toString(16).padStart(16, '0'), `Bad ${index}`, {base: {...base, hidden: bad}}));
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), value.map(({id, name}) => entry(id, name, {base})));
});

test('parse keeps a base on another kept own template that holds a fingerprint in place of its text, with its hidden text', () => {
  const base = {id: secondId, fingerprint: '0123abcd'}, hidden = {subject: 'Hidden', body: 'Text'};
  const value = [entry(firstId, 'Copy', {base: {...base, extra: 1}}), entry(secondId, 'Original'), entry(thirdId, 'Hid', {base: {...base, hidden}})];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)),
    [entry(firstId, 'Copy', {base}), entry(secondId, 'Original'), entry(thirdId, 'Hid', {base: {...base, hidden}})]);
});

test('parse drops a base with a damaged fingerprint, one whose template is missing, and one on a built-in template', () => {
  const bases = [{id: secondId, fingerprint: '0123ABCD'}, {id: secondId, fingerprint: '0123abc'}, {id: secondId, fingerprint: 1},
    {id: 'aaaaaaaaaaaaaaaa', fingerprint: '0123abcd'}, {key: 'late', fingerprint: '0123abcd'}];
  const ids = bases.map((_, index) => index.toString(16).padStart(16, '0'));
  const value = [...bases.map((base, index) => entry(ids[index], `Template ${index}`, {base})), entry(secondId, 'Original')];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [...ids.map((id, index) => entry(id, `Template ${index}`)), entry(secondId, 'Original')]);
});

test('parse reads the base of the kept entry when a dropped entry stored before it has the same id', () => {
  const base = {key: 'other', subject: 'Other', body: 'Something else.'};
  const value = [entry(firstId, ' ', {base: {key: 'late', subject: 'Late', body: 'I was late.'}}), entry(firstId, 'Kept', {base})];
  assert.deepEqual(plain(ownTemplates.parse(value, builtins)), [entry(firstId, 'Kept', {base})]);
});

// Own templates as parse returns them.
const saved = [entry(firstId, 'Late again'), entry(secondId, 'Other')];

test('checkName returns the trimmed name when it is valid and new', () => {
  assert.deepEqual(plain(ownTemplates.checkName('  Late block \n', saved, {maxLength: 80})), {name: 'Late block'});
});

test('checkName reports an empty name when nothing but whitespace was typed', () => {
  for (const input of ['', '   ', '\n\t']) {
    assert.deepEqual(plain(ownTemplates.checkName(input, saved, {maxLength: 80})), {problem: 'empty'});
  }
});

test('checkName reports a trimmed name longer than maxLength characters as the user sees them as too long', () => {
  assert.deepEqual(plain(ownTemplates.checkName('  abcde  ', saved, {maxLength: 5})), {name: 'abcde'});
  assert.deepEqual(plain(ownTemplates.checkName('abcdef', saved, {maxLength: 5})), {problem: 'tooLong'});
  // An emoji, a letter with a combining accent and a joined family emoji each count as one character.
  assert.deepEqual(plain(ownTemplates.checkName('🚚🚚', saved, {maxLength: 2})), {name: '🚚🚚'});
  assert.deepEqual(plain(ownTemplates.checkName('🚚🚚🚚', saved, {maxLength: 2})), {problem: 'tooLong'});
  assert.deepEqual(plain(ownTemplates.checkName('Café', saved, {maxLength: 4})), {name: 'Café'});
  assert.deepEqual(plain(ownTemplates.checkName('👨‍👩‍👧', saved, {maxLength: 1})), {name: '👨‍👩‍👧'});
});

test('checkName returns the saved template with the same name, ignoring case, as the clash', () => {
  const result = ownTemplates.checkName(' LATE again', saved, {maxLength: 80});
  assert.equal(result.name, 'LATE again');
  assert.equal(result.clash, saved[0]);
  assert.deepEqual(Object.keys(result), ['name', 'clash']);
});

test('checkName does not report the template with exceptId as a clash, so a template may keep its own name', () => {
  assert.deepEqual(plain(ownTemplates.checkName('late Again', saved, {maxLength: 80, exceptId: firstId})), {name: 'late Again'});
  assert.equal(ownTemplates.checkName('Other', saved, {maxLength: 80, exceptId: firstId}).clash, saved[1]);
});

test('saveAs appends a new own template with the given id and leaves the input list unchanged', () => {
  const list = [entry(firstId, 'Late again')];
  const result = ownTemplates.saveAs(list, {name: 'New', subject: 'New subject', body: 'New body'}, {id: secondId});
  const template = {id: secondId, name: 'New', subject: 'New subject', body: 'New body'};
  assert.deepEqual(plain(result), {list: [entry(firstId, 'Late again'), template], template});
  assert.equal(result.list.at(-1), result.template);
  assert.deepEqual(list, [entry(firstId, 'Late again')]);
});

test('saveAs keeps the base as a copy of plain data', () => {
  const base = {key: 'late', subject: 'Late', body: 'I was late.'};
  const {template} = ownTemplates.saveAs([], {name: 'New', subject: 'S', body: 'B', base}, {id: secondId});
  assert.deepEqual(plain(template), {id: secondId, name: 'New', subject: 'S', body: 'B', base});
  assert.notEqual(template.base, base);
});

test('saveAs with replace keeps the replaced template id and position and takes the new name, text and base', () => {
  const old = entry(firstId, 'Late again', {base: {key: 'late', subject: 'Late', body: 'I was late.'}});
  const list = [old, entry(secondId, 'Other')];
  const base = {id: secondId, subject: 'Subject', body: 'Body'};
  const result = ownTemplates.saveAs(list, {name: 'LATE AGAIN', subject: 'S', body: 'B', base}, {replace: old, id: thirdId});
  const template = {id: firstId, name: 'LATE AGAIN', subject: 'S', body: 'B', base};
  assert.deepEqual(plain(result), {list: [template, entry(secondId, 'Other')], template});
  const {template: plainText} = ownTemplates.saveAs(list, {name: 'Late', subject: 'S', body: 'B'}, {replace: old, id: thirdId});
  assert.deepEqual(plain(plainText), {id: firstId, name: 'Late', subject: 'S', body: 'B'});
  assert.equal(list[0], old);
  assert.equal(old.name, 'Late again');
});

test('saveAs with replace of the template it is based on keeps the replaced template base, or none without one', () => {
  const ownBase = {key: 'late', subject: 'Late', body: 'I was late.'};
  const old = entry(firstId, 'Late again', {base: ownBase});
  const base = {id: firstId, subject: 'Subject', body: 'Body'};
  const {template} = ownTemplates.saveAs([old], {name: 'Late again', subject: 'S', body: 'B', base}, {replace: old, id: thirdId});
  assert.deepEqual(plain(template), {id: firstId, name: 'Late again', subject: 'S', body: 'B', base: ownBase});
  const withoutBase = entry(firstId, 'Late again');
  const {template: unbased} = ownTemplates.saveAs([withoutBase], {name: 'Late again', subject: 'S', body: 'B', base},
    {replace: withoutBase, id: thirdId});
  assert.deepEqual(plain(unbased), {id: firstId, name: 'Late again', subject: 'S', body: 'B'});
});

test('overwrite replaces only the subject and body of the template with the id and leaves the input list unchanged', () => {
  const base = {key: 'late', subject: 'Late', body: 'I was late.'};
  const list = [entry(firstId, 'Late again', {base}), entry(secondId, 'Other')];
  const result = ownTemplates.overwrite(list, firstId, {subject: 'New subject', body: 'New body'});
  assert.deepEqual(plain(result), [
    {id: firstId, name: 'Late again', subject: 'New subject', body: 'New body', base}, entry(secondId, 'Other'),
  ]);
  assert.equal(result[1], list[1]);
  assert.deepEqual(list[0], entry(firstId, 'Late again', {base}));
});

test('rename returns a new list where only the template with the id has the new name', () => {
  const base = {key: 'late', subject: 'Late', body: 'I was late.'};
  const list = [entry(firstId, 'Late again', {base}), entry(secondId, 'Other')];
  const result = ownTemplates.rename(list, firstId, 'Later');
  assert.deepEqual(plain(result), [entry(firstId, 'Later', {base}), entry(secondId, 'Other')]);
  assert.equal(result[1], list[1]);
  assert.deepEqual(list[0], entry(firstId, 'Late again', {base}));
});

test('rename with replace removes the replaced template and points its dependents to the renamed one, keeping their base text', () => {
  const hidden = {subject: 'Hidden', body: 'Hidden body'};
  const dependent = entry(thirdId, 'Dependent', {base: {id: secondId, subject: 'Old', body: 'Old body', hidden}});
  const list = [entry(firstId, 'Late again'), entry(secondId, 'Later'), dependent];
  const result = ownTemplates.rename(list, firstId, 'Later', {replace: list[1]});
  assert.deepEqual(plain(result), [
    entry(firstId, 'Later'),
    entry(thirdId, 'Dependent', {base: {id: firstId, subject: 'Old', body: 'Old body', hidden}}),
  ]);
  assert.deepEqual(list[2], dependent);
  assert.equal(list.length, 3);
});

test('rename with replace keeps the base of the renamed template when it is not the replaced template', () => {
  for (const base of [{key: 'late', subject: 'Late', body: 'I was late.'}, {id: thirdId, subject: 'S', body: 'B'}]) {
    const list = [entry(firstId, 'Late again', {base}), entry(secondId, 'Later'), entry(thirdId, 'Third')];
    const result = ownTemplates.rename(list, firstId, 'Later', {replace: list[1]});
    assert.deepEqual(plain(result), [entry(firstId, 'Later', {base}), entry(thirdId, 'Third')]);
  }
});

test('rename with replace leaves a renamed template without a base without one', () => {
  const list = [entry(firstId, 'Late again'), entry(secondId, 'Later', {base: {key: 'late', subject: 'S', body: 'B'}})];
  assert.deepEqual(plain(ownTemplates.rename(list, firstId, 'Later', {replace: list[1]})), [entry(firstId, 'Later')]);
});

test('rename with replace gives a template based on the replaced one a copy of the replaced base', () => {
  const xBase = {key: 'late', subject: 'Late', body: 'I was late.', hidden: {subject: 'H', body: 'HB'}};
  const list = [
    entry(firstId, 'Late again', {base: {id: secondId, subject: 'S', body: 'B'}}), entry(secondId, 'Later', {base: xBase}),
  ];
  const result = ownTemplates.rename(list, firstId, 'Later', {replace: list[1]});
  assert.deepEqual(plain(result), [entry(firstId, 'Later', {base: xBase})]);
  assert.notEqual(result[0].base, list[1].base);
});

test('rename with replace leaves a template based on the replaced one without a base when the replaced one has none', () => {
  const list = [entry(firstId, 'Late again', {base: {id: secondId, subject: 'S', body: 'B'}}), entry(secondId, 'Later')];
  assert.deepEqual(plain(ownTemplates.rename(list, firstId, 'Later', {replace: list[1]})), [entry(firstId, 'Later')]);
});

test('rename with replace leaves a template based on the replaced one without a base when the replaced base is that template', () => {
  const list = [
    entry(firstId, 'Late again', {base: {id: secondId, subject: 'S', body: 'B'}}),
    entry(secondId, 'Later', {base: {id: firstId, subject: 'S', body: 'B'}}),
  ];
  assert.deepEqual(plain(ownTemplates.rename(list, firstId, 'Later', {replace: list[1]})), [entry(firstId, 'Later')]);
});

test('remove returns a new list without the template, and every template based on it keeps its text but loses its base', () => {
  const ownBase = {id: firstId, subject: 'Subject', body: 'Body'};
  const builtinBase = {key: 'late', subject: 'Late', body: 'I was late.'};
  const list = [
    entry(firstId, 'Original'), entry(secondId, 'Copy', {base: {...ownBase, hidden: {subject: 'S', body: 'B'}}}),
    entry(thirdId, 'Late copy', {base: builtinBase}),
  ];
  const result = ownTemplates.remove(list, firstId);
  assert.deepEqual(plain(result), [entry(secondId, 'Copy'), entry(thirdId, 'Late copy', {base: builtinBase})]);
  assert.equal(result[1], list[2]);
  assert.deepEqual(list[1], entry(secondId, 'Copy', {base: {...ownBase, hidden: {subject: 'S', body: 'B'}}}));
});

test('dependents returns the templates based on the own template with the id, in menu order', () => {
  const ownBase = {id: firstId, subject: 'Subject', body: 'Body'};
  const list = [
    entry('1111111111111111', 'beta', {base: ownBase}), entry(firstId, 'Original'), entry(secondId, 'Alpha', {base: ownBase}),
    entry(thirdId, 'Other', {base: {id: secondId, subject: 'Subject', body: 'Body'}}),
    entry('2222222222222222', 'Late copy', {base: {key: 'late', subject: 'Late', body: 'I was late.'}}),
  ];
  assert.deepEqual(plain(ownTemplates.dependents(list, firstId).map(({name}) => name)), ['Alpha', 'beta']);
  assert.deepEqual(plain(ownTemplates.dependents(list, thirdId)), []);
});

test('baseSource returns the template the base names as stored, or undefined without a live base', () => {
  const recorded = {subject: 'Old', body: 'Old body'};
  const list = [
    entry(firstId, 'Original'),
    entry(secondId, 'Copy', {base: {id: firstId, ...recorded}}),
    entry(thirdId, 'Late copy', {base: {key: 'late', ...recorded}}),
    entry('1111111111111111', 'Plain'),
    entry('2222222222222222', 'Gone', {base: {key: 'removed', ...recorded}}),
    entry('3333333333333333', 'Deleted', {base: {id: 'aaaaaaaaaaaaaaaa', ...recorded}}),
  ];
  assert.equal(ownTemplates.baseSource(list[1], list, builtins), list[0]);
  assert.equal(ownTemplates.baseSource(list[2], list, builtins), builtins.late);
  for (const template of list.slice(3)) assert.equal(ownTemplates.baseSource(template, list, builtins), undefined);
});

test('baseText returns the current subject and body of the base, built-in or own, or undefined without a live base', () => {
  const recorded = {subject: 'Old', body: 'Old body'};
  const list = [
    entry(firstId, 'Original', {subject: 'New', body: 'New body'}),
    entry(secondId, 'Copy', {base: {id: firstId, ...recorded}}),
    entry(thirdId, 'Late copy', {base: {key: 'late', ...recorded}}),
    entry('1111111111111111', 'Plain'),
    entry('2222222222222222', 'Gone', {base: {key: 'removed', ...recorded}}),
    entry('3333333333333333', 'Deleted', {base: {id: 'aaaaaaaaaaaaaaaa', ...recorded}}),
  ];
  const text = template => {
    const result = ownTemplates.baseText(template, list, builtins);
    return result && plain(result);
  };
  assert.deepEqual(text(list[1]), {subject: 'New', body: 'New body'});
  assert.deepEqual(text(list[2]), {subject: 'Late', body: 'I was late.'});
  for (const template of list.slice(3)) assert.equal(text(template), undefined);
  assert.equal(text(list[0]), undefined);
});

test('baseNoteShown is true while the base text differs from the recorded one and is not the hidden one', () => {
  const recorded = {subject: 'Late', body: 'I was late.'};
  const shown = (base, list = [], found = builtins) => {
    const template = entry(firstId, 'Copy', {base});
    return ownTemplates.baseNoteShown(template, [template, ...list], found);
  };
  assert.equal(shown({key: 'late', ...recorded}), false);
  assert.equal(shown({key: 'late', subject: 'Old', body: 'I was late.'}), true);
  assert.equal(shown({key: 'late', subject: 'Late', body: 'Old body'}), true);
  assert.equal(shown({key: 'late', subject: 'Old', body: 'Old body', hidden: recorded}), false);
  assert.equal(shown({key: 'late', subject: 'Old', body: 'Old body', hidden: {subject: 'Late', body: 'Other'}}), true);
  assert.equal(shown({id: secondId, subject: 'Old', body: 'Old body'}, [entry(secondId, 'Own base')]), true);
  assert.equal(shown({id: secondId, subject: 'Subject', body: 'Body'}, [entry(secondId, 'Own base')]), false);
  assert.equal(shown({key: 'removed', subject: 'Old', body: 'Old body'}), false);
  assert.equal(ownTemplates.baseNoteShown(entry(secondId, 'Plain'), [], builtins), false);
});

// The fingerprint of the text "Subject" / "Body", worked out apart from the module (FNV-1a 32-bit).
const bodyFingerprint = 'e04043d7';

test('baseNoteShown compares the fingerprint of a base with the current text of the base, unless that text is hidden', () => {
  const list = more => [entry(firstId, 'Copy', {base: {id: secondId, ...more}}), entry(secondId, 'Own base')];
  const shown = more => ownTemplates.baseNoteShown(list(more)[0], list(more), builtins);
  assert.equal(shown({fingerprint: bodyFingerprint}), false);
  assert.equal(shown({fingerprint: '00000000'}), true);
  assert.equal(shown({fingerprint: '00000000', hidden: {subject: 'Subject', body: 'Body'}}), false);
});

test('takeBase puts the current text of the base in place of its fingerprint, and hideBaseNote keeps the fingerprint', () => {
  const list = [entry(firstId, 'Copy', {subject: 'Mine', base: {id: secondId, fingerprint: '00000000'}}), entry(secondId, 'Own base')];
  assert.deepEqual(plain(ownTemplates.takeBase(list, firstId, builtins)[0]),
    entry(firstId, 'Copy', {base: {id: secondId, subject: 'Subject', body: 'Body'}}));
  assert.deepEqual(plain(ownTemplates.hideBaseNote(list, firstId, builtins)[0]),
    entry(firstId, 'Copy', {subject: 'Mine', base: {id: secondId, fingerprint: '00000000', hidden: {subject: 'Subject', body: 'Body'}}}));
});

test("takeBase gives the template and its recorded base text the base's current text and drops the hidden text", () => {
  const copy = entry(firstId, 'Copy', {subject: 'Mine', body: 'My body', base: {key: 'late', subject: 'Old', body: 'Old body', hidden: {subject: 'H', body: 'H'}}});
  const ownCopy = entry(thirdId, 'Own copy', {base: {id: secondId, subject: 'Old', body: 'Old body'}});
  const list = [copy, entry(secondId, 'Own base', {subject: 'Base subject', body: 'Base body'}), ownCopy];
  const result = ownTemplates.takeBase(list, firstId, builtins);
  assert.deepEqual(plain(result[0]), entry(firstId, 'Copy', {subject: 'Late', body: 'I was late.', base: {key: 'late', subject: 'Late', body: 'I was late.'}}));
  assert.equal(result[1], list[1]);
  assert.equal(result[2], list[2]);
  assert.deepEqual(plain(ownTemplates.takeBase(list, thirdId, builtins)[2]),
    entry(thirdId, 'Own copy', {subject: 'Base subject', body: 'Base body', base: {id: secondId, subject: 'Base subject', body: 'Base body'}}));
  assert.deepEqual(copy.base.hidden, {subject: 'H', body: 'H'});
});

test('takeBase returns an unchanged copy of the list when the template has no live base', () => {
  const list = [entry(firstId, 'Plain'), entry(secondId, 'Gone', {base: {key: 'removed', subject: 'Old', body: 'Old body'}})];
  for (const id of [firstId, secondId, thirdId]) {
    const result = ownTemplates.takeBase(list, id, builtins);
    assert.deepEqual(plain(result), plain(list));
    assert.notEqual(result, list);
  }
});

test("hideBaseNote records the base's current text as hidden and leaves the template text and recorded base text", () => {
  const copy = entry(firstId, 'Copy', {base: {key: 'late', subject: 'Old', body: 'Old body', hidden: {subject: 'H', body: 'H'}}});
  const list = [copy, entry(secondId, 'Other')];
  const result = ownTemplates.hideBaseNote(list, firstId, builtins);
  assert.deepEqual(plain(result[0]), entry(firstId, 'Copy', {base: {key: 'late', subject: 'Old', body: 'Old body', hidden: {subject: 'Late', body: 'I was late.'}}}));
  assert.equal(result[1], list[1]);
  assert.deepEqual(copy.base.hidden, {subject: 'H', body: 'H'});
  assert.equal(ownTemplates.baseNoteShown(result[0], result, builtins), false);
});

test('hideBaseNote returns an unchanged copy of the list when the template has no live base', () => {
  const list = [entry(firstId, 'Plain'), entry(secondId, 'Gone', {base: {key: 'removed', subject: 'Old', body: 'Old body'}})];
  for (const id of [firstId, secondId, thirdId]) {
    const result = ownTemplates.hideBaseNote(list, id, builtins);
    assert.deepEqual(plain(result), plain(list));
    assert.notEqual(result, list);
  }
});
