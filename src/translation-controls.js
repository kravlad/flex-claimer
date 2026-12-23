// The translation controls of the page: the picker of the translation language, the links that open the email and the
// details in Google Translate, and the email translation, a read-only block under the email made by the browser and
// offered only where the browser can. create wires them and the details translation, whose controls are in
// details-translation.js. What they need from the page comes in through deps:
//   config                        the translation section of config.json (see scripts/build.mjs)
//   preferences                   the stored preferences; translationLanguage is the language the driver chose, if any
//   savePreferences()             stores the preferences
//   interfaceLanguage()           the code of the current interface language
//   t(text), format(text, values) the text in the interface language, and a text with its {key} placeholders filled
//   setUiText(id, source), setUiTextBy(id, produce)
//                                 show a text that follows a switch of the interface language
// t and setUiText are called under these names, so the UI text check (scripts/ui-strings.mjs) finds their literals.
// Elements are read from document at call time, and nothing touches the DOM at load. Needs translation.js and
// details-translation.js.
(root => {
  'use strict';

  // How long after the last change of the email its open translation is made again, in milliseconds.
  const updateDelay = 500;

  // Wires the controls with deps (see the header comment) and returns {showLanguages, update, reset}. Call it once, after
  // the controls exist.
  function create({config, preferences, savePreferences, interfaceLanguage, t, format, setUiText, setUiTextBy}) {
    // The element with the id.
    const $ = id => document.getElementById(id);
    // The elements that show the translated email.
    const translatedIds = ['translatedSubject', 'translatedBody'];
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
        // Shows how much of the translator is downloaded, until signal aborts.
        progress(percent, signal) {
          if (!signal.aborted) setUiTextBy(id, () => format(t('Downloading the translator: {percent}%'), {percent}));
        },
      };
    }
    const emailStatus = statusLine('emailTranslationStatus');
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
      queueMicrotask(followEmail);
    }

    // Brings the email translation up to date with the email: a blank one has none. It runs right after the page's own
    // code, as that may empty the email for a moment and write it again (after an edited email lost its template).
    function followEmail() {
      const blank = !emailText().trim();
      $('showTranslation').disabled = blank;
      if (blank) closeBlock();
      else if (block?.translator && emailText() !== block.source) {
        block.source = emailText();
        showUpdating();
        cancelRun();
        block.timer = setTimeout(translateEmail, updateDelay);
      }
    }

    // The open email translation, or undefined while it is closed:
    //   to          its language
    //   opening     the AbortController of its translator, whose abort also frees a translator already created
    //   translator  its translator, reused for every change of the email; undefined until the browser has made it
    //   source      the email it translates or shows, as one text
    //   run         the AbortController of its newest translation: an aborted one is dropped, also when it still answers
    //   timer       the timer of the next translation after a change of the email
    let block;

    // Shows the block of the email translation and its button as the state says.
    function showBlock() {
      $('emailTranslation').hidden = !block;
      setUiText('showTranslation', block ? 'Hide translation' : 'Show translation');
      $('showTranslation').setAttribute('aria-expanded', String(Boolean(block)));
    }

    // Cancels the translation being made and the next one that waits; the translator stays.
    function cancelRun() {
      block?.run?.abort();
      clearTimeout(block?.timer);
    }

    // Cancels all the block does and frees its translator.
    function cancelBlock() {
      cancelRun();
      block?.opening.abort();
    }

    // Closes the email translation, also while it is being made.
    function closeBlock() {
      cancelBlock();
      block = undefined;
      for (const id of translatedIds) $(id).textContent = '';
      emailStatus.clear();
      showBlock();
    }

    // Closes the email translation after a failure of any kind and points to the Google Translate link; the button stays,
    // so another tap tries again.
    function failBlock() {
      closeBlock();
      emailStatus.failed();
    }

    // Says that the translation is being updated and hides the old one, whose text stays to keep its height, so the page
    // does not jump while the driver types.
    function showUpdating() {
      $('emailTranslation').classList.add('updating');
      emailStatus.updating();
    }

    // Opens the email translation in the current translation language, still without a translator; an open one is
    // cancelled and hidden.
    function startBlock() {
      cancelBlock();
      block = {to: language(), opening: new AbortController()};
      showBlock();
      showUpdating();
    }

    // Asks for the translator of the block just opened and translates the email once it is there. The browser is asked
    // within this call, as a download needs the driver's tap.
    async function loadTranslator() {
      const opened = block, {to, opening: {signal}} = opened;
      try {
        opened.translator = await root.FlexTranslation.createTranslator({
          from: 'en', to, signal, onProgress: percent => emailStatus.progress(percent, signal),
        });
      } catch {
        if (!signal.aborted) failBlock();
        return;
      }
      if (signal.aborted) return;
      showUpdating();
      translateEmail();
    }

    // Translates the email as it is now and shows the translation once it is complete.
    async function translateEmail() {
      const {translator, to} = block, {signal} = block.run = new AbortController();
      block.source = emailText();
      const texts = [$('subject').value, $('body').value], translations = [];
      try {
        for (const text of texts) translations.push(await root.FlexTranslation.translate(translator, text, signal));
      } catch {
        if (!signal.aborted) failBlock();
        return;
      }
      for (const [index, id] of translatedIds.entries()) {
        $(id).textContent = translations[index];
        $(id).lang = to;
      }
      $('emailTranslation').classList.remove('updating');
      emailStatus.clear();
    }

    // The click on the button: opens or closes the email translation.
    function toggleBlock() {
      if (block) return closeBlock();
      startBlock();
      loadTranslator();
    }

    // Changes an open email translation to the translation language just chosen, or closes it when that language has to
    // be downloaded: a download starts only at a tap on the button. The message of a failure in the old one goes away.
    async function changeLanguage() {
      if (!block) return closeBlock();
      startBlock();
      const {to, opening: {signal}} = block, ready = await root.FlexTranslation.ready({from: 'en', to});
      if (signal.aborted) return;
      if (ready) loadTranslator();
      else closeBlock();
    }

    $('showTranslation').hidden = !root.FlexTranslation.supported();
    showBlock();
    $('showTranslation').addEventListener('click', toggleBlock);
    $('translationLanguage').addEventListener('change', () => {
      preferences.translationLanguage = $('translationLanguage').value;
      savePreferences();
      changeLanguage();
      detailsTranslation.changeLanguage();
      update();
    });

    // Drops what belongs to the draft that "Clear" removes; the translation language stays.
    function reset() {
      closeBlock();
      detailsTranslation.reset();
    }

    return {showLanguages, update, reset};
  }

  root.FlexTranslationControls = {create};
})(window);
