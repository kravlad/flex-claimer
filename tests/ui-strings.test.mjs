import assert from 'node:assert/strict';
import test from 'node:test';
import {htmlStrings, callStrings, tableStrings, missingTranslations} from '../scripts/ui-strings.mjs';

test('htmlStrings collects the text of data-i18n elements and the translated placeholder and aria-label attributes', () => {
  const html = `<p data-i18n>Hello</p><span class="x" data-i18n>Two words</span><p>Plain</p>
    <input id="a" data-i18n-placeholder placeholder="Type here">
    <button aria-label="Copy line" data-i18n-aria data-i18n>Copy</button>
    <p data-i18n-aria aria-label="Only label"><b>Bold</b></p><p placeholder="Untranslated">x</p>`;
  assert.deepEqual(htmlStrings(html).sort(), ['Copy', 'Copy line', 'Hello', 'Only label', 'Two words', 'Type here']);
});

test('htmlStrings decodes character references in the texts and attributes, as the page shows them', () => {
  const html = `<p data-i18n>Save &amp; close</p><input data-i18n-placeholder placeholder="Name &quot;A&quot;">`;
  assert.deepEqual(htmlStrings(html), ['Save & close', 'Name "A"']);
});

test('htmlStrings reads single-quoted and unquoted attributes and skips markup inside comments', () => {
  const html = `<input data-i18n-placeholder placeholder='Single quoted'><b data-i18n-aria aria-label=Bare>x</b>
    <!-- <p data-i18n>Commented out</p> --><p data-i18n>Real</p>`;
  assert.deepEqual(htmlStrings(html), ['Single quoted', 'Bare', 'Real']);
});

test('callStrings collects the literal texts given to t and the source texts given to setUiText, ternary branches included', () => {
  const code = `t('One');setUiText('status','Two');setUiText('x',cond?'Three':"Four",' suffix');
    window.prompt(t("Five"),url);t('It\\'s');split('no');at('no');
    t($('id').value);setUiText('y',defaults[$('type').value].label);setUiText('z',f('no'));`;
  assert.deepEqual(callStrings(code).sort(), ['Five', 'Four', "It's", 'One', 'Three', 'Two']);
});

test('callStrings skips calls inside comments and strings, template literals and member calls', () => {
  const code = `// t('Line comment')
    /* setUiText('x', 'Block comment') */
    const a = "t('In a string')", b = \`t('In a template')\`, c = x.t('Member'), d = t(\`Template\`);
    t('Real');`;
  assert.deepEqual(callStrings(code), ['Real']);
});

test('tableStrings collects every text of a nested table of texts', () => {
  assert.deepEqual(tableStrings({a: 'x', b: {c: 'y', d: ['z']}, n: 1}), ['x', 'y', 'z']);
});

test('missingTranslations lists each text without a translation once, in order', () => {
  assert.deepEqual(missingTranslations(['A', 'B', 'A', 'C'], {B: 'Б'}), ['A', 'C']);
});

test('missingTranslations does not ask a translation for an empty text, which clears a message', () => {
  assert.deepEqual(missingTranslations(['', 'A'], {}), ['A']);
});
