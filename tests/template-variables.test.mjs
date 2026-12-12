import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
const context = vm.createContext({});
context.window = context;
for (const file of ['vendor/handlebars.min.js', 'src/templating.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
}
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
