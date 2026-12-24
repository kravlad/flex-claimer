// The details translation: the buttons under "What happened" that put the English translation of the driver's text into
// the field and bring the original text back. create wires them for translation-controls.js, which gives it through deps:
//   language()  the current translation language
//   status      the status line of the details translation: {clear, updating, failed, progress} (see statusLine there)
// Elements are read from document at call time, and nothing touches the DOM at load. Needs translation.js.
(root => {
  'use strict';

  // Wires the buttons with deps (see the header comment). Returns {update, changeLanguage, reset}; call it once, after
  // the buttons exist.
  function create({language, status}) {
    // The element with the id.
    const $ = id => document.getElementById(id);

    // The driver's text that the translation in the field replaced, or undefined while there is none to bring back, and
    // that translation as the last one put it into the field. They live only here: never in the draft, the address or
    // the storage (the translation is there only as the field's own text).
    let original, translation;

    // Sets the original text and the translation that replaces it, both undefined for none, and offers to bring the
    // original back while there is one.
    function keepOriginal(text, translated) {
      original = text;
      translation = translated;
      $('restoreDetails').hidden = text === undefined;
    }

    // Puts the text into the field as if the driver had typed it, so the email, the links and the notices follow.
    function replaceDetails(text) {
      $('details').value = text;
      $('details').dispatchEvent(new Event('input', {bubbles: true}));
    }

    // The translation being made, or undefined without one: source is the text it translates, and controller the
    // AbortController whose abort drops its answer and frees its translator.
    let run;

    // Ends the translation being made, if there is one, and empties the status line, also of the message of a failure.
    function endRun() {
      run?.controller.abort();
      run = undefined;
      status.clear();
    }

    // The click on "Translate to English": translates the details and puts the translation in their place. The browser is
    // asked for the translator within this call, as a download needs the driver's tap. A tap during a translation
    // starts it over.
    async function translateDetails() {
      endRun();
      const source = $('details').value, controller = new AbortController(), {signal} = controller;
      run = {source, controller};
      status.updating();
      let answer;
      try {
        const translator = await root.FlexTranslation.createTranslator({
          from: language(), to: 'en', signal, onProgress: status.progress,
        });
        signal.throwIfAborted();
        status.updating();
        answer = await root.FlexTranslation.translate(translator, source, signal);
      } catch {
        if (signal.aborted) return;
        endRun();
        status.failed();
        return;
      }
      endRun();
      // The page's own unchanged translation is not another text: its original stays. A corrected one is another text.
      keepOriginal(source === translation ? original : source, answer);
      replaceDetails(answer);
    }

    // The click on "Restore original text": puts the original back in place of the translation, corrected or not. The focus
    // moves to the field, as the button that had it disappears.
    function restoreDetails() {
      const text = original;
      endRun();
      keepOriginal(undefined);
      replaceDetails(text);
      $('details').focus();
    }

    // Brings "Translate to English" up to date with the field and stops a translation of a text the field no longer
    // holds, or of a field the template does not have (its input is disabled); a blank field also drops the message of a
    // failure. Called after every change of the draft.
    function update() {
      const field = $('details'), blank = !field.value.trim();
      $('translateDetails').disabled = blank;
      if (blank || run && (field.disabled || field.value !== run.source)) endRun();
    }

    // Drops what belongs to the draft that "Clear" removes: the translation being made and the original text.
    function reset() {
      endRun();
      keepOriginal(undefined);
    }

    $('translateDetails').hidden = !root.FlexTranslation.supported();
    $('translateDetails').addEventListener('click', translateDetails);
    $('restoreDetails').addEventListener('click', restoreDetails);

    return {update, changeLanguage: endRun, reset};
  }

  root.FlexDetailsTranslation = {create};
})(window);
