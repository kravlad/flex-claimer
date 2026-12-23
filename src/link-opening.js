// The opening of a share link: puts the draft in the address fragment into the form, on this page only, and shows
// what the page tells about the link in #linkNotice. create returns the functions the page (app.js) opens the link
// and shows the notice with. What the opening needs from the page comes in through deps:
//   builtins                      the built-in templates by issue type
//   t(text)                       the text in the page's language
//   savedName()                   the name saved in this browser, or ''; it fills {{name}} in an opened link
//   preferences                   the page's preferences, whose ownTemplates are the stored own templates
//   linkTemplates                 the templates opened from a share link, by type menu key; the link's one is added
//   setLinkOwn(own)               keeps the sender's own template {name, id, template} of the link for the page
//                                 (id only when the link carried one)
//   typeMenu                      the type menu (see type-menu.js), synced after the link selects a template
//   showOwnTemplates()            fills the "My templates" group of the type menu
//   loadEditor()                  loads the selected template into the editor and lays the fields out
//   render()                      builds the email from the template and the fields
//   restoreField(key, value)      sets a field of the link and marks it edited
//   showTextEmail({subject, body}) shows a text as an email with manual edits and no bound values
//   showModelEmail(model)         shows the email of a serialized model, whose bound values follow the fields
//   showRecipients(recipients)    shows the link's recipients in the "To" rows
// t is called under this name, as the UI text check (scripts/ui-strings.mjs) expects; the English texts of the notice
// are FlexShareLink.texts, which that check reads as a table.
// The address and the elements are read at call time, and nothing touches the DOM at load. Needs share-link.js and
// own-templates.js.
(root => {
  'use strict';

  // Wires the opening of a share link with deps (see the header comment) and returns {open, showNotice,
  // clearNotice}. Call it once; the link is opened by open(), after the form's elements are filled.
  function create({builtins, t, savedName, preferences, linkTemplates, setLinkOwn, typeMenu, showOwnTemplates,
    loadEditor, render, restoreField, showTextEmail, showModelEmail, showRecipients}) {
    const $ = id => document.getElementById(id);
    // What the page tells about the opened share link, one line each; functions, so they read in the current language.
    const linkMessages = [];
    // The notices' English texts live in share-link.js, next to the checks that report them; the page only translates
    // them.
    const linkTexts = root.FlexShareLink.texts;

    // Shows the link messages in #linkNotice, one line each in the current language; hides the notice when there are
    // none.
    function showNotice() {
      $('linkNotice').replaceChildren(...linkMessages.map(message => {
        const line = document.createElement('div');
        line.textContent = message();
        return line;
      }));
      $('linkNotice').hidden = !linkMessages.length;
    }

    // Shows the link's manual edits as the email, with name filling their {{name}} placeholders. Edits with their bound
    // values follow this page's fields, its saved name included; without them (a link made before bound values, or a
    // model that failed its check), or with no template chosen, they open as text.
    function showEdits({subject, body, model}, name) {
      const {fillName, fillModelName} = root.FlexShareLink;
      if (model && $('type').value) showModelEmail(fillModelName(model, name));
      else showTextEmail({subject: fillName(subject, name), body: fillName(body, name)});
    }

    // Applies a decoded share link to the form, with name filling the {{name}} placeholders of fields and edits, and
    // shows what it tells about the link. Returns whether the draft was applied.
    function applyShareLink({state: {template, fields = {}, edits, recipients}, problems}, name) {
      const unreadable = root.FlexShareLink.wholeLinkProblem(problems);
      if (unreadable) {
        linkMessages.push(() => t(linkTexts.unreadable[unreadable.part]));
        showNotice();
        return false;
      }
      if (template) {
        // A built-in marker opens the current built-in text; the text of a type that no longer exists opens as the
        // built-in “Other issue” template (key 'custom'); with a template that is not restored no template is chosen,
        // as with a link that has none. A named template (the sender's own template) whose id names an own template
        // stored on this page opens as a page-only edit of that template: the link's text replaces its stored text
        // until the page closes, nothing is saved. Any other named template opens under its name as the last item of
        // "My templates", for this page only, and keeps its id so that a link made from it carries the id on.
        const opened = root.FlexShareLink.openTemplate(template, builtins);
        if (opened.name !== undefined) {
          const stored = opened.id !== undefined && preferences.ownTemplates.some(own => own.id === opened.id);
          if (stored) {
            const key = root.FlexOwnTemplates.menuKey(opened.id);
            linkTemplates[key] = opened.template;
            $('type').value = key;
          } else {
            setLinkOwn({name: opened.name, ...opened.id !== undefined && {id: opened.id}, template: opened.template});
            showOwnTemplates();
            $('type').value = root.FlexOwnTemplates.linkKey;
          }
          typeMenu.sync();
        } else if (opened.template) {
          linkTemplates[opened.key] = opened.template;
        }
        if (opened.key) {
          $('type').value = opened.key;
          typeMenu.sync();
        }
        if (opened.note) linkMessages.push(() => t(linkTexts.notes[opened.note]));
        if (opened.problem) problems.unshift(opened.problem);
      }
      // Restored fields count as touched, so the template's defaults do not replace them; a custom field gets
      // its input even when the template hides it, to keep the sender's hidden values. With no template chosen every
      // field is hidden, and the values show once the reader chooses a template that uses them.
      for (const [key, value] of Object.entries(fields)) restoreField(key, root.FlexShareLink.fillName(value, name));
      loadEditor();
      render();
      if (edits) showEdits(edits, name);
      if (recipients) showRecipients(recipients);
      if (problems.length) linkMessages.push(() => root.FlexShareLink.describeParts(problems, t));
      showNotice();
      return true;
    }

    // Opens the draft in the address fragment on this page only: nothing from a link is saved, so the
    // recipient's stored name, custom address and language stay as they were. Resolves to whether
    // the draft was applied; a link that cannot be read at all is not, and stays in the address.
    async function open() {
      const fragment = location.hash.slice(1);
      if (!fragment) return true;
      // The recipient's saved name fills {{name}}; without one the placeholder stays, showing what is missing.
      return applyShareLink(await root.FlexShareLink.decode(fragment), savedName());
    }

    // Drops what the page tells about the opened link and hides the notice for good.
    function clearNotice() {
      linkMessages.length = 0;
      showNotice();
    }

    return {open, showNotice, clearNotice};
  }

  root.FlexLinkOpening = {create};
})(window);
