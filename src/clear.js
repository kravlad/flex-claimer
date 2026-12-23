// The "Clear" button of the "Issue and block" card, which returns the page to the empty start. create wires the button
// and returns the function the page (app.js) keeps its visibility up to date with. What the button needs from the
// page comes in through deps:
//   t(text)                       the text in the page's language
//   hasDraft()                    whether the page differs from the empty start
//   emailEdited()                 whether the email has manual edits
//   templateChoice(key)           what a type menu key stands for (see FlexTemplateChoice.resolve)
//   linkTemplates                 the templates opened from a share link (see link-templates.js); Clear drops them
//                                 all; the sender's own template among them is not stored in this browser
//   editorText()                  the subject and body as they are now in the template editor
//   showOwnTemplates()            fills the "My templates" group of the type menu and marks the selected item
//   blockFields                   the fields of the form (see block-fields.js)
//   recipientGroup                the "To" rows of the form (see recipients.js)
//   clearLinkNotice()             drops what the page tells about an opened share link
//   cancelCopies()                drops the link copies in progress (see link-copying.js)
//   resetTranslation()            closes the email translation, ends the details translation and drops the original
//                                 text and the messages of both (see translation-controls.js)
//   loadEditor()                  loads the selected template into the editor and lays the fields out
//   render()                      builds a new email, drops the messages and writes the draft to the address
// t is called under this name, so the UI text check (scripts/ui-strings.mjs) finds its literal.
// Elements are read from document at call time, and nothing touches the DOM at load. Needs template-choice.js.
(root => {
  'use strict';

  // Wires the button with deps (see the header comment) and returns {update}. Call it once, after the button exists.
  function create({t, hasDraft, emailEdited, templateChoice, linkTemplates, editorText, showOwnTemplates,
    blockFields, recipientGroup, clearLinkNotice, cancelCopies, resetTranslation, loadEditor, render}) {
    // The element with the id.
    const $ = id => document.getElementById(id);

    // Shows the button while there is something to clear; the page calls it after every change of the draft.
    function update() {
      $('clearDraft').hidden = !hasDraft();
    }

    // Whether text differs from the text a template of the type menu key is based on; false for a key without a base.
    function changed(key, text) {
      const {base} = templateChoice(key);
      return Boolean(base) && root.FlexTemplateChoice.edited(text, base);
    }

    // Whether Clear would destroy something the browser does not keep: a field value, manual edits of the email, the
    // editor's text of the selected template (also a text that fails the check), a template text a share link changed,
    // of any type, or the sender's own template of the link. A chosen template or recipients alone are no loss.
    function losesWork() {
      return blockFields.entered() || emailEdited() || Boolean(linkTemplates.own) || changed($('type').value, editorText())
        || Object.entries(linkTemplates.texts).some(([key, text]) => changed(key, text));
    }

    // The click on the button: resets the page, after a question when that destroys something; a declined question
    // leaves everything as it is.
    function clear() {
      if (losesWork() && !window.confirm(t('Clear the fields and the email? Your details and edits will be lost.'))) return;
      reset();
    }

    // Makes the page the one that opens without a draft. Nothing in the browser's storage changes. render comes last,
    // as it builds the email from everything reset before it and removes the draft from the address; it also hides the
    // button (through update), so the focus moves to the issue type.
    function reset() {
      cancelCopies();
      resetTranslation();
      $('type').value = '';
      linkTemplates.clear();
      showOwnTemplates();
      blockFields.reset();
      recipientGroup.reset();
      clearLinkNotice();
      $('templateEditor').open = false;
      loadEditor();
      render();
      $('typeButton').focus();
    }

    $('clearDraft').addEventListener('click', clear);

    return {update};
  }

  root.FlexClear = {create};
})(window);
