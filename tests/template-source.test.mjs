import assert from 'node:assert/strict';
import test from 'node:test';
import {parseTemplate} from './helpers/templates.mjs';

test('parseTemplate: reads the trimmed subject and body of a template', () => {
  const text = '---\nsubject:   Hello {{name}}  \n---\n\n  Body line\n\nSecond line\n\n';
  assert.deepEqual(parseTemplate(text), {subject: 'Hello {{name}}', body: 'Body line\n\nSecond line'});
});

test('parseTemplate: CRLF line endings give the same result as LF', () => {
  const text = '---\r\nsubject:   Hello {{name}}  \r\n---\r\n\r\n  Body line\r\n\r\nSecond line\r\n\r\n';
  assert.deepEqual(parseTemplate(text), {subject: 'Hello {{name}}', body: 'Body line\n\nSecond line'});
});

test('parseTemplate: text without front matter throws', () => {
  assert.throws(() => parseTemplate('Just a body\n'), /front matter/);
});

test('parseTemplate: front matter without a subject line throws', () => {
  assert.throws(() => parseTemplate('---\nother: value\n---\nBody\n'), /subject/);
});
