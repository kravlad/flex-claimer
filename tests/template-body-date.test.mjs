import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js']);
const templating = context.FlexTemplating;
const {emailText} = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const templatesDir = path.join(root, 'templates');
const files = fs.readdirSync(templatesDir, {recursive: true}).filter(file => file.endsWith('.md')).sort();

// The built-in templates that use the date anywhere, in the subject or the body.
const dated = files.map(file => {
  const source = fs.readFileSync(path.join(templatesDir, file), 'utf8');
  const [, frontMatter, body] = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const subject = frontMatter.match(/^subject: (.*)$/m)?.[1] ?? '';
  return {file, subject, body};
}).filter(({subject, body}) => templating.fields(subject, body).visible.includes('date'));

test('built-in templates that use the date are found', () => {
  assert.ok(dated.length > 0);
});

// A template that uses the date writes it in the first paragraph after the greeting, with and without a start
// time, and a subject that carries the date shows it too.
for (const {file, subject, body} of dated) {
  const subjectDated = templating.fields(subject).visible.includes('date');
  test(`${file}: the first paragraph of the body writes the date`, () => {
    for (const values of [{date: '2026-10-01', start: '09:00'}, {date: '2026-10-01'}]) {
      const email = templating.email({subject, body}, values, emailText);
      if (subjectDated) assert.ok(email.subject.includes('October 1, 2026'), `subject: ${email.subject}`);
      assert.ok(email.body.split('\n\n')[1].includes('October 1, 2026'), `body: ${email.body}`);
    }
  });
}
