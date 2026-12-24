import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {loadScripts} from './helpers/load-scripts.mjs';

// Loads the module (after share-link.js, which it uses) into its own realm with only the given web APIs.
function load(apis = {}) {
  return loadScripts(['src/share-link.js', 'src/translation.js'], {URLSearchParams, ...apis}).FlexTranslation;
}

test('the Google Translate link carries the languages and the text, line breaks and Cyrillic included', () => {
  const link = load().googleLink({text: 'Block cancelled\n\nПривет', from: 'en', to: 'ru', name: ''});
  assert.equal(link, 'https://translate.google.com/?sl=en&tl=ru&text=Block+cancelled%0A%0A%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82&op=translate');
});

test('the characters & % + # and quotes of the text stay part of the text in the address', () => {
  const link = load().googleLink({text: 'A & B 100% + #1 "x" \'y\'', from: 'en', to: 'es', name: ''});
  assert.equal(link, 'https://translate.google.com/?sl=en&tl=es&text=A+%26+B+100%25+%2B+%231+%22x%22+%27y%27&op=translate');
});

test('the two Chinese codes are written as Google knows them, as source and as target', () => {
  const {googleLink} = load();
  // The source and target codes that the link of the pair carries.
  const codes = (from, to) => {
    const query = new URL(googleLink({text: 'a', from, to, name: ''})).searchParams;
    return [query.get('sl'), query.get('tl')];
  };
  assert.deepEqual(codes('zh', 'en'), ['zh-CN', 'en']);
  assert.deepEqual(codes('en', 'zh'), ['en', 'zh-CN']);
  assert.deepEqual(codes('zh-Hant', 'en'), ['zh-TW', 'en']);
  assert.deepEqual(codes('en', 'zh-Hant'), ['en', 'zh-TW']);
  assert.deepEqual(codes('he', 'no'), ['he', 'no']);
});

// The text that the Google Translate link of the given text hands over.
function handedText(text, name) {
  return new URL(load().googleLink({text, from: 'en', to: 'ru', name})).searchParams.get('text');
}

test('the text handed to Google has no driver\'s name, as a whole word only', () => {
  assert.equal(handedText('Ann was late.\nThank you,\nAnn', 'Ann'), ' was late.\nThank you,\n');
  assert.equal(handedText('Annual report by Ann', ' Ann '), 'Annual report by ');
  assert.equal(handedText('Ann was late', ''), 'Ann was late');
  assert.equal(handedText('Ann was late', '   '), 'Ann was late');
  assert.equal(handedText('J. (Jo) Doe, Jx (Jo) Doe', 'J. (Jo) Doe'), ', Jx (Jo) Doe');
});

test('the translation language is the stored one when the config lists it, else the default', () => {
  const {language} = load();
  const config = {defaultLanguage: 'ru', languages: ['ru', 'es']};
  assert.equal(language('es', config), 'es');
  for (const stored of ['de', 'en', '', null, undefined, 5, {}, ['es']]) assert.equal(language(stored, config), 'ru');
});

test('a language is offered only when the config lists exactly its code', () => {
  const {isOffered} = load();
  const config = {defaultLanguage: 'ru', languages: ['ru', 'es']};
  assert.equal(isOffered('es', config), true);
  for (const code of ['de', 'en', '', null, undefined, 5, {}, ['es']]) assert.equal(isOffered(code, config), false);
});

test('the text of an email is its subject, an empty line and its body', () => {
  assert.equal(load().emailText('Block cancelled', 'Hello,\nBye'), 'Block cancelled\n\nHello,\nBye');
});

// Values from the module's realm are compared as plain JSON data.
const plain = value => JSON.parse(JSON.stringify(value));
// The errors the build reports for a translation config section.
const configErrors = section => plain(load().checkConfig(section));
const emptyList = 'config.json: translation.languages must be a non-empty array';
const unlisted = 'config.json: translation.defaultLanguage must be one of translation.languages';

test('a translation config section needs a non-empty list of languages, also when the section is missing', () => {
  assert.deepEqual(configErrors({defaultLanguage: 'ru', languages: ['ru', 'zh-Hant', 'es']}), []);
  for (const section of [undefined, null, {}, {languages: []}, {languages: 'ru', defaultLanguage: 'ru'}]) {
    assert.deepEqual(configErrors(section), [emptyList, unlisted]);
  }
});

test('a default language that the list does not hold is an error', () => {
  assert.deepEqual(configErrors({defaultLanguage: 'de', languages: ['ru']}), [unlisted]);
  assert.deepEqual(configErrors({languages: ['ru']}), [unlisted]);
});

test('a repeated code, a code that is not a language tag and English are errors, each named by its place', () => {
  const errors = configErrors({defaultLanguage: 'ru', languages: ['ru', 'ru', '', 5, 'russian language', 'en_GB', 'en']});
  assert.deepEqual(errors, [
    'config.json: translation.languages[1] repeats "ru"',
    'config.json: translation.languages[2] must be a language code (a BCP 47 tag)',
    'config.json: translation.languages[3] must be a language code (a BCP 47 tag)',
    'config.json: translation.languages[4] must be a language code (a BCP 47 tag)',
    'config.json: translation.languages[5] must be a language code (a BCP 47 tag)',
    'config.json: translation.languages[6] must not be "en": the email is already in English',
  ]);
});

test('the shipped translation config is valid and lists 38 languages without English', () => {
  const {translation} = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
  assert.deepEqual(configErrors(translation), []);
  assert.equal(translation.languages.length, 38);
  assert.equal(translation.languages.includes('en'), false);
  assert.equal(translation.defaultLanguage, 'ru');
});

test('on-page translation is supported only where the browser has the Translator API', () => {
  assert.equal(load({Translator: {}}).supported(), true);
  assert.equal(load().supported(), false);
});

// A fake of the browser's Translator API that records each call. availability answers with the given state (an
// Error is rejected); create answers with the result of the given function.
function fakeTranslator({state = 'available', create = async () => ({})} = {}) {
  const calls = {availability: [], create: []};
  return {
    calls,
    // The options come from the module's realm, so they are recorded as plain data.
    async availability(options) {
      calls.availability.push(plain(options));
      if (state instanceof Error) throw state;
      return state;
    },
    // Not async, so a create function that throws still throws here; the options are kept as given, for the signal.
    create(options) {
      calls.create.push(options);
      return create(options);
    },
  };
}

test('the availability of a language pair is what the browser says', async () => {
  for (const state of ['available', 'downloadable', 'downloading', 'unavailable']) {
    const Translator = fakeTranslator({state});
    assert.equal(await load({Translator}).availability({from: 'en', to: 'ru'}), state);
    assert.deepEqual(Translator.calls.availability, [{sourceLanguage: 'en', targetLanguage: 'ru'}]);
  }
});

test('a language pair the browser cannot tell about, by a rejection or a throw, is unavailable', async () => {
  const rejecting = fakeTranslator({state: new Error('no')});
  // Its availability throws at once instead of returning a rejected promise.
  const throwing = {availability() { throw new Error('no'); }};
  for (const Translator of [rejecting, throwing]) {
    assert.equal(await load({Translator}).availability({from: 'en', to: 'ru'}), 'unavailable');
  }
});

test('a translator is asked for within the call itself, so the driver\'s tap still counts for a download', async () => {
  const made = {};
  const Translator = fakeTranslator({create: async () => made});
  const signal = new AbortController().signal;
  const promise = load({Translator}).createTranslator({from: 'ru', to: 'en', signal, onProgress() {}});
  assert.equal(Translator.calls.create.length, 1);
  const [options] = Translator.calls.create;
  assert.deepEqual([options.sourceLanguage, options.targetLanguage, options.signal], ['ru', 'en', signal]);
  assert.equal(await promise, made);
});

test('the download of a language model is reported in whole percent', async () => {
  // Reports the whole download while the translator is being made.
  const create = async ({monitor}) => {
    const events = new EventTarget();
    monitor(events);
    for (const loaded of [0, 0.256, 0.999, 1]) events.dispatchEvent(Object.assign(new Event('downloadprogress'), {loaded}));
    return {};
  };
  const percents = [];
  await load({Translator: fakeTranslator({create})}).createTranslator({from: 'en', to: 'ru', onProgress: percent => percents.push(percent)});
  assert.deepEqual(percents, [0, 25, 99, 100]);
});

test('after an abort no further download progress is reported', async () => {
  const controller = new AbortController();
  // The browser's download goes on after the abort and keeps reporting it.
  const create = async ({monitor}) => {
    const events = new EventTarget();
    monitor(events);
    // Reports the downloaded fraction.
    const report = loaded => events.dispatchEvent(Object.assign(new Event('downloadprogress'), {loaded}));
    report(0.25);
    controller.abort();
    report(0.5);
    return {};
  };
  const percents = [];
  await load({Translator: fakeTranslator({create})}).createTranslator(
    {from: 'en', to: 'ru', signal: controller.signal, onProgress: percent => percents.push(percent)});
  assert.deepEqual(percents, [25]);
});

test('a refused translator, also one refused by a throw, rejects with the browser\'s error', async () => {
  const refusal = new Error('NotAllowedError');
  for (const create of [async () => { throw refusal; }, () => { throw refusal; }]) {
    const promise = load({Translator: fakeTranslator({create})}).createTranslator({from: 'en', to: 'ru', onProgress() {}});
    await assert.rejects(promise, error => error === refusal);
  }
});

// A fake translator that records each request and answers each line with answer(line), in upper case by default.
// overlapping tells whether a request came while another one was still open.
function translatorOf(answer = async line => line.toUpperCase()) {
  const calls = [];
  let open = 0;
  const translator = {
    calls,
    overlapping: false,
    // A request stays open until its answer resolves, which is what overlapping is told from.
    async translate(line, options) {
      calls.push({line, signal: options?.signal});
      translator.overlapping ||= open > 0;
      open++;
      const translated = await answer(line);
      open--;
      return translated;
    },
  };
  return translator;
}

test('each line is translated on its own, one after another, and the line breaks and blank lines stay', async () => {
  const translator = translatorOf();
  const signal = new AbortController().signal;
  const translated = await load().translate(translator, 'block cancelled\n\n  \nhello,\nbye\n', signal);
  assert.equal(translated, 'BLOCK CANCELLED\n\n  \nHELLO,\nBYE\n');
  assert.deepEqual(translator.calls.map(call => call.line), ['block cancelled', 'hello,', 'bye']);
  assert.ok(translator.calls.every(call => call.signal === signal));
  assert.equal(translator.overlapping, false);
});

test('an answer that comes after an abort never gets through, and no further line is sent', async () => {
  const controller = new AbortController();
  // Ignores the signal: the answer still comes after the abort.
  const translator = translatorOf(async line => {
    controller.abort();
    return line;
  });
  await assert.rejects(load().translate(translator, 'a\nb', controller.signal), {name: 'AbortError'});
  assert.equal(translator.calls.length, 1);
});

test('a line that the browser cannot translate rejects the whole text', async () => {
  const failure = new Error('QuotaExceededError');
  const translator = translatorOf(async line => {
    if (line === 'b') throw failure;
    return line;
  });
  await assert.rejects(load().translate(translator, 'a\nb\nc', new AbortController().signal), error => error === failure);
});
