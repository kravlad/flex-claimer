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
const {emailText} = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const templatesDir = path.join(root, 'templates');
const files = fs.readdirSync(templatesDir, {recursive: true}).filter(file => file.endsWith('.md')).sort();

// A template whose subject carries the date also writes it in the body, with and without a start time.
for (const file of files) {
  const source = fs.readFileSync(path.join(templatesDir, file), 'utf8');
  const [, frontMatter, body] = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const subject = frontMatter.match(/^subject: (.*)$/m)?.[1] ?? '';
  if (!templating.fields(subject).visible.includes('date')) continue;
  test(`${file}: the body writes the date the subject carries`, () => {
    for (const values of [{date: '2026-10-01', start: '09:00'}, {date: '2026-10-01'}]) {
      const email = templating.email({subject, body}, values, emailText);
      assert.ok(email.subject.includes('October 1, 2026'), `subject: ${email.subject}`);
      assert.ok(email.body.includes('October 1, 2026'), `body: ${email.body.split('\n')[2]}`);
    }
  });
}
