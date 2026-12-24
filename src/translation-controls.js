// The translation controls of the page: the picker of the translation language, the links that open the email and the
// details in Google Translate, and the status lines of the two on-page translations. create wires them and both
// translations, whose controls are in email-translation.js and details-translation.js. What they need from the page
// comes in through deps:
//   config                        the translation section of config.json (see scripts/build.mjs)
//   preferences                   the stored preferences; translationLanguage is the language the driver chose, if any
//   savePreferences()             stores the preferences
//   interfaceLanguage()           the code of the current interface language
//   t(text), format(text, values) the text in the interface language, and a text with its {key} placeholders filled
//   setUiText(id, source), setUiTextBy(id, produce)
//                                 show a text that follows a switch of the interface language
// t and setUiText are called under these names, so the UI text check (scripts/ui-strings.mjs) finds their literals.
// Elements are read from document at call time, and nothing touches the DOM at load. Needs translation.js,
// email-translation.js and details-translation.js.
(root => {
  'use strict';

  // Wires the controls with deps (see the header comment) and returns {showLanguages, update, reset}. Call it once, after
  // the controls exist.
  function create({config, preferences, savePreferences, interfaceLanguage, t, format, setUiText, setUiTextBy}) {
    // The element with the id.
    const $ = id => document.getElementById(id);
    // The translation language: the driver's choice or the default.
    const language = () => root.FlexTranslation.language(preferences.translationLanguage, config);
    // The email as one text.
    const emailText = () => root.FlexTranslation.emailText($('subject').value, $('body').value);

    // The status line with the id, which tells how a translation goes, in the current interface language.
    function statusLine(id) {
      return {
        // Empties the line.
        clear: () => setUiText(id, ''),
        // Says that the translation is being made.
        updating: () => setUiText(id, 'Updating the translation…'),
        // Points to the Google Translate link after a failure of any kind.
        failed: () => setUiText(id, 'On-page translation is unavailable. Use “Open in Google Translate”.'),
        // Shows how much of the translator is downloaded.
        progress: percent => setUiTextBy(id, () => format(t('Downloading the translator: {percent}%'), {percent})),
      };
    }
    const emailTranslation = root.FlexEmailTranslation.create({
      language, emailText, status: statusLine('emailTranslationStatus'), setUiText,
    });
    const detailsTranslation = root.FlexDetailsTranslation.create({language, status: statusLine('detailsTranslationStatus')});

    // Fills the picker with the languages, named and sorted in the interface language, and shows the current choice. The
    // page calls it once at the start and after every switch of the interface language.
    function showLanguages() {
      const locale = interfaceLanguage(), names = new Intl.DisplayNames([locale], {type: 'language'});
      // An option of the picker. Some languages, such as Russian, write language names in lower case.
      const option = code => new Option(names.of(code).replace(/^./u, letter => letter.toLocaleUpperCase(locale)), code);
      const options = config.languages.map(option);
      $('translationLanguage').replaceChildren(...options.sort((a, b) => a.text.localeCompare(b.text, locale)));
      $('translationLanguage').value = language();
    }

    // Points the link with the id to Google Translate with the text, or makes it inactive while the text is blank.
    function updateLink(id, text, from, to) {
      const link = $(id);
      if (text.trim()) {
        link.href = root.FlexTranslation.googleLink({text, from, to, name: $('name').value});
        link.removeAttribute('aria-disabled');
      } else {
        link.removeAttribute('href');
        link.setAttribute('aria-disabled', 'true');
      }
    }

    // Brings the links and both translations up to date with the page. The page calls it after every change of the
    // email, the details or the name, also one without an input event.
    function update() {
      updateLink('emailGoogleLink', emailText(), 'en', language());
      updateLink('detailsGoogleLink', $('details').value, language(), 'en');
      detailsTranslation.update();
      emailTranslation.update();
    }

    $('translationLanguage').addEventListener('change', () => {
      preferences.translationLanguage = $('translationLanguage').value;
      savePreferences();
      emailTranslation.changeLanguage();
      detailsTranslation.changeLanguage();
      update();
    });

    // Drops what belongs to the draft that "Clear" removes; the translation language stays.
    function reset() {
      emailTranslation.reset();
      detailsTranslation.reset();
    }

    return {showLanguages, update, reset};
  }

  root.FlexTranslationControls = {create};
})(window);
