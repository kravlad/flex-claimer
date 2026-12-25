import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';
import {emailText, plain} from './helpers/values.mjs';

// The machine view of a template with checkboxes, through the share link module loaded as the page loads it.
const {CompressionStream, DecompressionStream, TextEncoder, TextDecoder, btoa, atob} = globalThis;
const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/email-model-format.js', 'src/email-model.js', 'src/own-templates.js', 'src/share-link.js'],
  {CompressionStream, DecompressionStream, TextEncoder, TextDecoder, btoa, atob});
const shareLink = context.FlexShareLink;

// A named template travels with its text, so no built-in template is needed.
const late = {
  key: 'custom', name: 'Late', subject: 'Late',
  body: '{{#if any:check:minor "Minor delay"}}The delay was {{req:minutes "5"}} min. {{/if}}' +
    '{{#if any:check:traffic "Traffic congestion"}}Traffic. {{/if}}' +
    '{{#if any:check:night "Nighttime block"}}Night. {{/if}}' +
    '{{#if any:details}}{{details}}{{/if}}',
};
// The machine view of a link that carries the template and the field values but no stored email, as plain data.
const view = (fields, template = late) => plain(shareLink.machineInput({state: {template, fields}, problems: []}, {builtins: {}, name: 'Ann', emailText}));

test('a link without a reason names the fields of the group, in order', () => {
  assert.deepEqual(view({}).anyGroup, ['minor', 'traffic', 'night', 'details']);
});

test('minutes hidden by their unticked checkbox are not missing, shown ones are when emptied', () => {
  assert.deepEqual(view({}).missing, []);
  assert.deepEqual(view({minutes: ''}).missing, []);
  assert.deepEqual(view({minor: 'true'}).missing, []);
  assert.deepEqual(view({minor: 'true', minutes: ''}).missing, ['minutes']);
});

test('a group that contains the name has no anyGroup key in a link without a stored email, which cannot tell the name', () => {
  const signed = {...late, body: '{{any:name}} {{#if any:details}}{{details}}{{/if}}'};
  assert.equal(Object.hasOwn(view({}, signed), 'anyGroup'), false);
});

test('a group that contains the name is reported when the stored, unedited email has no name placeholder', () => {
  const signed = {...late, subject: 'S', body: '{{#if any:name}}n{{/if}}{{any:details}}'};
  const sent = {to: ['support@example.com'], ...plain(context.FlexTemplating.email(signed, {}, emailText))};
  const input = (email, edits) => shareLink.machineInput({state: {template: signed, email, edits}, problems: []}, {builtins: {}, name: 'Ann', emailText});
  assert.deepEqual(plain(input(sent).anyGroup), ['name', 'details']);
  const output = shareLink.machineOutput(input(sent));
  assert.equal(output.complete, false);
  assert.deepEqual(plain(output.problems), ['At least one of these fields must be ticked or filled in: “name”, “details”.']);
  assert.equal(Object.hasOwn(input(sent, {subject: sent.subject, body: sent.body}), 'anyGroup'), false);
  assert.equal(Object.hasOwn(input({...sent, body: 'n\n\nThanks,\n{{name}}'}), 'anyGroup'), false);
});

test('a group that contains the name is not reported when the template would not show a name in the email', () => {
  const hidden = {...late, subject: 'S', body: '{{#if any:name}}n{{/if}}{{#if check:x}}{{name}}{{/if}}{{any:details}}'};
  const sent = {to: ['support@example.com'], ...plain(context.FlexTemplating.email(hidden, {name: '{{name}}'}, emailText))};
  assert.equal(sent.body, 'n');
  const input = shareLink.machineInput({state: {template: hidden, email: sent}, problems: []}, {builtins: {}, name: 'Ann', emailText});
  assert.equal(Object.hasOwn(input, 'anyGroup'), false);
});

const email = {to: ['support@example.com'], subject: 'Late', body: 'Hi'};
const problem = 'At least one of these fields must be ticked or filled in: “minor”, “traffic”, “night”, “details”.';

test('machineOutput names an unfilled group as a problem, in JSON and in text, and marks the email incomplete', () => {
  const output = shareLink.machineOutput({email, name: 'Ann', anyGroup: ['minor', 'traffic', 'night', 'details']});
  assert.equal(output.complete, false);
  assert.deepEqual(plain(output.problems), [problem]);
  assert.deepEqual(JSON.parse(shareLink.formatMachine(output, 'json')).problems, [problem]);
  assert.equal(shareLink.formatMachine(output, 'text'), `Problems:\n- ${problem}\nTo: support@example.com\nSubject: Late\n\nHi`);
});

test('machineOutput lists the unfilled group after the missing fields', () => {
  const output = shareLink.machineOutput({email, name: 'Ann', missing: ['date'], anyGroup: ['minor', 'traffic', 'night', 'details']});
  assert.deepEqual(plain(output.problems), ['Required field “date” is empty.', problem]);
});

// Whether that view counts the template's any: group as filled, shown by it having no anyGroup key.
const filled = (fields, template) => !Object.hasOwn(view(fields, template), 'anyGroup');

test('one ticked checkbox is enough for the group', () => {
  for (const key of ['minor', 'traffic', 'night']) assert.equal(filled({[key]: 'true'}), true, key);
});

test('details alone fill the group, details that are only whitespace do not', () => {
  assert.equal(filled({details: 'Road closed'}), true);
  assert.equal(filled({details: ' \n\t'}), false);
});

test('a template without any: fields has no anyGroup key', () => {
  assert.equal(filled({}, {...late, body: '{{#if check:traffic}}Traffic.{{/if}} {{details}}'}), true);
});

test('a default fills the group until the link carries the field emptied', () => {
  const template = {...late, body: '{{any:day "Monday"}}'};
  assert.equal(filled({}, template), true);
  assert.deepEqual(view({day: ''}, template).anyGroup, ['day']);
});

test('ticks survive a share link, encoded and decoded', async () => {
  const fields = {minor: 'true', minutes: '7', traffic: 'true'};
  const decoded = await shareLink.decode(await shareLink.encode({template: late, fields}));
  assert.deepEqual(plain(decoded), {state: {template: late, fields}, problems: []});
  const input = shareLink.machineInput(decoded, {builtins: {}, name: 'Ann', emailText});
  assert.equal(Object.hasOwn(input, 'anyGroup'), false);
  assert.deepEqual(plain(input.missing), []);
});

test('an email generated with ticks is no mismatch, and is one without them', () => {
  const sent = {to: ['support@example.com'], subject: 'Late', body: 'The delay was 5 min. Traffic.\n\nThanks,'};
  const mismatch = fields => shareLink.machineInput({state: {template: late, fields, email: sent}, problems: []}, {builtins: {}, name: 'Ann', emailText}).mismatch;
  assert.equal(mismatch({minor: 'true', traffic: 'true'}), false);
  assert.equal(mismatch({}), true);
});
