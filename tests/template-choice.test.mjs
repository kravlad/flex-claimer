import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

// Loads the module into its own realm after the scripts the page loads before it (own template keys come
// from own-templates.js, which needs templating.js).
function load() {
  const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/own-templates.js', 'src/template-choice.js']);
  return context.FlexTemplateChoice;
}

const templateChoice = load();
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

test('trimmed returns the text with the subject and body trimmed and leaves the input unchanged', () => {
  const input = {subject: '  Late {{date}} ', body: '\nI was late.\n\n'};
  assert.deepEqual(plain(templateChoice.trimmed(input)), {subject: 'Late {{date}}', body: 'I was late.'});
  assert.deepEqual(input, {subject: '  Late {{date}} ', body: '\nI was late.\n\n'});
});

test('same is true only when both the subject and the body are equal', () => {
  const late = {subject: 'Late', body: 'I was late.'};
  assert.equal(templateChoice.same(late, {subject: 'Late', body: 'I was late.'}), true);
  assert.equal(templateChoice.same(late, {subject: 'Late again', body: 'I was late.'}), false);
  assert.equal(templateChoice.same(late, {subject: 'Late', body: 'I was very late.'}), false);
});

// The built-in templates by issue type key and the own templates, as the page passes them to resolve.
const builtins = {
  late: {label: 'Late', hint: 'Arrived late', subject: 'Late {{date}}', body: 'I was late.'},
  other: {label: 'Other', hint: 'Anything else', subject: 'Other', body: 'Something else.'},
};
const ownTemplates = [
  {id: '0123456789abcdef', name: 'Late again', subject: 'Late again', body: 'Late once more.', base: {key: 'late', subject: 'Late {{date}}', body: 'I was late.'}},
  {id: 'fedcba9876543210', name: 'Other mine', subject: 'Mine', body: 'My text.'},
];

test('resolve for a built-in key gives its shipped text, the built-in template, no own template and a base on the key', () => {
  const choice = templateChoice.resolve('other', {linkTemplates: {}, ownTemplates, builtins});
  assert.deepEqual(plain(choice), {
    template: {subject: 'Other', body: 'Something else.'},
    builtin: {label: 'Other', hint: 'Anything else', subject: 'Other', body: 'Something else.'},
    base: {key: 'other', subject: 'Other', body: 'Something else.'},
    shared: false,
  });
  assert.equal(choice.own, undefined);
});

test('resolve for a built-in key with a share link template gives the link text as the template', () => {
  const linkTemplates = {late: {subject: 'Late from link', body: 'Sent with the link.'}};
  const choice = templateChoice.resolve('late', {linkTemplates, ownTemplates, builtins});
  assert.deepEqual(plain(choice.template), {subject: 'Late from link', body: 'Sent with the link.'});
});

test('resolve for an own template key gives its stored text, the own template, no built-in one and a base on its id', () => {
  const choice = templateChoice.resolve('own:0123456789abcdef', {linkTemplates: {}, ownTemplates, builtins});
  assert.deepEqual(plain(choice), {
    template: {subject: 'Late again', body: 'Late once more.'},
    own: {id: '0123456789abcdef', name: 'Late again', subject: 'Late again', body: 'Late once more.', base: {key: 'late', subject: 'Late {{date}}', body: 'I was late.'}},
    base: {id: '0123456789abcdef', subject: 'Late again', body: 'Late once more.'},
    name: 'Late again',
    shared: false,
  });
  assert.equal(choice.builtin, undefined);
});

test('resolve for an own template key gives its name and is not shared', () => {
  const choice = templateChoice.resolve('own:0123456789abcdef', {linkTemplates: {}, ownTemplates, builtins});
  assert.equal(choice.name, 'Late again');
  assert.equal(choice.shared, false);
});

test('resolve for a built-in key gives no name and is not shared', () => {
  const choice = templateChoice.resolve('other', {linkTemplates: {}, ownTemplates, builtins});
  assert.equal(choice.name, undefined);
  assert.equal(choice.shared, false);
});

test('resolve for a built-in key bases a save on the shipped text under the key even when a share link changed it', () => {
  const linkTemplates = {late: {subject: 'Late from link', body: 'Sent with the link.'}};
  const choice = templateChoice.resolve('late', {linkTemplates, ownTemplates, builtins});
  assert.deepEqual(plain(choice.base), {key: 'late', subject: 'Late {{date}}', body: 'I was late.'});
});

test('resolve for the share link key gives the link own template text and name, shared, and no own, built-in or base', () => {
  const linkOwn = {name: 'Gate problem', template: {subject: 'Gate {{station}}', body: 'Shared text.'}};
  const choice = templateChoice.resolve('own:link', {linkTemplates: {}, linkOwn, ownTemplates, builtins});
  assert.deepEqual(plain(choice), {template: {subject: 'Gate {{station}}', body: 'Shared text.'}, name: 'Gate problem', shared: true});
  for (const part of ['own', 'builtin', 'base']) assert.equal(choice[part], undefined, part);
});

test('resolve for the empty key, no template chosen, gives no template, name or base and is not shared', () => {
  const choice = templateChoice.resolve('', {linkTemplates: {}, ownTemplates, builtins});
  assert.deepEqual(plain(choice), {shared: false});
});

test('edited compares a text with a stored one as the editor shows them, so line endings alone are no edit', () => {
  const stored = {subject: 'Gate\r\ncode', body: 'One\r\nTwo\rThree'};
  assert.equal(templateChoice.edited({subject: 'Gatecode', body: 'One\nTwo\nThree'}, stored), false);
  assert.equal(templateChoice.edited(stored, stored), false);
  assert.equal(templateChoice.edited({subject: 'Gatecode ', body: 'One\nTwo\nThree'}, stored), true);
  assert.equal(templateChoice.edited({subject: 'Gatecode', body: 'One\nTwo'}, stored), true);
});
