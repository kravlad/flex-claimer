import assert from 'node:assert/strict';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';
import {readTemplates} from './helpers/templates.mjs';

const context = loadScripts(['vendor/handlebars.min.js', 'src/templating.js']);
const explanation = 'Please do not ask me for the block start time, as I do not know it.';
const data = {
  date: 'October 1, 2026', start: '', end: '', block: 'October 1, 2026',
  station: 'TEST1', name: 'Test Driver', details: 'Delivery details',
};

for (const {file, subject, body} of readTemplates()) {
  const usesStartTime = /\{\{\s*start\s*\}\}/.test(subject);
  test(`${file}: missing-time explanation is controlled by the template`, () => {
    assert.equal(context.FlexTemplating.check(body), null);
    const withoutStart = context.FlexTemplating.render(body, data);
    assert.equal(withoutStart.split(explanation).length - 1, usesStartTime ? 1 : 0);
    const withStart = context.FlexTemplating.render(body, {...data, start: '9:00 AM'});
    assert.ok(!withStart.includes(explanation));
    assert.ok(!withoutStart.includes('{{'));
    assert.ok(!withStart.includes('{{'));
  });
}
