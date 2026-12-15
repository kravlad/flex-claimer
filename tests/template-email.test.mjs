import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js']);
const templating = context.FlexTemplating;
const emailText = {overnight: 'overnight', endingAt: 'ending at', startingAt: 'starting at', stationLabel: 'Station:', detailsLabel: 'Details:', signoff: 'Thanks,'};
const email = (subject, body, values) => ({...templating.email({subject, body}, values, emailText)});

test('email writes the date and times in US English and joins them into block', () => {
  assert.deepEqual(email('Late {{block}}', 'Hi {{name}}', {date: '2026-10-01', start: '09:00', end: '17:30', name: ' Ann '}),
    {subject: 'Late October 1, 2026, 9:00 AM–5:30 PM', body: 'Hi Ann'});
});

test('email marks a block that ends before it starts as overnight', () => {
  assert.equal(email('{{block}}', '{{name}}', {date: '2026-10-01', start: '22:00', end: '06:00'}).subject,
    'October 1, 2026, 10:00 PM–6:00 AM (overnight)');
});

test('email writes a block with only an end time as ending at that time', () => {
  assert.equal(email('{{block}}', '{{name}}', {end: '00:05'}).subject, '(ending at 12:05 AM)');
  assert.equal(email('{{block}}', '{{name}}', {date: '2026-10-01', end: '12:00'}).subject, 'October 1, 2026 (ending at 12:00 PM)');
});

test('email writes blockStart as the date followed by the start time', () => {
  assert.equal(email('{{blockStart}}', '{{name}}', {date: '2026-10-01', start: '09:00', end: '17:30'}).subject,
    'October 1, 2026, starting at 9:00 AM');
});

test('email writes blockStart as only the date without a start time and ignores the end time', () => {
  assert.equal(email('{{blockStart}}', '{{name}}', {date: '2026-10-01'}).subject, 'October 1, 2026');
  assert.equal(email('{{blockStart}}', '{{name}}', {date: '2026-10-01', end: '17:30'}).subject, 'October 1, 2026');
});

test('email writes blockStart as empty without a date and without a start time', () => {
  assert.equal(email('[{{blockStart}}]', '{{name}}', {}).subject, '[]');
  assert.equal(email('[{{blockStart}}]', '{{name}}', {end: '17:30'}).subject, '[]');
});

test('email writes blockStart without a date as only the start time, like block', () => {
  assert.equal(email('{{blockStart}}', '{{name}}', {start: '09:00'}).subject, 'starting at 9:00 AM');
});

test('email drops the comma before an empty start time', () => {
  assert.equal(email('{{date}}, {{start}}', '{{name}}', {date: '2026-10-01'}).subject, 'October 1, 2026');
});

test('email writes each line break of a value in the subject as a space, as a one-line subject holds it', () => {
  assert.deepEqual(email('Late: {{details}}', '{{details}}', {details: 'Line one\nLine two\r\nLine three'}),
    {subject: 'Late: Line one Line two Line three', body: 'Line one\nLine two\r\nLine three\n\nThanks,'});
});

test('email ignores values of fields the template does not use and trims the text fields it uses', () => {
  assert.deepEqual(email('Block {{station}}', 'Hi.\n\n{{name}}', {station: ' DAX5 ', details: 'Hidden', date: '2026-10-01', name: 'Ann'}),
    {subject: 'Block DAX5', body: 'Hi.\n\nAnn\n\nStation: DAX5'});
});

test('email fills custom fields, trimmed, and leaves fields without a value empty', () => {
  assert.deepEqual(email('Route {{route_id}}', '{{name}} {{note}}', {route_id: ' R1 '}), {subject: 'Route R1', body: ''});
});

test('email appends station, details and the sign-off with the name when the body does not place them', () => {
  assert.equal(email('{{station}} {{details}} {{name}}', 'Hello.', {station: 'DAX5', details: 'Late van', name: 'Ann'}).body,
    'Hello.\n\nStation: DAX5\n\nDetails:\nLate van\n\nThanks,\nAnn');
  assert.equal(email('Subject', 'Hello.', {}).body, 'Hello.\n\nThanks,');
});

test('splitStartComma separates the trailing comma and the whitespace after it from the text', () => {
  const split = text => ({...templating.forModel.splitStartComma(text)});
  assert.deepEqual(split('Block on Oct 1, '), {text: 'Block on Oct 1', comma: ', '});
  assert.deepEqual(split('Block on Oct 1,\n'), {text: 'Block on Oct 1', comma: ',\n'});
  assert.deepEqual(split('Block on Oct 1'), {text: 'Block on Oct 1', comma: ''});
  assert.deepEqual(split('Block, on Oct 1'), {text: 'Block, on Oct 1', comma: ''});
});
