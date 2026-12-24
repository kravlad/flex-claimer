// Translation without the page: the Google Translate link and the browser's Translator API. Plain data in and out;
// web APIs are read from root at call time so tests can replace them. Needs share-link.js.
(root => {
  'use strict';

  // The text of an email that is translated as one: the subject, an empty line and the body.
  const emailText = (subject, body) => `${subject}\n\n${body}`;

  // The languages that Google Translate knows under another code than the browser does; all others are the same.
  const googleCodes = {zh: 'zh-CN', 'zh-Hant': 'zh-TW'};
  const googleCode = code => Object.hasOwn(googleCodes, code) ? googleCodes[code] : code;

  // The address that opens the text in Google Translate, from one language code to another. The text handed to
  // Google does not carry the driver's name: its whole-word occurrences are dropped.
  function googleLink({text, from, to, name}) {
    const query = new root.URLSearchParams({
      sl: googleCode(from),
      tl: googleCode(to),
      text: root.FlexShareLink.replaceName(text, name, ''),
      op: 'translate',
    });
    return `https://translate.google.com/?${query}`;
  }

  // Whether the code is one of the languages that the translation config section offers.
  const isOffered = (code, config) => config.languages.includes(code);

  // The translation language: the stored code when the translation config section offers it, else its default.
  const language = (stored, config) => isOffered(stored, config) ? stored : config.defaultLanguage;

  // Whether the browser can translate on the page, i.e. has the Translator API.
  const supported = () => 'Translator' in root;

  // Resolves to the browser's availability of the pair: 'available' (a translator needs no download, and so no tap of
  // the driver), 'downloadable', 'downloading' or 'unavailable', which is also the answer when the browser cannot tell.
  async function availability({from, to}) {
    try {
      return await root.Translator.availability({sourceLanguage: from, targetLanguage: to});
    } catch {
      return 'unavailable';
    }
  }

  // Asks the browser for a translator of the pair and returns the promise of it. A download needs the driver's tap,
  // so the browser is asked within this call: nothing may be awaited before. onProgress gets the whole percent
  // (0–100) of the download of the language model, until signal aborts.
  function createTranslator({from, to, onProgress, signal}) {
    // loaded is the downloaded fraction, 0 to 1. The browser may report a download also after an abort.
    const monitor = target => target.addEventListener('downloadprogress', event => {
      if (!signal?.aborted) onProgress(Math.floor(event.loaded * 100));
    });
    // A Promise executor runs at once, and turns a synchronous throw into a rejection.
    return new Promise(resolve => resolve(root.Translator.create({sourceLanguage: from, targetLanguage: to, signal, monitor})));
  }

  // Resolves to the translation of the text. The API does not say that it keeps line breaks, so each line is
  // translated on its own, one after another; blank lines are kept as they are and not sent. An aborted signal
  // rejects also when the browser ignores it and answers; any rejection of a line rejects the whole text.
  async function translate(translator, text, signal) {
    const lines = text.split('\n');
    for (const [index, line] of lines.entries()) {
      if (!line.trim()) continue;
      lines[index] = await translator.translate(line, {signal});
      signal.throwIfAborted();
    }
    return lines.join('\n');
  }

  // Whether the value is a structurally valid BCP 47 language tag.
  function isLanguageTag(value) {
    if (typeof value !== 'string') return false;
    try {
      return root.Intl.getCanonicalLocales(value).length === 1;
    } catch {
      return false;
    }
  }

  // The errors of a translation config section, as English texts for the build; empty when the section is valid.
  // The section needs a non-empty list of language codes without repeats and without English (the email is already
  // in English), and a default language from that list.
  function checkConfig(config) {
    const errors = [];
    const languages = Array.isArray(config?.languages) ? config.languages : [];
    if (!languages.length) errors.push('config.json: translation.languages must be a non-empty array');
    for (const [index, code] of languages.entries()) {
      const prefix = `config.json: translation.languages[${index}]`;
      if (!isLanguageTag(code)) errors.push(`${prefix} must be a language code (a BCP 47 tag)`);
      else if (languages.indexOf(code) !== index) errors.push(`${prefix} repeats "${code}"`);
      else if (code === 'en') errors.push(`${prefix} must not be "en": the email is already in English`);
    }
    if (!languages.includes(config?.defaultLanguage)) errors.push('config.json: translation.defaultLanguage must be one of translation.languages');
    return errors;
  }

  root.FlexTranslation = {checkConfig, isOffered, language, emailText,googleLink, supported, availability, createTranslator, translate};
})(window);
