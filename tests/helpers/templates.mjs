import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const templatesDir = fileURLToPath(new URL('../../templates/', import.meta.url));

// Parses the text of a built-in template as the build does: front matter between two "---" lines, then the body.
// Returns the trimmed `subject` value and the trimmed `body`. Throws when there is no front matter or no subject.
export function parseTemplate(text) {
  const match = text.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error('expected front matter between two "---" lines at the top of the template');
  const [, frontMatter, body] = match;
  const subject = frontMatter.match(/^subject:(.*)$/m);
  if (!subject) throw new Error('expected a "subject:" line in the front matter of the template');
  return {subject: subject[1].trim(), body: body.trim()};
}

// Reads and parses one built-in template; `file` is relative to the templates folder, e.g. 'folder/name.md'.
export function readTemplate(file) {
  return parseTemplate(fs.readFileSync(path.join(templatesDir, file), 'utf8'));
}

// Reads and parses every built-in template (.md files under templates/, recursive, sorted by path) as
// `{file, subject, body}`, so a test can check all templates without listing them.
export function readTemplates() {
  return fs.readdirSync(templatesDir, {recursive: true}).filter(file => file.endsWith('.md')).sort()
    .map(file => ({file, ...readTemplate(file)}));
}
