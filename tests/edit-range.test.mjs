import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const editRanges = loadScripts(['src/edit-range.js']).FlexEditRange;
// The module's values come from another realm; a JSON round trip makes them comparable with deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

test('the edit range of an input comes from the selection the driver changed', () => {
  const range = (...args) => plain(editRanges.editRange(...args));
  assert.deepEqual(range('aab', 'aaab', {start: 2, end: 2}, 'insertText'), {start: 2, end: 2, text: 'a'});
  assert.deepEqual(range('aab', 'aaab', {start: 0, end: 0}, 'insertText'), {start: 0, end: 0, text: 'a'});
  assert.deepEqual(range('xaa', 'xa', {start: 2, end: 2}, 'deleteContentBackward'), {start: 1, end: 2, text: ''});
  assert.deepEqual(range('xaa', 'xa', {start: 1, end: 1}, 'deleteContentForward'), {start: 1, end: 2, text: ''});
  assert.deepEqual(range('one two', 'one ', {start: 7, end: 7}, 'deleteWordBackward'), {start: 4, end: 7, text: ''});
  assert.deepEqual(range('one two', 'one 2', {start: 4, end: 7}, 'insertText'), {start: 4, end: 7, text: '2'});
  assert.deepEqual(range('one two', 'one', {start: 3, end: 7}, 'deleteContentBackward'), {start: 3, end: 7, text: ''});
});

test('the edit range falls back to comparing the texts when the selection does not explain the change', () => {
  const range = (...args) => plain(editRanges.editRange(...args));
  assert.deepEqual(range('abc', 'aXc', {start: 0, end: 0}, 'historyUndo'), {start: 1, end: 2, text: 'X'});
  assert.deepEqual(range('abc', 'abc', undefined, 'historyRedo'), {start: 3, end: 3, text: ''});
  assert.deepEqual(range('aab', 'aaab'), {start: 2, end: 2, text: 'a'});
});
