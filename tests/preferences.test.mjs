import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const storageKey = 'preferences';
const translationConfig = {defaultLanguage: 'ru', languages: ['ru', 'es']};

// Loads the module (after the scripts it uses) into its own realm, in a browser with the given storage.
function load(localStorage) {
  return loadScripts(
    ['vendor/handlebars.min.js', 'src/templating.js', 'src/own-templates.js', 'src/translation.js', 'src/preferences.js'],
    {localStorage},
  ).FlexPreferences;
}

// What the module reads from a browser whose storage answers with getItem. The result comes from the module's realm,
// so it is returned as plain JSON data, as the module stores it.
function readFrom(getItem) {
  return JSON.parse(JSON.stringify(load({getItem}).read(storageKey, {builtins: {}, translationConfig})));
}

// What the module reads when the browser stores the text under the preferences key.
const readText = text => readFrom(key => key === storageKey ? text : null);

// What the module reads when the browser stores the value as JSON.
const readValue = value => readText(JSON.stringify(value));

test('a browser that stores nothing gives no preferences but an empty list of own templates', () => {
  assert.deepEqual(readText(null), {ownTemplates: []});
});

test('the stored name, interface language, address and own templates are read', () => {
  const stored = {
    ownTemplates: [{id: '0123456789abcdef', name: 'Mine', subject: 'Subject', body: 'Body'}],
    name: 'Ann Driver',
    language: 'ru',
    addresses: {custom: 'mine@example.com'},
  };
  assert.deepEqual(readValue(stored), stored);
});

test('damaged JSON, JSON that is no object and storage that throws read as nothing stored', () => {
  for (const text of ['', '{"name":', 'null', '5', '"text"', 'true']) assert.deepEqual(readText(text), {ownTemplates: []}, text);
  // Refuses every read, as a storage that the browser blocks does.
  const blocked = () => { throw new Error('SecurityError'); };
  assert.deepEqual(readFrom(blocked), {ownTemplates: []});
});

test('a value of the wrong type and an unknown interface language are left out, and the rest is kept', () => {
  assert.deepEqual(readValue({ownTemplates: {}, name: 5, language: 'de', addresses: 'a@example.com'}), {ownTemplates: []});
  assert.deepEqual(readValue({name: 'Ann Driver', language: ['ru'], addresses: {custom: 5}}), {ownTemplates: [], name: 'Ann Driver', addresses: {}});
  assert.equal(readValue({addresses: {custom: 'a'.repeat(300)}}).addresses.custom.length, 254);
});

test('the translation language is read only when the config lists it', () => {
  assert.deepEqual(readValue({translationLanguage: 'es'}), {ownTemplates: [], translationLanguage: 'es'});
  for (const translationLanguage of ['de', 'en', '', 5, null, ['es']]) {
    assert.deepEqual(readValue({translationLanguage}), {ownTemplates: []}, String(translationLanguage));
  }
});

test('written preferences read back the same', () => {
  const stored = new Map();
  const {write} = load({setItem: (key, text) => stored.set(key, text)});
  const preferences = {
    ownTemplates: [{id: '0123456789abcdef', name: 'Mine', subject: 'Subject', body: 'Body'}],
    name: 'Ann Driver',
    language: 'ru',
    translationLanguage: 'es',
    addresses: {custom: 'mine@example.com'},
  };
  assert.equal(write(storageKey, preferences), true);
  assert.deepEqual(readFrom(key => stored.get(key) ?? null), preferences);
});

test('a storage that refuses the preferences gives false instead of its error', () => {
  // Refuses every write, as a full or blocked storage does.
  const setItem = () => { throw new Error('QuotaExceededError'); };
  assert.equal(load({setItem}).write(storageKey, {ownTemplates: []}), false);
});
