import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';
import {readTemplate} from './helpers/templates.mjs';
import {plain} from './helpers/values.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js', 'src/email-model-format.js', 'src/email-model.js']);
const templating = context.FlexTemplating;
const {emailText} = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));

// The built-in template that offers the reasons of a late delivery as checkboxes. The expected texts below are
// those of its specification (issue #30).
const template = readTemplate('late-deliveries/lateReasons.md');

const date = '2026-10-01';
const start = '09:00';

test('lateReasons: the subject names the date and the start time, the same for every reason', () => {
  for (const values of [{}, {minor: 'true', minutes: '7'}, {traffic: 'true', night: 'true', details: 'Road works.'}]) {
    assert.equal(templating.email(template, {...values, date, start}, emailText).subject,
      'Review and remove late-delivery entries — October 1, 2026, 9:00 AM');
    assert.equal(templating.email(template, {...values, date}, emailText).subject,
      'Review and remove late-delivery entries — October 1, 2026');
  }
});

// The paragraphs of the email body, as the specification words them.
const opening = [
  'Hello Amazon Flex Support,',
  'I am requesting a review of late-delivery entries affecting my standing for my block on October 1, 2026, starting at 9:00 AM.',
];
const openingWithoutStart = [
  opening[0],
  'I am requesting a review of late-delivery entries affecting my standing for my block on October 1, 2026.',
];
// The paragraph of a minor delay of at most the given number of minutes.
const minorText = minutes => `The deliveries recorded as late had only a minor delay of no more than ${minutes} min. I request that you consider the very short duration of the delay.`;
const trafficText = 'There was heavy traffic congestion on the road during my block. The delay it caused was beyond my control.';
const nightText = [
  'The block took place during nighttime hours, when visibility and road conditions required additional caution. I drove as fast as was reasonably and safely possible while complying with traffic laws and maintaining appropriate safety precautions.',
  "Amazon's inaccurate delivery time estimates are not my responsibility. I cannot be expected to violate traffic regulations or compromise my safety to meet delivery deadlines that do not reasonably account for actual driving conditions, especially during nighttime hours.",
];
// The paragraph that carries the driver's own details under their heading.
const detailsText = details => `Additional circumstances:\n${details}`;
const closing = [
  'Please review the applicable delivery deadlines and recorded delivery timestamps, and take these circumstances into account. I request that you remove the late-delivery entries from my delivery history and correct my standing.',
  'Please confirm the outcome of your review.',
];
const unknownStart = 'Please do not ask me for the block start time, as I do not know it. The app shows only the date of the issue, not the time of the block in which it occurred. I cannot determine which specific block the issue occurred in. If I knew the block time, I would have included it.';
const signoff = 'Thank you,';

test('lateReasons: the email with a minor delay and a nighttime block gives both paragraphs and one request', () => {
  const email = templating.email(template, {date, start, minor: 'true', minutes: '7', night: 'true'}, emailText);
  assert.equal(email.body, `Hello Amazon Flex Support,

I am requesting a review of late-delivery entries affecting my standing for my block on October 1, 2026, starting at 9:00 AM.

The deliveries recorded as late had only a minor delay of no more than 7 min. I request that you consider the very short duration of the delay.

The block took place during nighttime hours, when visibility and road conditions required additional caution. I drove as fast as was reasonably and safely possible while complying with traffic laws and maintaining appropriate safety precautions.

Amazon's inaccurate delivery time estimates are not my responsibility. I cannot be expected to violate traffic regulations or compromise my safety to meet delivery deadlines that do not reasonably account for actual driving conditions, especially during nighttime hours.

Please review the applicable delivery deadlines and recorded delivery timestamps, and take these circumstances into account. I request that you remove the late-delivery entries from my delivery history and correct my standing.

Please confirm the outcome of your review.

Thank you,`);
});

// Every combination of the three reasons, the details and the start time.
const combinations = [...Array(32).keys()].map(bits => {
  const [minor, traffic, night, details, started] = [1, 2, 4, 8, 16].map(bit => Boolean(bits & bit));
  return {minor, traffic, night, details, started};
});

test('lateReasons: each of the 32 combinations holds its own paragraphs, once each and in template order', () => {
  for (const combination of combinations) {
    const {minor, traffic, night, details, started} = combination;
    const values = {date, start: started ? start : '', minor: minor ? 'true' : '', minutes: '7',
      traffic: traffic ? 'true' : '', night: night ? 'true' : '', details: details ? 'The gate was closed.' : ''};
    const {subject, body} = templating.email(template, values, emailText);
    const label = JSON.stringify(combination);
    assert.doesNotMatch(body, /\{\{/, label);
    assert.doesNotMatch(body, /\n\n\n/, label);
    assert.doesNotMatch(body, / {2}/, label);
    assert.equal(body, body.trim(), label);
    assert.equal(body, [
      ...(started ? opening : openingWithoutStart),
      ...(minor ? [minorText(7)] : []),
      ...(traffic ? [trafficText] : []),
      ...(night ? nightText : []),
      ...(details ? [detailsText('The gate was closed.')] : []),
      ...closing,
      ...(started ? [] : [unknownStart]),
      signoff,
    ].join('\n\n'), label);
    const model = context.FlexEmailModel.emailModel(template, values, emailText);
    assert.deepEqual(plain(model.text()), {subject, body}, label);
  }
});

test('lateReasons: the minutes show, are required and default to 5 only with a minor delay, and no reason starts ticked', () => {
  const unticked = templating.shownFields(template, {});
  assert.deepEqual(plain(unticked.visible), ['date', 'start', 'details', 'minor', 'traffic', 'night']);
  assert.deepEqual(plain(unticked.required), ['date']);
  const ticked = templating.shownFields(template, {minor: 'true'});
  assert.deepEqual(plain(ticked.visible), ['date', 'start', 'details', 'minor', 'minutes', 'traffic', 'night']);
  assert.deepEqual(plain(ticked.required), ['date', 'minutes']);
  assert.deepEqual({...ticked.defaults}, {minutes: '5'});
});

test('lateReasons: the reasons and the details form the group of which one must be filled in', () => {
  assert.deepEqual(plain(templating.shownFields(template, {}).any), ['minor', 'traffic', 'night', 'details']);
});

test('lateReasons: the group is unfilled without a tick or details, and one tick or the details fill it', () => {
  // Whether the any: group of the fields that the template shows with these values still needs one filled in.
  const unfilled = values => templating.unfilledGroup(templating.shownFields(template, values), values);
  assert.equal(unfilled({date, start, minutes: '7'}), true);
  assert.equal(unfilled({details: ' \n ', minor: '', traffic: '', night: ''}), true);
  for (const key of ['minor', 'traffic', 'night']) assert.equal(unfilled({[key]: 'true'}), false, key);
  assert.equal(unfilled({details: 'The gate was closed.'}), false);
});

test('lateReasons: each checkbox has its label', () => {
  assert.deepEqual({...templating.fields(template.subject, template.body).checkboxes},
    {minor: 'Minor delay', traffic: 'Traffic congestion', night: 'Nighttime block'});
});

test('lateReasons: it replaces the three templates of one reason each', () => {
  for (const key of ['minorLate', 'trafficLate', 'nightLate']) {
    assert.equal(fs.existsSync(path.join(root, 'templates/late-deliveries', `${key}.md`)), false, key);
  }
});

test('onTime and forgotCompletion offer no checkboxes', () => {
  for (const key of ['onTime', 'forgotCompletion']) {
    const {subject, body} = readTemplate(`late-deliveries/${key}.md`);
    assert.deepEqual(Object.keys(templating.fields(subject, body).checkboxes), [], key);
  }
});
