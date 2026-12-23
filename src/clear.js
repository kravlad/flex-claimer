// The "Clear" button of the "Issue and block" card, which returns the page to the empty start. create wires the button
// and returns the function the page (app.js) keeps its visibility up to date with. What the button needs from the
// page comes in through deps:
//   t(text)                       the text in the page's language
//   hasDraft()                    whether the page differs from the empty start
//   emailEdited()                 whether the email has manual edits
//   templateChoice(key)           what a type menu key stands for (see FlexTemplateChoice.resolve)
//   linkTemplates                 the templates opened from a share link, by type menu key; Clear drops them all
//   hasLinkOwn()                  whether the page has the sender's own template of a share link, which is not
//                                 stored in this browser
//   dropLinkOwn()                 drops the sender's own template of a share link
//   showOwnTemplates()            fills the "My templates" group of the type menu and marks the selected item
//   blockFields                   the fields of the form (see block-fields.js)
//   recipientGroup                the "To" rows of the form (see recipients.js)
//   clearLinkNotice()             drops what the page tells about an opened share link
//   loadEditor()                  loads the selected template into the editor and lays the fields out
//   render()                      builds a new email, drops the messages and writes the draft to the address
// t is called under this name, so the UI text check (scripts/ui-strings.mjs) finds its literal.
// Elements are read from document at call time, and nothing touches the DOM at load. Needs template-choice.js.
(root => {
  'use strict';

  // Wires the button with deps (see the header comment) and returns {update}. Call it once, after the button exists.
  function create({t, hasDraft, emailEdited, templateChoice, linkTemplates, hasLinkOwn, dropLinkOwn, showOwnTemplates,
    blockFields, recipientGroup, clearLinkNotice, loadEditor, render}) {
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
      const editorText = {subject: $('templateSubject').value, body: $('templateBody').value};
      return blockFields.entered() || emailEdited() || hasLinkOwn() || changed($('type').value, editorText)
        || Object.entries(linkTemplates).some(([key, text]) => changed(key, text));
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
      $('type').value = '';
      dropLinkOwn();
      for (const key of Object.keys(linkTemplates)) delete linkTemplates[key];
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
