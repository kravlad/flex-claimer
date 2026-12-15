import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js']);
const templating = context.FlexTemplating;

test('leftVariables lists each template variable left in the text once, in order of appearance', () => {
  assert.deepEqual([...templating.leftVariables('Hi {{name}}, {{date}} at {{start}}; again {{date}}')], ['{{name}}', '{{date}}', '{{start}}']);
});

test('leftVariables finds variables with arguments and across lines', () => {
  assert.deepEqual([...templating.leftVariables('Subject\n{{req:station "DAX5"}}\n{{ details }}')], ['{{req:station "DAX5"}}', '{{ details }}']);
});

test('leftVariables is empty for text without complete variables', () => {
  assert.deepEqual([...templating.leftVariables('Plain {text} with {{open} and {{}} or {{a{b}}')], []);
});
