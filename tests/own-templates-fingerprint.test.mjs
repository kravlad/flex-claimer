import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

// Loads the module into its own realm after the scripts the page loads before it (template checks come from
// templating.js), and share-link.js, whose fingerprint a base may hold.
function load() {
  const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/own-templates.js', 'src/share-link.js']);
  return context.FlexOwnTemplates;
}

const ownTemplates = load();
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

// The built-in templates by issue type key, as the page passes them to parse.
const builtins = {late: {subject: 'Late', body: 'I was late.'}, other: {subject: 'Other', body: 'Something else.'}};
const firstId = '0123456789abcdef', secondId = 'fedcba9876543210', thirdId = '00000000ffffffff';

// A valid stored entry with the given id and name.
const entry = (id, name, more = {}) => ({id, name, subject: 'Subject', body: 'Body', ...more});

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
