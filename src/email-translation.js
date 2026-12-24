// The email translation: a read-only panel under the email with its translation made by the browser, and the button that
// opens and closes it, offered only where the browser can translate. create wires them for translation-controls.js,
// which gives it through deps:
//   language()             the current translation language
//   emailText()            the email as one text
//   status                 the status line of the email translation: {clear, updating, failed, progress} (see statusLine
//                          there)
//   setUiText(id, source)  shows a text that follows a switch of the interface language
// setUiText is called under this name, so the UI text check (scripts/ui-strings.mjs) finds its literals.
// Elements are read from document at call time, and nothing touches the DOM at load. Needs translation.js.
(root => {
  'use strict';

  // How long after the last change of the email its open translation is made again, in milliseconds.
  const updateDelay = 500;

  // Wires the button with deps (see the header comment). Returns {update, changeLanguage, reset}; call it once, after
  // the button and the panel exist.
  function create({language, emailText, status, setUiText}) {
    // The element with the id.
    const $ = id => document.getElementById(id);
    // The elements that show the email translation.
    const translatedIds = ['translatedSubject', 'translatedBody'];

    // The open email translation, or undefined while it is closed:
    //   to          its language
    //   opening     the AbortController of its translator, whose abort also frees a translator already created
    //   translator  its translator, reused for every change of the email; undefined until the browser has made it
    //   source      the email it translates or shows, as one text
    //   run         the AbortController of its newest translation: an aborted one is dropped, also when it still answers
    //   timer       the timer of the next translation after a change of the email
    let panel;

    // Shows the panel of the email translation and its button as the state says.
    function showPanel() {
      $('emailTranslation').hidden = !panel;
      setUiText('showTranslation', panel ? 'Hide translation' : 'Show translation');
      $('showTranslation').setAttribute('aria-expanded', String(Boolean(panel)));
    }

    // Cancels the translation being made and the next one that waits; the translator stays.
    function cancelRun() {
      panel?.run?.abort();
      clearTimeout(panel?.timer);
    }

    // Cancels all the panel does and frees its translator.
    function cancelPanel() {
      cancelRun();
      panel?.opening.abort();
    }

    // Closes the email translation, also while it is being made.
    function closePanel() {
      cancelPanel();
      panel = undefined;
      for (const id of translatedIds) $(id).textContent = '';
      status.clear();
      showPanel();
    }

    // Closes the email translation after a failure of any kind and points to the Google Translate link; the button stays,
    // so another tap tries again.
    function failPanel() {
      closePanel();
      status.failed();
    }

    // Says that the translation is being updated and hides the old one, whose text stays to keep its height, so the page
    // does not jump while the driver types.
    function showUpdating() {
      $('emailTranslation').classList.add('updating');
      status.updating();
    }

    // Opens the email translation in the current translation language, still without a translator; an open one is
    // cancelled and hidden.
    function startPanel() {
      cancelPanel();
      panel = {to: language(), opening: new AbortController()};
      showPanel();
      showUpdating();
    }

    // Asks for the translator of the panel just opened and translates the email once it is there. The browser is asked
    // within this call, as a download needs the driver's tap.
    async function loadTranslator() {
      const opened = panel, {to, opening: {signal}} = opened;
      try {
        opened.translator = await root.FlexTranslation.createTranslator({
          from: 'en', to, signal, onProgress: status.progress,
        });
      } catch {
        if (!signal.aborted) failPanel();
        return;
      }
      if (signal.aborted) return;
      showUpdating();
      translateEmail();
    }

    // Translates the email as it is now and shows the translation once it is complete.
    async function translateEmail() {
      const {translator, to} = panel, {signal} = panel.run = new AbortController();
      panel.source = emailText();
      const texts = [$('subject').value, $('body').value], translations = [];
      try {
        for (const text of texts) translations.push(await root.FlexTranslation.translate(translator, text, signal));
      } catch {
        if (!signal.aborted) failPanel();
        return;
      }
      for (const [index, id] of translatedIds.entries()) {
        $(id).textContent = translations[index];
        $(id).lang = to;
      }
      $('emailTranslation').classList.remove('updating');
      status.clear();
    }

    // The click on the button: opens or closes the email translation.
    function togglePanel() {
      if (panel) return closePanel();
      startPanel();
      loadTranslator();
    }

    // Changes an open email translation to the translation language just chosen. A language the browser cannot translate
    // to fails it; one that has to be downloaded closes it, as a download starts only at a tap on the button. The message
    // of a failure in the old one goes away.
    async function changeLanguage() {
      if (!panel) return closePanel();
      startPanel();
      const {to, opening: {signal}} = panel, availability = await root.FlexTranslation.availability({from: 'en', to});
      if (signal.aborted) return;
      if (availability === 'available') loadTranslator();
      else if (availability === 'unavailable') failPanel();
      else closePanel();
    }

    // Brings the email translation up to date with the email: a blank one has none.
    function followEmail() {
      const blank = !emailText().trim();
      $('showTranslation').disabled = blank;
      if (blank) closePanel();
      else if (panel?.translator && emailText() !== panel.source) {
        panel.source = emailText();
        showUpdating();
        cancelRun();
        panel.timer = setTimeout(translateEmail, updateDelay);
      }
    }

    // Has the email translation follow the email. Called after every change of the email. It runs right after the page's
    // own code, as that may empty the email for a moment and write it again (after an edited email lost its template).
    function update() {
      queueMicrotask(followEmail);
    }

    $('showTranslation').hidden = !root.FlexTranslation.supported();
    showPanel();
    $('showTranslation').addEventListener('click', togglePanel);

    return {update, changeLanguage, reset: closePanel};
  }

  root.FlexEmailTranslation = {create};
})(window);
