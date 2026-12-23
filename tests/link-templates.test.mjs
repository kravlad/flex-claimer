import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const {FlexLinkTemplates} = loadScripts(['src/link-templates.js']);
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

test('a new object holds no texts and no own template', () => {
  const linkTemplates = FlexLinkTemplates.create();
  assert.deepEqual(plain(linkTemplates.texts), {});
  assert.equal(linkTemplates.own, undefined);
});

test('clear drops the texts and the own template, and texts stays the same object', () => {
  const linkTemplates = FlexLinkTemplates.create();
  const {texts} = linkTemplates;
  texts.late = {subject: 'Late from link', body: 'Sent with the link.'};
  linkTemplates.own = {name: 'Gate problem', template: {subject: 'Gate', body: 'Shared text.'}};
  linkTemplates.clear();
  assert.deepEqual(plain(linkTemplates.texts), {});
  assert.equal(linkTemplates.texts, texts);
  assert.equal(linkTemplates.own, undefined);
});
