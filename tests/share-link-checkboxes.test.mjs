import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

// The machine view of a template with checkboxes, through the share link module loaded as the page loads it.
const {CompressionStream, DecompressionStream, TextEncoder, TextDecoder, btoa, atob} = globalThis;
const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/email-model-format.js', 'src/email-model.js', 'src/own-templates.js', 'src/share-link.js'],
  {CompressionStream, DecompressionStream, TextEncoder, TextDecoder, btoa, atob});
const shareLink = context.FlexShareLink;
// Values from the module's realm are compared as plain JSON data.
const plain = value => JSON.parse(JSON.stringify(value));

const emailText = {overnight: 'overnight', endingAt: 'ending at', startingAt: 'starting at', stationLabel: 'Station:', detailsLabel: 'Details:', signoff: 'Thanks,'};
// A named template travels with its text, so no built-in template is needed.
const late = {
  key: 'custom', name: 'Late', subject: 'Late',
  body: '{{#if any:check:minor "Minor delay"}}The delay was {{req:minutes "5"}} min. {{/if}}' +
    '{{#if any:check:traffic "Traffic congestion"}}Traffic. {{/if}}' +
    '{{#if any:check:night "Nighttime block"}}Night. {{/if}}' +
    '{{#if any:details}}{{details}}{{/if}}',
};
const view = (fields, template = late) => plain(shareLink.machineInput({state: {template, fields}, problems: []}, {builtins: {}, name: 'Ann', emailText}));

test('a link without a reason names the fields of the group, in order', () => {
  assert.deepEqual(view({}).group, ['minor', 'traffic', 'night', 'details']);
});

test('minutes hidden by their unticked checkbox are not missing, shown ones are when emptied', () => {
  assert.deepEqual(view({}).missing, []);
  assert.deepEqual(view({minutes: ''}).missing, []);
  assert.deepEqual(view({minor: 'true'}).missing, []);
  assert.deepEqual(view({minor: 'true', minutes: ''}).missing, ['minutes']);
});

test('a group that contains the name has no group key, as the name is never missing', () => {
  const signed = {...late, body: '{{any:name}} {{#if any:details}}{{details}}{{/if}}'};
  assert.equal(Object.hasOwn(view({}, signed), 'group'), false);
});

const email = {to: ['support@example.com'], subject: 'Late', body: 'Hi'};
const problem = 'At least one of these fields must be ticked or filled in: “minor”, “traffic”, “night”, “details”.';

test('machineOutput names an unfilled group as a problem, in JSON and in text, and marks the email incomplete', () => {
  const output = shareLink.machineOutput({email, name: 'Ann', group: ['minor', 'traffic', 'night', 'details']});
  assert.equal(output.complete, false);
  assert.deepEqual(plain(output.problems), [problem]);
  assert.deepEqual(JSON.parse(shareLink.formatMachine(output, 'json')).problems, [problem]);
  assert.equal(shareLink.formatMachine(output, 'text'), `Problems:\n- ${problem}\nTo: support@example.com\nSubject: Late\n\nHi`);
});

test('machineOutput lists the unfilled group after the missing fields', () => {
  const output = shareLink.machineOutput({email, name: 'Ann', missing: ['date'], group: ['minor', 'traffic', 'night', 'details']});
  assert.deepEqual(plain(output.problems), ['Required field “date” is empty.', problem]);
});

const filled = (fields, template) => !Object.hasOwn(view(fields, template), 'group');

test('one ticked checkbox is enough for the group', () => {
  for (const key of ['minor', 'traffic', 'night']) assert.equal(filled({[key]: 'true'}), true, key);
});

test('details alone fill the group, details that are only whitespace do not', () => {
  assert.equal(filled({details: 'Road closed'}), true);
  assert.equal(filled({details: ' \n\t'}), false);
});

test('a template without any: fields has no group key', () => {
  assert.equal(filled({}, {...late, body: '{{#if check:traffic}}Traffic.{{/if}} {{details}}'}), true);
});

test('a default fills the group until the link carries the field emptied', () => {
  const template = {...late, body: '{{any:day "Monday"}}'};
  assert.equal(filled({}, template), true);
  assert.deepEqual(view({day: ''}, template).group, ['day']);
});

test('ticks survive a share link, encoded and decoded', async () => {
  const fields = {minor: 'true', minutes: '7', traffic: 'true'};
  const decoded = await shareLink.decode(await shareLink.encode({template: late, fields}));
  assert.deepEqual(plain(decoded), {state: {template: late, fields}, problems: []});
  const input = shareLink.machineInput(decoded, {builtins: {}, name: 'Ann', emailText});
  assert.equal(Object.hasOwn(input, 'group'), false);
  assert.deepEqual(plain(input.missing), []);
});

test('an email generated with ticks is no mismatch, and is one without them', () => {
  const sent = {to: ['support@example.com'], subject: 'Late', body: 'The delay was 5 min. Traffic.\n\nThanks,'};
  const mismatch = fields => shareLink.machineInput({state: {template: late, fields, email: sent}, problems: []}, {builtins: {}, name: 'Ann', emailText}).mismatch;
  assert.equal(mismatch({minor: 'true', traffic: 'true'}), false);
  assert.equal(mismatch({}), true);
});
