// Builds dist/index.html (run with `mise run build`): src/index.html with every <link rel="stylesheet"> and
// <script src> inlined, and the data from config.json, translations/ru.json and templates/*.md inlined in place
// of data.js. The result is one self-contained file, so it works from a server, from disk, and in sandboxed
// browsers that can open only the file itself (a Flatpak browser gets the file through the document portal,
// without its folder).
//
// config.json
//   recipients.support / recipients.jeff — fixed recipient: `address`, and `checked` (selected when the page opens).
//   emailText — text the page adds around the template:
//     overnight         appended to {{block}} as " (…)" when the end time is earlier than the start time
//     endingAt          appended to {{block}} as " (… <end time>)" when only the end time is entered
//     startingAt        written in {{blockStart}} as "<date>, … <start time>" when a start time is entered
//     stationLabel      appended as "<stationLabel> <station>" when the template has no {{station}}
//     detailsLabel      appended above the details when the template has no {{details}}
//     signoff           appended (followed by the name) when the template has no {{name}}
//   shortLinks — short links made by outside link shorteners (see src/short-link.js):
//     lifetimeDays      days a short link lives where the shortener supports a lifetime (a positive whole number)
//     shorteners        the shorteners in the order they are asked, each with `name` (shown to the driver),
//                       `api` ("spoo" or "isgd") and `url` (the address of its API)
//   translation — translation of the email and the details (see src/translation.js):
//     languages         the codes of the translation languages offered: those of the browser's Translator API by
//                       Chrome's documentation (https://developer.chrome.com/docs/ai/translator-api), without English
//     defaultLanguage   the code, from `languages`, used until the driver chooses one
//   ownTemplates.nameMaxLength — the longest own template name (a positive integer, in characters as the user
//     sees them, i.e. grapheme clusters as characterCount in src/own-templates.js counts them, after trimming); a
//     longer name is not saved.
//
// translations/ru.json — Russian UI translations. English is the default language; keys are the English UI strings.
//   The build warns about each UI text of the page that has no translation (see scripts/ui-strings.mjs).
//
// templates/**/<key>.md — one file per issue type, picked up automatically, also from nested folders (folders
// only organize files; they do not affect the menu). The key is the file name without .md and must be unique.
// The "Issue type" menu shows the groups sorted by name, each with its templates sorted by file name, then the
// templates without a group. Front matter with one `key: value` per line, then the email body:
//   ---
//   label: Issue type name shown in the menu
//   group: Menu group (optional; without it the template is at the top level of the menu)
//   hint: Help text shown under the menu
//   subject: Email subject template
//   ---
//   Email body template…
// Front matter values are taken as is (no YAML quoting). label, group, hint and the labels of checkboxes in the
// subject and body are UI text: add their translations to translations/ru.json. Template syntax is described in
// src/templating.js.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import {htmlStrings, callStrings, tableStrings, missingTranslations} from './ui-strings.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templatesDir = path.join(root, 'templates');
const sourceFile = path.join(root, 'src', 'index.html');
const outputFile = path.join(root, 'dist', 'index.html');
const fields = ['label', 'hint', 'subject'];
const optionalFields = ['group'];
const emailTextKeys = ['overnight', 'endingAt', 'startingAt', 'stationLabel', 'detailsLabel', 'signoff'];

// Load the same scripts the page uses, so templates are checked by the page's own rules and the share link,
// short link and field texts can be checked for translations.
const context = vm.createContext({URL});
context.window = context;
for (const file of ['vendor/handlebars.min.js', 'src/templating.js', 'src/email-model-format.js', 'src/email-model.js', 'src/own-templates.js', 'src/share-link.js', 'src/short-link.js', 'src/translation.js', 'src/block-fields.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
}
const {check, fields: templateFields} = context.FlexTemplating;

const errors = [];
const warnings = [];

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  } catch (error) {
    errors.push(`${file}: ${error.message}`);
    return null;
  }
}

function checkConfig(config) {
  for (const key of ['support', 'jeff']) {
    const recipient = config.recipients?.[key];
    if (typeof recipient?.address !== 'string' || !recipient.address) errors.push(`config.json: recipients.${key}.address must be a non-empty string`);
    if (typeof recipient?.checked !== 'boolean') errors.push(`config.json: recipients.${key}.checked must be true or false`);
  }
  for (const key of emailTextKeys) {
    if (typeof config.emailText?.[key] !== 'string' || !config.emailText[key]) errors.push(`config.json: emailText.${key} must be a non-empty string`);
  }
  errors.push(...context.FlexShortLink.checkConfig(config.shortLinks));
  errors.push(...context.FlexTranslation.checkConfig(config.translation));
  if (!Number.isInteger(config.ownTemplates?.nameMaxLength) || config.ownTemplates.nameMaxLength < 1) errors.push('config.json: ownTemplates.nameMaxLength must be a positive integer');
}

function checkTranslations(ru) {
  if (!ru || typeof ru !== 'object' || Array.isArray(ru)) errors.push('translations/ru.json: must be an object of "English": "Russian" strings');
  else for (const [key, value] of Object.entries(ru)) {
    if (typeof value !== 'string') errors.push(`translations/ru.json: the translation of "${key}" must be a string`);
  }
}

function parseTemplate(file, ru) {
  const text = fs.readFileSync(path.join(templatesDir, file), 'utf8').replace(/\r\n/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) {
    errors.push(`${file}: expected front matter between two "---" lines at the top of the file`);
    return null;
  }
  const template = {};
  for (const line of match[1].split('\n')) {
    if (!line.trim()) continue;
    const field = line.match(/^(\w+):(.*)$/);
    if (!field) errors.push(`${file}: front matter line is not "key: value": ${line}`);
    else if (![...fields, ...optionalFields].includes(field[1])) errors.push(`${file}: unknown front matter key "${field[1]}" (expected ${[...fields, ...optionalFields].join(', ')})`);
    else template[field[1]] = field[2].trim();
  }
  for (const key of fields) if (!template[key]) errors.push(`${file}: "${key}" is missing or empty`);
  for (const key of optionalFields) if (key in template && !template[key]) errors.push(`${file}: "${key}" is empty (remove the line to leave the template without it)`);
  template.body = match[2].trim();
  if (!template.body) errors.push(`${file}: the email body is empty`);
  const problem = check(template.subject || '', template.body);
  if (problem) errors.push(`${file}: template: ${problem.message}${problem.detail}`);
  for (const key of ['label', 'hint']) {
    if (template[key] && ru && !Object.hasOwn(ru, template[key])) warnings.push(`${file}: ${key} has no Russian translation in translations/ru.json`);
  }
  // Checkbox labels are read only from a template that passed the check; a checkbox without a label shows its name.
  if (!problem && ru) {
    for (const label of Object.values(templateFields(template.subject || '', template.body).checkboxes)) {
      if (label && !Object.hasOwn(ru, label)) warnings.push(`${file}: checkbox label "${label}" has no Russian translation in translations/ru.json`);
    }
  }
  return template;
}

const config = readJson('config.json');
const ru = readJson('translations/ru.json');
if (config) checkConfig(config);
if (ru) checkTranslations(ru);

// Every templates/**/*.md (paths relative to templates/), keyed by file name and ordered by it; the page
// builds the menu from this order.
const templates = {};
const templateFiles = fs.readdirSync(templatesDir, {recursive: true})
  .filter(file => file.endsWith('.md') && fs.statSync(path.join(templatesDir, file)).isFile())
  .sort((a, b) => path.basename(a) < path.basename(b) ? -1 : path.basename(a) > path.basename(b) ? 1 : 0);
if (!templateFiles.length) errors.push('templates/: no .md files');
const keyFiles = {};
for (const file of templateFiles) {
  const name = path.basename(file);
  const key = name.slice(0, -3);
  // A key must start with a letter: JavaScript puts integer-like keys ("123") first, which would break the order.
  if (!/^[A-Za-z][A-Za-z0-9_-]*\.md$/.test(name)) errors.push(`${file}: the file name must start with a letter and use only letters, digits, "-" and "_"`);
  if (key in keyFiles) {
    errors.push(`${file}: the same file name as ${keyFiles[key]}; template file names must be unique across folders`);
    continue;
  }
  keyFiles[key] = file;
  templates[key] = parseTemplate(file, ru);
}
const untranslatedGroups = new Set(Object.values(templates).map(template => template?.group).filter(group => group && ru && !Object.hasOwn(ru, group)));
for (const group of untranslatedGroups) warnings.push(`group "${group}" has no Russian translation in translations/ru.json`);

// The page's UI texts (see scripts/ui-strings.mjs): the markup of src/index.html, the literals the page scripts
// translate, the share link texts, the short link texts and the field texts.
if (ru) {
  const scripts = fs.readdirSync(path.join(root, 'src')).filter(file => file.endsWith('.js'))
    .map(file => fs.readFileSync(path.join(root, 'src', file), 'utf8'));
  const uiStrings = [...htmlStrings(fs.readFileSync(sourceFile, 'utf8')), ...scripts.flatMap(callStrings), ...tableStrings(context.FlexShareLink.texts), ...tableStrings(context.FlexShortLink.texts), ...tableStrings(context.FlexBlockFields.texts)];
  for (const text of missingTranslations(uiStrings, ru)) warnings.push(`UI text "${text}" has no Russian translation in translations/ru.json`);
}

// Replaces each <script src="…"></script> in src/index.html with an inline script. "data.js" is the
// generated data; other paths are files relative to src/. `<` in the data is written as <, so no
// template text can close the script element; a script file that contains "</script" or "<!--" is an error.
function inlineScripts(html, data) {
  let count = 0;
  const output = html.replace(/<script src="([^"]+)"><\/script>/g, (_, src) => {
    count++;
    if (src === 'data.js') {
      const json = JSON.stringify(data, null, 2).replace(/</g, '\\u003c');
      return `<script>\n// Generated by scripts/build.mjs from config.json, translations/ru.json and templates/*.md.\nwindow.FLEX_CLAIMER_DATA = ${json};\n</script>`;
    }
    const file = path.join(root, 'src', src);
    if (!fs.existsSync(file)) {
      errors.push(`src/index.html: script "${src}" not found`);
      return '';
    }
    const code = fs.readFileSync(file, 'utf8');
    if (/<\/script|<!--/i.test(code)) errors.push(`src/index.html: script "${src}" contains "</script" or "<!--" and cannot be inlined`);
    return `<script>\n// ${path.relative(root, file)}\n${code.trimEnd()}\n</script>`;
  });
  if (!count) errors.push('src/index.html: no <script src="…"></script> found');
  return output;
}

// Replaces each <link rel="stylesheet" href="…"> in src/index.html with an inline <style>; paths are relative
// to src/. A stylesheet that contains "</style" is an error.
function inlineStyles(html) {
  return html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, href) => {
    const file = path.join(root, 'src', href);
    if (!fs.existsSync(file)) {
      errors.push(`src/index.html: stylesheet "${href}" not found`);
      return '';
    }
    const css = fs.readFileSync(file, 'utf8').trimEnd();
    if (/<\/style/i.test(css)) errors.push(`src/index.html: stylesheet "${href}" contains "</style" and cannot be inlined`);
    return `<style>\n${css.split('\n').map(line => line && `    ${line}`).join('\n')}\n  </style>`;
  });
}

const page = errors.length ? '' : inlineScripts(inlineStyles(fs.readFileSync(sourceFile, 'utf8')), {config, translations: {ru}, templates});

for (const warning of warnings) console.warn(`warning: ${warning}`);
if (errors.length) {
  for (const error of errors) console.error(`error: ${error}`);
  process.exit(1);
}
fs.mkdirSync(path.dirname(outputFile), {recursive: true});
fs.writeFileSync(outputFile, page.replace(/<!-- `mise run build` inlines[\s\S]*?-->\n\s*/,
  '<!-- Generated by scripts/build.mjs from src/index.html: edit the sources and run `mise run build`. -->\n  '));
console.log(`dist/index.html: ${Object.keys(ru).length} translations, ${templateFiles.length} templates, styles and scripts inlined`);
