import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
// Loads the module into its own realm with only the given web APIs, after the scripts the page loads
// before it (the field formats come from templating.js, the model checks from email-model.js).
function load(apis) {
  const context = vm.createContext({...apis});
  context.window = context;
  for (const file of ['vendor/handlebars.min.js', 'src/templating.js', 'src/email-model.js', 'src/own-templates.js', 'src/share-link.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, {filename: file});
  }
  return context.FlexShareLink;
}

const {CompressionStream, DecompressionStream, TextEncoder, TextDecoder, btoa, atob} = globalThis;
const shareLink = load({CompressionStream, DecompressionStream, TextEncoder, TextDecoder, btoa, atob});
// A browser without compression streams.
const plainLink = load({TextEncoder, TextDecoder, btoa, atob});

// Expected values are FNV-1a 32-bit computed independently (published vectors and a Python reference).
test('fingerprint of an empty subject and body is the FNV-1a hash of a single newline', () => {
  assert.equal(shareLink.fingerprint('', ''), '0f0c6cdd');
});

test('fingerprint matches known FNV-1a values for subject and body joined by a newline', () => {
  assert.equal(shareLink.fingerprint('a', 'b'), '28e4c710');
  assert.equal(shareLink.fingerprint('Hi', 'Body'), '93cd955c');
});

test('fingerprint is stable and changes when the subject or the body changes', () => {
  assert.equal(shareLink.fingerprint('Late', 'Body'), shareLink.fingerprint('Late', 'Body'));
  assert.notEqual(shareLink.fingerprint('Late', 'Body'), shareLink.fingerprint('Late!', 'Body'));
  assert.notEqual(shareLink.fingerprint('Late', 'Body'), shareLink.fingerprint('Late', 'Body.'));
  assert.match(shareLink.fingerprint('Late', 'Body'), /^[0-9a-f]{8}$/);
});

test('fingerprint hashes UTF-16 code units, so Cyrillic and emoji text has its own known value', () => {
  assert.equal(shareLink.fingerprint('Я', '🚚'), 'be0d202b');
});

test('replaceName turns every occurrence of the name into the name placeholder', () => {
  assert.equal(shareLink.replaceName('Hi, Ann Lee. Ann Lee here.', 'Ann Lee'), 'Hi, {{name}}. {{name}} here.');
});

test('replaceName leaves the text unchanged when the name is empty or only whitespace', () => {
  assert.equal(shareLink.replaceName('Hi there', ''), 'Hi there');
  assert.equal(shareLink.replaceName('Hi  there', ' '), 'Hi  there');
});

test('replaceName matches the name without its surrounding whitespace', () => {
  assert.equal(shareLink.replaceName('Thanks, Ann Lee', '  Ann Lee '), 'Thanks, {{name}}');
});

test('replaceName leaves text that does not contain the name unchanged', () => {
  assert.equal(shareLink.replaceName('Hello support.', 'Ann Lee'), 'Hello support.');
});

test('replaceName replaces the name only as a whole word, not inside other words', () => {
  assert.equal(shareLink.replaceName('Al, Also Hal Al2 _Al Al. Alé Al', 'Al'), '{{name}}, Also Hal Al2 _{{name}} {{name}}. Alé {{name}}');
  assert.equal(shareLink.replaceName('{{date}}Al{{station}}', 'Al'), '{{date}}{{name}}{{station}}');
  assert.equal(shareLink.replaceName('Иван, Иванов', 'Иван'), '{{name}}, Иванов');
});

test('replaceName matches a name with RegExp characters literally', () => {
  assert.equal(shareLink.replaceName('Hi A.B (x), AxB', 'A.B (x)'), 'Hi {{name}}, AxB');
});

test('fillName puts the trimmed name into every name placeholder', () => {
  assert.equal(shareLink.fillName('Hi, {{name}}. {{name}} here.', ' Ann Lee '), 'Hi, Ann Lee. Ann Lee here.');
});

test('fillName keeps the name placeholder when the name is empty or only whitespace', () => {
  assert.equal(shareLink.fillName('Thanks, {{name}}', ''), 'Thanks, {{name}}');
  assert.equal(shareLink.fillName('Thanks, {{name}}', '  '), 'Thanks, {{name}}');
});

// Values from the module's realm are compared as plain JSON data.
const plain = value => JSON.parse(JSON.stringify(value));

test('a built-in template reference survives a compressed share link', async () => {
  const state = {template: {key: 'late', builtin: '0f0c6cdd'}};
  const fragment = await shareLink.encode(state);
  assert.match(fragment, /^v1\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(plain(await shareLink.decode(fragment)), {state, problems: []});
});

test('an own template travels under the key of the built-in "Other issue" type', () => {
  assert.equal(shareLink.ownTemplateKey, 'custom');
});

// A serialized email model (see FlexEmailModel.checkModel) with a condition, a value and manual text.
const boundModel = {
  fields: ['date', 'start'],
  subject: [{t: 'Late '}, {v: 'date'}, {if: 'start', then: [{v: 'start', p: ', '}], else: [{m: 'no start, {{name}}'}]}],
  body: [{m: 'Sorry'}],
  tail: [{add: 'signoff'}],
};
const parts = [
  ['a custom template with its own subject and body', {template: {key: 'custom', subject: 'Late {{date}}', body: 'Hi, {{name}}'}}],
  ['an own template with its name, subject and body', {template: {key: 'custom', name: 'Мой шаблон 🚚', subject: 'Late {{date}}', body: 'Hi'}}],
  ['an own template with its name, id, subject and body', {template: {key: 'custom', name: 'Gate code', id: '0123456789abcdef', subject: 'Late', body: 'Hi'}}],
  ['fields with standard and custom keys', {fields: {date: '2026-10-01', start: '09:00', end: '', station: 'DXX1', details: 'Gate 3', route_id: 'R7'}}],
  ['manual edits of the subject and body', {edits: {subject: 'Late today', body: 'Sorry, {{name}}'}}],
  ['manual edits with their bound values', {edits: {subject: 'Late October 1, 2026', body: 'Sorry\n\nThanks,', model: boundModel}}],
  ['manual text that hides the whitespace before it', {edits: {subject: 'Late October 1, 2026', body: 'Hi. Sorry\n\nThanks,',
    model: {...boundModel, body: [{t: 'Hi.\n'}, {unless: 'start', then: [{t: 'No start.\n'}], else: []}, {m: ' Sorry', h: true}]}}}],
  ['manual text that hides the whitespace after it', {edits: {subject: 'Late October 1, 2026', body: 'Note: Started.\nHi.\n\nThanks,',
    model: {...boundModel, body: [{m: 'Note: ', a: true}, {if: 'start', then: [{t: '\n'}, {t: 'Started.\n'}], else: []}, {t: '\nHi.'}]}}}],
  ['recipients', {recipients: {support: true, jeff: false, custom: true, address: 'lead@example.com'}}],
  ['the generated email', {email: {to: ['support@example.com', 'lead@example.com'], subject: 'Late', body: 'Hi'}}],
  ['Cyrillic and emoji text', {email: {to: ['support@example.com'], subject: 'Опоздание 🚚', body: 'Привет, {{name}} 👋'}}],
];
for (const [name, state] of parts) {
  test(`a compressed share link keeps ${name}`, async () => {
    const fragment = await shareLink.encode(state);
    assert.match(fragment, /^v1\./);
    assert.deepEqual(plain(await shareLink.decode(fragment)), {state, problems: []});
  });
}
for (const [name, state] of parts) {
  test(`an uncompressed share link keeps ${name}`, async () => {
    const fragment = await plainLink.encode(state);
    assert.match(fragment, /^v1u\.[A-Za-z0-9_-]+$/);
    assert.deepEqual(plain(await plainLink.decode(fragment)), {state, problems: []});
  });
}

test('a compressed share link keeps a long body whose compressed data spans several base64 chunks', async () => {
  let seed = 1, body = '';
  while (body.length < 100000) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    body += String.fromCharCode(33 + (seed >>> 0) % 94);
  }
  const state = {email: {to: [], subject: 'Long', body}};
  const fragment = await shareLink.encode(state);
  assert.ok(fragment.length > 0x8000 * 2, 'the compressed data must exceed two chunks');
  assert.deepEqual(plain(await shareLink.decode(fragment)), {state, problems: []});
});

test('a browser with compression streams opens an uncompressed share link', async () => {
  const state = {edits: {subject: 'Late', body: 'Hi'}};
  const fragment = await plainLink.encode(state);
  assert.deepEqual(plain(await shareLink.decode(fragment)), {state, problems: []});
});

test('a browser without decompression reports a compressed share link as a compression problem', async () => {
  const fragment = await shareLink.encode({edits: {subject: 'Late', body: 'Hi'}});
  assert.deepEqual(plain(await plainLink.decode(fragment)), {state: {}, problems: [{part: 'compression'}]});
});

test('decode accepts the fragment with its leading hash', async () => {
  const state = {edits: {subject: 'Late', body: 'Hi'}};
  for (const link of [shareLink, plainLink]) {
    const fragment = await link.encode(state);
    assert.deepEqual(plain(await link.decode(`#${fragment}`)), {state, problems: []});
  }
});

test('a share link of another version is reported with that version and opens nothing', async () => {
  assert.deepEqual(plain(await shareLink.decode('v2.eyJ9')), {state: {}, problems: [{part: 'version', version: '2'}]});
  assert.deepEqual(plain(await shareLink.decode('#v10u.e30')), {state: {}, problems: [{part: 'version', version: '10'}]});
});

const broken = {state: {}, problems: [{part: 'link'}]};

test('a fragment without a well-formed version prefix or without data is a broken link', async () => {
  for (const fragment of ['', '#', 'hello', 'v.e30', 'v1e30', 'V1.e30', 'v1x.e30', 'v1.', '#v1u.']) {
    assert.deepEqual(plain(await shareLink.decode(fragment)), broken, fragment);
  }
});

test('data that is not base64url is a broken link', async () => {
  for (const fragment of ['v1u.e3+0', 'v1u.e3/0', 'v1u.e30=', 'v1u.e3 0', 'v1u.e30%', 'v1u.eyJ9e', 'v1.eJ!']) {
    assert.deepEqual(plain(await shareLink.decode(fragment)), broken, fragment);
  }
});

test('a compressed share link cut short is a broken link', async () => {
  const fragment = await shareLink.encode({email: {to: ['support@example.com'], subject: 'Late', body: 'Hi there'}});
  for (const cut of [fragment.slice(0, -6), fragment.slice(0, 8)]) {
    assert.deepEqual(plain(await shareLink.decode(cut)), broken, cut);
  }
});

test('data that is not UTF-8 JSON of an object is a broken link', async () => {
  const invalidUtf8 = Buffer.concat([Buffer.from('{"edits":{"subject":"'), Buffer.from([0xff]), Buffer.from('","body":""}}')]);
  const payloads = [invalidUtf8, Buffer.from([0xff, 0xfe, 0x7b, 0x7d]), 'not json', '{"edits":', '[1,2]', '"text"', 'null', '42'].map(Buffer.from);
  for (const payload of payloads) {
    for (const fragment of [`v1u.${payload.toString('base64url')}`, `v1.${zlib.deflateSync(payload).toString('base64url')}`]) {
      assert.deepEqual(plain(await shareLink.decode(fragment)), broken, fragment);
    }
  }
});

const validState = {
  template: {key: 'late', builtin: '0f0c6cdd'},
  fields: {date: '2026-10-01', start: '09:00', end: '13:00', station: 'DXX1', details: '', route_id: 'R7'},
  edits: {subject: 'Late', body: 'Hi, {{name}}'},
  recipients: {support: true, jeff: false, custom: true, address: 'lead@example.com'},
  email: {to: ['support@example.com'], subject: 'Late', body: 'Hi'},
};

// Encodes the valid state with one part replaced and decodes it again.
async function decodeWith(part, value) {
  return plain(await shareLink.decode(await shareLink.encode({...validState, [part]: value})));
}

// The valid state without one part.
function without(part) {
  const {[part]: dropped, ...rest} = validState;
  return rest;
}

test('a whole valid state opens without problems', async () => {
  assert.deepEqual(await decodeWith('template', validState.template), {state: validState, problems: []});
});

test('an invalid template is dropped with a template problem while the other parts open', async () => {
  const invalid = [null, 'late', [], {}, {key: '', builtin: '0f0c6cdd'}, {key: 'late', builtin: '0F0C6CDD'}, {key: 'late', builtin: 'abc'},
    {key: 'late', builtin: 12345678}, {key: 7, builtin: '0f0c6cdd'}, {key: 'custom', subject: 'Late'}, {key: 'custom', subject: 'Late', body: 3},
    {key: '', subject: 'Late', body: 'Hi'}, {subject: 'Late', body: 'Hi'}];
  for (const template of invalid) {
    assert.deepEqual(await decodeWith('template', template), {state: without('template'), problems: [{part: 'template'}]}, JSON.stringify(template));
  }
});

test('a template name with surrounding whitespace opens trimmed', async () => {
  const template = {key: 'custom', name: '  Gate code  ', subject: 'Late', body: 'Hi'};
  assert.deepEqual(await decodeWith('template', template), {state: {...validState, template: {...template, name: 'Gate code'}}, problems: []});
});

test('a template with a damaged name is dropped with a template problem while the other parts open', async () => {
  const text = {key: 'custom', subject: 'Late', body: 'Hi'};
  const damaged = [{...text, name: ''}, {...text, name: '   '}, {...text, name: 7}, {...text, name: null}, {...text, name: ['Gate']},
    {key: 'late', builtin: '0f0c6cdd', name: 'Gate code'}];
  for (const template of damaged) {
    assert.deepEqual(await decodeWith('template', template), {state: without('template'), problems: [{part: 'template'}]}, JSON.stringify(template));
  }
});

test('a template with an invalid id is dropped with a template problem while the other parts open', async () => {
  const named = {key: 'custom', name: 'Gate code', subject: 'Late', body: 'Hi'};
  const damaged = ['0123456789ABCDEF', '0123456789abcde', '0123456789abcdef0', '0123456789abcdeg', '', 7, null, ['0123456789abcdef']];
  for (const id of damaged) {
    assert.deepEqual(await decodeWith('template', {...named, id}), {state: without('template'), problems: [{part: 'template'}]}, JSON.stringify(id));
  }
});

test('a template with an id but no name is dropped with a template problem while the other parts open', async () => {
  const id = '0123456789abcdef';
  const unnamed = [{key: 'custom', id, subject: 'Late', body: 'Hi'}, {key: 'late', id, builtin: '0f0c6cdd'}];
  for (const template of unnamed) {
    assert.deepEqual(await decodeWith('template', template), {state: without('template'), problems: [{part: 'template'}]}, JSON.stringify(template));
  }
});

test('invalid manual edits are dropped with an edits problem while the other parts open', async () => {
  for (const edits of [null, 'Late', [], {subject: 'Late'}, {body: 'Hi'}, {subject: 1, body: 'Hi'}, {subject: 'Late', body: null}]) {
    assert.deepEqual(await decodeWith('edits', edits), {state: without('edits'), problems: [{part: 'edits'}]}, JSON.stringify(edits));
  }
});

test('damaged bound values of manual edits are dropped on their own while the manual edits open as text', async () => {
  for (const model of [null, 'model', {...boundModel, subject: [{v: 'not a name'}]}, {...boundModel, tail: [{t: 'x'}]}]) {
    assert.deepEqual(await decodeWith('edits', {subject: 'Late', body: 'Hi', model}),
      {state: {...validState, edits: {subject: 'Late', body: 'Hi'}}, problems: [{part: 'boundValues'}]}, JSON.stringify(model));
  }
});

test('the bound values of manual edits keep only their known properties', async () => {
  const model = {...boundModel, extra: 1};
  assert.deepEqual(await decodeWith('edits', {subject: 'Late', body: 'Hi', model, more: 2}),
    {state: {...validState, edits: {subject: 'Late', body: 'Hi'}}, problems: [{part: 'boundValues'}]});
  assert.deepEqual(await decodeWith('edits', {subject: 'Late', body: 'Hi', model: boundModel, more: 2}),
    {state: {...validState, edits: {subject: 'Late', body: 'Hi', model: boundModel}}, problems: []});
});

test('the sender\'s name becomes the placeholder in the literal text of bound values, and the receiver\'s name fills it', () => {
  const sent = plain(shareLink.replaceModelName({...boundModel, body: [{m: 'Sorry, Ann'}, {if: 'start', then: [{t: 'Ann '}], else: []}]}, ' Ann '));
  assert.deepEqual(sent.body, [{m: 'Sorry, {{name}}'}, {if: 'start', then: [{t: '{{name}} '}], else: []}]);
  assert.deepEqual(sent.subject, boundModel.subject);
  const opened = plain(shareLink.fillModelName(sent, 'Bo'));
  assert.deepEqual(opened.body, [{m: 'Sorry, Bo'}, {if: 'start', then: [{t: 'Bo '}], else: []}]);
  assert.deepEqual(opened.subject[2].else, [{m: 'no start, Bo'}]);
  assert.deepEqual(plain(shareLink.fillModelName(sent, '')), sent);
});

test('invalid recipients are dropped with a recipients problem while the other parts open', async () => {
  const valid = validState.recipients;
  const invalid = [null, true, [], {...valid, support: 'yes'}, {...valid, jeff: 1}, {...valid, custom: null}, {...valid, address: false},
    {jeff: false, custom: true, address: ''}, {support: true, jeff: false, custom: false}];
  for (const recipients of invalid) {
    assert.deepEqual(await decodeWith('recipients', recipients), {state: without('recipients'), problems: [{part: 'recipients'}]}, JSON.stringify(recipients));
  }
});

test('an invalid generated email is dropped with an email problem while the other parts open', async () => {
  const valid = validState.email;
  const invalid = [null, 'Late', [], {...valid, to: 'support@example.com'}, {...valid, to: ['support@example.com', 3]}, {...valid, to: {}},
    {...valid, subject: null}, {...valid, body: 1}, {to: [], subject: 'Late'}];
  for (const email of invalid) {
    assert.deepEqual(await decodeWith('email', email), {state: without('email'), problems: [{part: 'email'}]}, JSON.stringify(email));
  }
});

test('fields that are not an object are dropped with a fields problem while the other parts open', async () => {
  for (const fields of [null, 'date', [], ['2026-10-01'], 5, true]) {
    assert.deepEqual(await decodeWith('fields', fields), {state: without('fields'), problems: [{part: 'fields'}]}, JSON.stringify(fields));
  }
});

// Decodes the valid fields with one entry set to the given value, expecting that entry dropped.
async function assertFieldDropped(key, value) {
  const decoded = await decodeWith('fields', {...validState.fields, [key]: value});
  const {[key]: dropped, ...kept} = validState.fields;
  assert.deepEqual(decoded, {state: {...validState, fields: kept}, problems: [{part: 'field', key}]}, `${key}: ${JSON.stringify(value)}`);
}

test('a date that is not a real calendar date is dropped with a field problem while the other fields open', async () => {
  for (const date of ['2026-02-30', '2026-13-01', '2025-02-29', '0000-01-01', '2026-1-01', '01.10.2026', '2026-10-01T00:00', ' ']) {
    await assertFieldDropped('date', date);
  }
});

test('a start or end that is not a time from 00:00 to 23:59 is dropped with a field problem while the other fields open', async () => {
  for (const key of ['start', 'end']) {
    for (const time of ['24:00', '23:60', '9:00', '09:00:00', '0900', 'noon', ' ']) await assertFieldDropped(key, time);
  }
});

test('empty date, start and end fields open as empty', async () => {
  const fields = {...validState.fields, date: '', start: '', end: ''};
  assert.deepEqual(await decodeWith('fields', fields), {state: {...validState, fields}, problems: []});
});

test('a field whose key is not a field name is dropped with a field problem while the other fields open', async () => {
  for (const key of ['1st', '_hidden', 'route-id', 'route id', '', 'день']) await assertFieldDropped(key, 'value');
});

test('a name entry in the fields is dropped silently while the other fields open', async () => {
  assert.deepEqual(await decodeWith('fields', {...validState.fields, name: 'Ann Lee'}), {state: validState, problems: []});
});

test('a field whose value is not text is dropped with a field problem while the other fields open', async () => {
  for (const key of ['date', 'start', 'station', 'details', 'route_id']) {
    for (const value of [null, 7, true, [], {}]) await assertFieldDropped(key, value);
  }
});

test('unknown parts of a share link are ignored without a problem', async () => {
  assert.deepEqual(await decodeWith('agent', {ready: true}), {state: validState, problems: []});
});

test('several invalid parts and field entries are all reported while the valid ones open', async () => {
  const state = {...validState, template: {key: ''}, fields: {...validState.fields, date: '2026-02-30', end: '24:00'}, email: null};
  const {date, end, ...fields} = validState.fields;
  assert.deepEqual(plain(await shareLink.decode(await shareLink.encode(state))), {
    state: {fields, edits: validState.edits, recipients: validState.recipients},
    problems: [{part: 'template'}, {part: 'field', key: 'date'}, {part: 'field', key: 'end'}, {part: 'email'}],
  });
});

const builtins = {late: {subject: 'Late {{date}}', body: 'Hi', label: 'Late'}, custom: {subject: 'Custom', body: 'Body', label: 'Custom'}};
const lateMarker = {key: 'late', builtin: shareLink.fingerprint('Late {{date}}', 'Hi')};

test('openTemplate opens a built-in marker of a known type as the current built-in template', () => {
  assert.deepEqual(plain(shareLink.openTemplate(lateMarker, builtins)), {key: 'late', template: {subject: 'Late {{date}}', body: 'Hi'}});
});

test('openTemplate notes that a built-in template changed when the marker fingerprint differs', () => {
  assert.deepEqual(plain(shareLink.openTemplate({key: 'late', builtin: '00000000'}, builtins)),
    {key: 'late', template: {subject: 'Late {{date}}', body: 'Hi'}, note: 'templateUpdated'});
});

test('openTemplate opens valid template text of a known type for that type', () => {
  assert.deepEqual(plain(shareLink.openTemplate({key: 'late', subject: 'Mine {{station}}', body: 'Text'}, builtins)),
    {key: 'late', template: {subject: 'Mine {{station}}', body: 'Text'}});
});

test('openTemplate opens valid template text of a type that no longer exists as the custom type with a note', () => {
  assert.deepEqual(plain(shareLink.openTemplate({key: 'removedType', subject: 'Old {{station}}', body: 'Old'}, builtins)),
    {key: 'custom', template: {subject: 'Old {{station}}', body: 'Old'}, note: 'typeRemoved'});
});

test('openTemplate reports invalid template text as a template problem and still selects a known type', () => {
  assert.deepEqual(plain(shareLink.openTemplate({key: 'late', subject: 'Broken {{#if station}}', body: 'Body'}, builtins)),
    {key: 'late', problem: {part: 'template'}});
  // Text that parses but fails the page's template check (conflicting defaults) is a template problem too.
  assert.deepEqual(plain(shareLink.openTemplate({key: 'late', subject: '{{date "2026-01-01"}}', body: '{{date "2026-01-02"}}'}, builtins)),
    {key: 'late', problem: {part: 'template'}});
});

test('openTemplate opens a named template as its text under its name, for no issue type, whatever its key', () => {
  for (const key of ['custom', 'late', 'removedType']) {
    assert.deepEqual(plain(shareLink.openTemplate({key, name: 'Gate code', subject: 'Gate {{station}}', body: 'Text'}, builtins)),
      {name: 'Gate code', template: {subject: 'Gate {{station}}', body: 'Text'}}, key);
  }
});

test('openTemplate opens a named template with an id as its name, id and text', () => {
  assert.deepEqual(plain(shareLink.openTemplate({key: 'custom', name: 'Gate code', id: '0123456789abcdef', subject: 'Gate {{station}}', body: 'Text'}, builtins)),
    {name: 'Gate code', id: '0123456789abcdef', template: {subject: 'Gate {{station}}', body: 'Text'}});
});

test('openTemplate reports a named template whose text fails the check as a template problem without a key', () => {
  assert.deepEqual(plain(shareLink.openTemplate({key: 'custom', name: 'Gate code', subject: 'Broken {{#if station}}', body: 'Body'}, builtins)),
    {problem: {part: 'template'}});
});

test('openTemplate reports invalid text or a built-in marker of a type that no longer exists as a template problem without a key', () => {
  assert.deepEqual(plain(shareLink.openTemplate({key: 'removedType', subject: 'Broken {{#if station}}', body: 'Body'}, builtins)),
    {problem: {part: 'template'}});
  assert.deepEqual(plain(shareLink.openTemplate({key: 'removedType', builtin: '0123abcd'}, builtins)), {problem: {part: 'template'}});
});

test('texts holds the English notices for unreadable links and template notes, the names of link parts, the partial restore line and the copied link statuses', () => {
  assert.deepEqual(plain(shareLink.texts), {
    unreadable: {
      link: 'This link is damaged or incomplete and could not be opened.',
      version: 'This link was made by an unknown version of the page and could not be opened.',
      compression: 'This browser cannot decompress this link, so it could not be opened.',
    },
    notes: {
      templateUpdated: 'The template was updated after this link was made. The email may differ from what the sender saw.',
      typeRemoved: 'The issue type from this link no longer exists. Its template opened as “Other issue”.',
    },
    parts: {template: 'template', fields: 'field values', edits: 'manual edits', recipients: 'recipients', email: 'generated email', boundValues: 'bound values'},
    field: 'field “{key}”',
    partly: 'Some parts of this link could not be restored: ',
    copied: {
      share: 'Share link copied. It contains the data you entered, so share it only with people you trust.',
      agent: 'JSON link copied. It contains the data you entered, so share it only with people you trust.',
      text: 'Text link copied. It contains the data you entered, so share it only with people you trust.',
    },
  });
});

const storedEmail = {to: ['support@example.com'], subject: 'Late block', body: 'Hello.\n\nThank you,\n{{name}}'};

test('machineOutput returns the stored email with the saved name filled in and marks a ready email complete', () => {
  assert.deepEqual(plain(shareLink.machineOutput({email: storedEmail, name: 'Ann Lee'})), {
    to: ['support@example.com'], subject: 'Late block', body: 'Hello.\n\nThank you,\nAnn Lee', name: 'Ann Lee', complete: true, problems: [],
  });
});

test('machineOutput keeps the name placeholder and an empty name without a saved name, and the placeholder does not make it incomplete', () => {
  assert.deepEqual(plain(shareLink.machineOutput({email: storedEmail, name: ''})), {
    to: ['support@example.com'], subject: 'Late block', body: 'Hello.\n\nThank you,\n{{name}}', name: '', complete: true, problems: [],
  });
});

test('machineOutput lists each empty required field and marks the email incomplete', () => {
  const output = plain(shareLink.machineOutput({email: storedEmail, name: 'Ann', missing: ['date', 'route_id']}));
  assert.equal(output.complete, false);
  assert.deepEqual(output.problems, ['Required field “date” is empty.', 'Required field “route_id” is empty.']);
});

test('machineOutput lists template variables left in the email other than the name placeholder, once each, and marks it incomplete', () => {
  const email = {...storedEmail, subject: 'Late {{route_id}}', body: 'On {{weekday}} and {{ weekday }}, {{route_id}}.\n{{name}}'};
  const output = plain(shareLink.machineOutput({email, name: ''}));
  assert.equal(output.complete, false);
  assert.deepEqual(output.problems, ['The email still contains template variables: {{route_id}}, {{weekday}}, {{ weekday }}.']);
});

test('machineOutput reports an email without recipients and marks it incomplete', () => {
  const output = plain(shareLink.machineOutput({email: {...storedEmail, to: []}, name: 'Ann'}));
  assert.equal(output.complete, false);
  assert.deepEqual(output.to, []);
  assert.deepEqual(output.problems, ['No recipient is selected.']);
});

test('machineOutput warns when the stored email differs from the current template, which alone keeps it complete', () => {
  const output = plain(shareLink.machineOutput({email: storedEmail, name: 'Ann', mismatch: true}));
  assert.equal(output.complete, true);
  assert.deepEqual(output.problems, ['The stored email differs from what the current template generates.']);
});

test('machineOutput adds the text of each note after the parts not restored and before the missing fields, and keeps the email complete', () => {
  const output = plain(shareLink.machineOutput({email: storedEmail, name: 'Ann', problems: [{part: 'edits'}], notes: ['typeRemoved']}));
  assert.equal(output.complete, true);
  assert.deepEqual(output.problems, ['Some parts of this link could not be restored: manual edits', 'The issue type from this link no longer exists. Its template opened as “Other issue”.']);
  const missing = plain(shareLink.machineOutput({email: storedEmail, name: 'Ann', missing: ['date'], notes: ['typeRemoved']}));
  assert.deepEqual(missing.problems, ['The issue type from this link no longer exists. Its template opened as “Other issue”.', 'Required field “date” is empty.']);
});

test('machineOutput of a link that could not be read is an empty incomplete email with the reading error first', () => {
  assert.deepEqual(plain(shareLink.machineOutput({problems: [{part: 'version', version: '2'}], name: 'Ann'})), {
    to: [], subject: '', body: '', name: 'Ann', complete: false,
    problems: ['This link was made by an unknown version of the page and could not be opened.', 'No recipient is selected.'],
  });
});

test('machineOutput names the parts of a link that could not be restored in one problem, as the form notice does', () => {
  const output = plain(shareLink.machineOutput({email: storedEmail, name: 'Ann', problems: [{part: 'template'}, {part: 'field', key: 'date'}, {part: 'edits'}]}));
  assert.equal(output.complete, true);
  assert.deepEqual(output.problems, ['Some parts of this link could not be restored: template, field “date”, manual edits']);
});

test('describeParts lists the parts not restored in one line, in English without a translator', () => {
  assert.equal(shareLink.describeParts([{part: 'template'}, {part: 'field', key: 'date'}, {part: 'recipients'}]),
    'Some parts of this link could not be restored: template, field “date”, recipients');
});

test('describeParts passes the line start, each part name and the field name through the translator', () => {
  const ru = {'Some parts of this link could not be restored: ': 'Не восстановлено: ', 'template': 'шаблон', 'field “{key}”': 'поле «{key}»'};
  assert.equal(shareLink.describeParts([{part: 'template'}, {part: 'field', key: 'date'}], text => ru[text]), 'Не восстановлено: шаблон, поле «date»');
});

test('machineOutput of a readable link without its generated email names the email among the parts not restored', () => {
  assert.deepEqual(plain(shareLink.machineOutput({name: 'Ann', problems: [{part: 'edits'}]})), {
    to: [], subject: '', body: '', name: 'Ann', complete: false,
    problems: ['Some parts of this link could not be restored: manual edits, generated email', 'No recipient is selected.'],
  });
});

test('machineOutput names an invalid generated email once', () => {
  assert.deepEqual(plain(shareLink.machineOutput({name: 'Ann', problems: [{part: 'email'}]})).problems,
    ['Some parts of this link could not be restored: generated email', 'No recipient is selected.']);
});

test('machineOutput of an address without a share link is an empty incomplete email that says so', () => {
  assert.deepEqual(plain(shareLink.machineOutput({noLink: true})), {
    to: [], subject: '', body: '', name: '', complete: false,
    problems: ['The address holds no share link.', 'No recipient is selected.'],
  });
});

const machine = {to: ['a@example.com', 'b@example.com'], subject: 'Late block', body: 'Hello.\n\nThank you,\nAnn', name: 'Ann', complete: false, problems: ['Required field “date” is empty.', 'No recipient is selected.']};

test('formatMachine json writes the output as JSON indented by two spaces, in the key order of the output', () => {
  assert.equal(shareLink.formatMachine(machine, 'json'), `{
  "to": [
    "a@example.com",
    "b@example.com"
  ],
  "subject": "Late block",
  "body": "Hello.\\n\\nThank you,\\nAnn",
  "name": "Ann",
  "complete": false,
  "problems": [
    "Required field “date” is empty.",
    "No recipient is selected."
  ]
}`);
});

test('formatMachine text writes a Problems list, the To and Subject lines, an empty line and the body', () => {
  assert.equal(shareLink.formatMachine(machine, 'text'), [
    'Problems:',
    '- Required field “date” is empty.',
    '- No recipient is selected.',
    'To: a@example.com, b@example.com',
    'Subject: Late block',
    '',
    'Hello.\n\nThank you,\nAnn',
  ].join('\n'));
});

test('formatMachine text has no Problems line when there are no problems', () => {
  assert.equal(shareLink.formatMachine({...machine, complete: true, problems: []}, 'text'),
    'To: a@example.com, b@example.com\nSubject: Late block\n\nHello.\n\nThank you,\nAnn');
});

test('machineFormats names the formats formatMachine writes: json and text', () => {
  assert.deepEqual([...shareLink.machineFormats], ['json', 'text']);
});

test('formatMachine refuses a format it does not write', () => {
  assert.throws(() => shareLink.formatMachine(machine, 'xml'), {name: 'RangeError', message: 'Unknown machine view format: xml'});
});

test('wholeLinkProblem returns the first problem that kept the whole link from opening, and nothing for part problems', () => {
  assert.deepEqual(plain(shareLink.wholeLinkProblem([{part: 'email'}, {part: 'version', version: '2'}, {part: 'link'}])), {part: 'version', version: '2'});
  assert.deepEqual(plain(shareLink.wholeLinkProblem([{part: 'compression'}])), {part: 'compression'});
  assert.equal(shareLink.wholeLinkProblem([{part: 'email'}, {part: 'field', key: 'date'}]), undefined);
  assert.equal(shareLink.wholeLinkProblem([]), undefined);
});

const emailText = {overnight: 'overnight', endingAt: 'ending at', stationLabel: 'Station:', detailsLabel: 'Details:', signoff: 'Thanks,'};
const inputBuiltins = {
  late: {subject: 'Late {{date}}', body: 'Hi', label: 'Late'},
  signed: {subject: 'Hello', body: 'Hi {{name}}', label: 'Signed'},
  need: {subject: 'Need {{req:date}}', body: 'At {{req:station}} {{details "none"}} {{req:name}}', label: 'Need'},
};
// The input of machineInput with the built-in templates and the first type 'late', unless overridden.
const inputOptions = (options = {}) => ({builtins: inputBuiltins, firstKey: 'late', name: 'Ann', emailText, ...options});
const lateEmail = {to: ['support@example.com'], subject: 'Late January 2, 2026', body: 'Hi\n\nThanks,'};

test('machineInput of a link that could not be opened as a whole returns only the name and the problems', () => {
  const problems = [{part: 'version', version: '2'}];
  assert.deepEqual(plain(shareLink.machineInput({state: {}, problems}, inputOptions())), {name: 'Ann', problems});
});

test('machineInput opens a built-in marker as the current built-in text', () => {
  const decoded = {state: {template: lateMarker, fields: {date: '2026-01-02'}, email: lateEmail}, problems: []};
  assert.deepEqual(plain(shareLink.machineInput(decoded, inputOptions())), {name: 'Ann', email: lateEmail, problems: [], missing: [], mismatch: false});
});

test('machineInput opens template text carried by the link, ignoring the built-in template', () => {
  const template = {key: 'late', subject: 'Mine {{date}}', body: 'Own'};
  const email = {to: [], subject: 'Mine January 2, 2026', body: 'Own\n\nThanks,'};
  const decoded = {state: {template, fields: {date: '2026-01-02'}, email}, problems: []};
  assert.equal(shareLink.machineInput(decoded, inputOptions()).mismatch, false);
});

test('machineInput opens the text of a named template carried by the link, without a note', () => {
  const template = {key: 'custom', name: 'Gate code', subject: 'Mine {{date}}', body: 'Own'};
  const email = {to: [], subject: 'Mine January 2, 2026', body: 'Own\n\nThanks,'};
  const decoded = {state: {template, fields: {date: '2026-01-02'}, email}, problems: []};
  assert.deepEqual(plain(shareLink.machineInput(decoded, inputOptions())), {name: 'Ann', email, problems: [], missing: [], mismatch: false});
});

test('machineInput without a template in the link uses the built-in template of the first type', () => {
  const email = {to: [], subject: 'Saved January 2, 2026', body: 'Saved\n\nThanks,'};
  const decoded = {state: {fields: {date: '2026-01-02'}, email}, problems: []};
  assert.equal(shareLink.machineInput(decoded, inputOptions()).mismatch, true);
  const builtin = {state: {fields: {date: '2026-01-02'}, email: lateEmail}, problems: []};
  assert.equal(shareLink.machineInput(builtin, inputOptions()).mismatch, false);
});

test('machineInput puts the template problem of an unusable template first and opens the first type', () => {
  const template = {key: 'removedType', builtin: '0123abcd'};
  const decoded = {state: {template, fields: {date: '2026-01-02'}, email: lateEmail}, problems: [{part: 'email'}]};
  const result = shareLink.machineInput(decoded, inputOptions());
  assert.deepEqual(plain(result.problems), [{part: 'template'}, {part: 'email'}]);
  assert.equal(result.mismatch, false);
});

test('machineInput notes a removed type for template text of a type that no longer exists, and no note for a changed built-in template', () => {
  const removed = {state: {template: {key: 'removedType', subject: 'Old {{date}}', body: 'Old'}, fields: {date: '2026-01-02'}}, problems: []};
  assert.deepEqual(plain(shareLink.machineInput(removed, inputOptions()).notes), ['typeRemoved']);
  const changed = {state: {template: {key: 'late', builtin: '00000000'}, fields: {date: '2026-01-02'}}, problems: []};
  assert.equal('notes' in shareLink.machineInput(changed, inputOptions()), false);
});

test('machineInput takes the defaults of the template for the fields the link does not carry', () => {
  const email = {to: [], subject: 'Need January 2, 2026', body: 'At Main none'};
  const decoded = {state: {template: {key: 'need', builtin: shareLink.fingerprint(inputBuiltins.need.subject, inputBuiltins.need.body)}, fields: {date: '2026-01-02', station: 'Main'}, email}, problems: []};
  assert.equal(shareLink.machineInput(decoded, inputOptions()).mismatch, false);
  const changed = {...decoded, state: {...decoded.state, email: {...email, body: 'At Main other'}}};
  assert.equal(shareLink.machineInput(changed, inputOptions()).mismatch, true);
});

test('machineInput lists the required fields that are empty, never the name', () => {
  const template = {key: 'need', builtin: shareLink.fingerprint(inputBuiltins.need.subject, inputBuiltins.need.body)};
  const decoded = {state: {template, fields: {station: '  '}}, problems: []};
  assert.deepEqual(plain(shareLink.machineInput(decoded, inputOptions()).missing), ['date', 'station']);
  const filled = {state: {template, fields: {date: '2026-01-02', station: 'Main'}}, problems: []};
  assert.deepEqual(plain(shareLink.machineInput(filled, inputOptions()).missing), []);
});

test('machineInput reports a mismatch when the stored email differs from what the template generates', () => {
  const email = {...lateEmail, subject: 'Late January 3, 2026'};
  const decoded = {state: {template: lateMarker, fields: {date: '2026-01-02'}, email}, problems: []};
  assert.equal(shareLink.machineInput(decoded, inputOptions()).mismatch, true);
});

test('machineInput reports no mismatch for a link with hand edits or without an email', () => {
  const email = {...lateEmail, subject: 'Late January 3, 2026'};
  const edited = {state: {template: lateMarker, fields: {date: '2026-01-02'}, edits: {subject: 'Late January 3, 2026', body: 'Hi'}, email}, problems: []};
  assert.equal(shareLink.machineInput(edited, inputOptions()).mismatch, false);
  const bare = {state: {template: lateMarker, fields: {date: '2026-01-02'}}, problems: []};
  assert.equal(shareLink.machineInput(bare, inputOptions()).mismatch, false);
});

test('machineInput regenerates the email with the name placeholder when the stored email carries it, so no name counts as a difference', () => {
  const template = {key: 'signed', builtin: shareLink.fingerprint('Hello', 'Hi {{name}}')};
  const stored = body => ({state: {template, email: {to: [], subject: 'Hello', body}}, problems: []});
  assert.equal(shareLink.machineInput(stored('Hi {{name}}'), inputOptions()).mismatch, false);
  assert.equal(shareLink.machineInput(stored('Hi {{name}}'), inputOptions({name: ''})).mismatch, false);
  assert.equal(shareLink.machineInput(stored('Hi'), inputOptions()).mismatch, false);
  assert.equal(shareLink.machineInput(stored('Hi Ann'), inputOptions()).mismatch, true);
});
