// Own template actions: the template editor's buttons that save, rename and delete own templates, follow or hide
// their base, the New template dialog, and the export and import dialogs of template sets. create wires their handlers
// on the page's elements and returns menuActions, the actions of the type menu's action leaves by key. The page (app.js) keeps owning its state; every part of
// it these actions read or change comes in through deps:
//   preferences          the page's preferences object; its ownTemplates is read here and set only by
//                        setOwnTemplates, the one write of the list
//   savePreferences()    stores the preferences; returns whether storage took the write
//   linkTemplates        the page's share link templates (see link-templates.js): setOwnTemplates drops the stale
//                        texts, and the link's own template is dropped once it is saved as an own template
//   editorText()         the subject and body as they are now in the template editor
//   workingTemplate()    the editor's working copy ({subject, body}), which the save buttons store; undefined while no
//                        template is chosen
//   templateChoice()     what the type menu's selected key stands for (see FlexTemplateChoice.resolve)
//   builtins             the built-in templates by key: the base texts of own templates
//   nameMaxLength        the longest own template name (config.json ownTemplates.nameMaxLength)
//   typeMenu             the type menu (see FlexTypeMenu.create): its sync, called after selecting a key
//   typeTree             the type menu's tree, for the New template dialog's built-in base choices
//   t(text)              translates a UI text to the current language
//   format(text, values) fills the {key} placeholders of a translated text
//   setUiText(id, source, suffix?) shows a UI text in an element, translated now and after a language change
//   setPlainText(id, text) shows a text in an element as given, never translated (an own template's name)
//   showOwnTemplates()   refreshes the "My templates" group of the type menu
//   loadEditor()         loads the active template into the editor
//   parametersChanged()  rebuilds the email, or marks it as pending while it holds manual edits
//   showBase()           refreshes the editor's base line and the base note
// t and setUiText are called under these names, so the UI text check (scripts/ui-strings.mjs) finds their literals.
// Elements are read from document at call time. Template data comes from root.FlexOwnTemplates and
// root.FlexTemplateChoice, and the template set dialogs from root.FlexTemplateSetExportDialog and
// root.FlexTemplateSetImportDialog, so their scripts load first.
(root => {
  'use strict';

  // Wires the own template actions on the page's elements with the page's state and functions in deps (see the
  // header comment) and returns {menuActions}: type menu action key → function. Call it once, after the editor's elements exist.
  function create(deps) {
    const {preferences, savePreferences, linkTemplates, editorText, workingTemplate, templateChoice, builtins, nameMaxLength,
      typeMenu, typeTree, t, format, setUiText, setPlainText, showOwnTemplates, loadEditor, parametersChanged, showBase} = deps;
    const $ = id => document.getElementById(id);

    // Tells where a saved own template lives: in this browser, or, when storage refused the write (stored is false),
    // only in this page's list until it is closed.
    function showTemplateSaved(stored) {
      setUiText('templateStatus', stored ? 'Template saved in this browser.' : 'Template saved for this page only. Browser storage is unavailable, so it works only until the page is closed.');
    }

    // Tells when a deleted own template is gone only from this page's list because storage refused the write (stored
    // is false): it comes back when the page is reopened. The status shows in the editor, or under the issue type while
    // no template is chosen, as the editor is hidden then. A stored deletion shows no status.
    function showTemplateDeleted(stored) {
      if (!stored) setUiText(workingTemplate() ? 'templateStatus' : 'typeStatus', 'Template deleted for this page only. Browser storage is unavailable, so it comes back when the page is reopened.');
    }

    // The line a confirm question gets about the own templates based on the template it asks about: a new line and
    // the translated message (with {names}) filled with their names, or '' when there are none. The message goes
    // through t() at the call site, where the UI text check finds its literal.
    function dependentsWarning(message, dependents) {
      return dependents.length ? '\n' + format(message, {names: dependents.map(other => other.name).join(', ')}) : '';
    }

    // Checks a name the user typed for an own template (see FlexOwnTemplates.checkName): an empty or too long one only
    // shows why in the status element statusId, and a name of another own template (ignoring case) asks whether to
    // replace it, naming on a new line the templates based on it (menu order, the renamed one left out) as the ones
    // that will follow the new text. The own template with id exceptId (when given) is the one being renamed, so its
    // own name is no clash. Returns {name, clash?} to save under, or undefined when nothing is to be saved.
    function checkedTemplateName(input, statusId, exceptId) {
      const maxLength = nameMaxLength, checked = root.FlexOwnTemplates.checkName(input, preferences.ownTemplates, {maxLength, exceptId});
      if (checked.problem === 'empty') {
        setUiText(statusId, 'Enter a template name.');
        return;
      }
      if (checked.problem === 'tooLong') {
        setPlainText(statusId, format(t('The template name can be at most {max} characters long.'), {max: maxLength}));
        return;
      }
      if (checked.clash) {
        const dependents = root.FlexOwnTemplates.dependents(preferences.ownTemplates, checked.clash.id).filter(other => other.id !== exceptId);
        const warning = dependentsWarning(t('It is the base template of: {names}. They will follow the new text.'), dependents);
        if (!window.confirm(format(t('An own template named “{name}” already exists. Replace it?'), {name: checked.clash.name}) + warning)) return;
      }
      return checked;
    }

    // The one write of preferences.ownTemplates: sets it to list. A share link's edit of a stored own template (a
    // linkTemplates.texts entry under its menu key, see applyShareLink in link-opening.js) lasts only while that template's stored
    // text is as it was when the link opened it, or it is stored; so each such entry is dropped when its template is
    // gone from list or its subject or body differ from the template in the old list, and the next loadEditor reads
    // the stored text. A change that leaves the text alone (rename, hiding the base note) keeps the entry.
    function setOwnTemplates(list) {
      const old = preferences.ownTemplates;
      preferences.ownTemplates = list;
      for (const was of old) {
        const key = root.FlexOwnTemplates.menuKey(was.id), now = list.find(own => own.id === was.id);
        if (!now || now.subject !== was.subject || now.body !== was.body) delete linkTemplates.texts[key];
      }
    }

    // Stores template {name, subject, body, base?} as a new own template, or in place of clash (same id) when given,
    // refreshes the menu and selects it; the email follows as after an edit, so manual email edits stay.
    function storeOwnTemplate(template, clash) {
      const {list, template: saved} = root.FlexOwnTemplates.saveAs(preferences.ownTemplates, template, {replace: clash, id: root.FlexOwnTemplates.newId()});
      setOwnTemplates(list);
      const stored = savePreferences();
      showOwnTemplates();
      $('type').value = root.FlexOwnTemplates.menuKey(saved.id);
      typeMenu.sync();
      loadEditor();
      parametersChanged();
      showTemplateSaved(stored);
    }

    // Saves the working copy (trimmed) as a new own template under a name the user types, stores it and selects it;
    // the email follows as after an edit, so manual email edits stay. Made from a built-in template or a share link's
    // edit of one, it is based on that type's shipped text; made from an own template, on that template's stored text.
    // Made from a share link's own template, the name is prefilled with its name, the template has no base, and the
    // link's item leaves the menu once it is saved. An empty or too long name only shows why in #templateStatus; a
    // name of another own template (ignoring case) replaces it in place (same id) once the user confirms, and Cancel
    // saves nothing.
    $('saveAsTemplate').addEventListener('click', () => {
      const choice = templateChoice();
      const input = window.prompt(t('Template name:'), choice.shared ? choice.name : '');
      if (input === null) return;
      const checked = checkedTemplateName(input, 'templateStatus');
      if (!checked) return;
      if (choice.shared) linkTemplates.own = undefined;
      storeOwnTemplate({name: checked.name, ...root.FlexTemplateChoice.trimmed(workingTemplate()), base: choice.base}, checked.clash);
    });

    // Overwrites the selected own template's subject and body with the working copy (trimmed), keeping its name, id
    // and base, stores it and reloads the editor from the stored text; the email follows as after an edit. No prompt.
    $('saveOwnTemplate').addEventListener('click', () => {
      const {own} = templateChoice();
      setOwnTemplates(root.FlexOwnTemplates.overwrite(preferences.ownTemplates, own.id, root.FlexTemplateChoice.trimmed(workingTemplate())));
      const stored = savePreferences();
      loadEditor();
      parametersChanged();
      showTemplateSaved(stored);
    });

    // Renames the selected own template to the name the user types (prefilled with the current one); its id and text
    // stay, and so does its base unless that is the template it replaces. The template is not reloaded, so unsaved
    // edits in the editor and the email stay; only the menu button, the base line and the base note follow.
    $('renameOwnTemplate').addEventListener('click', () => {
      const {own} = templateChoice(), input = window.prompt(t('Template name:'), own.name);
      if (input === null) return;
      const checked = checkedTemplateName(input, 'templateStatus', own.id);
      if (!checked) return;
      // A replaced template is removed and the templates based on it follow the renamed one (see FlexOwnTemplates.rename).
      setOwnTemplates(root.FlexOwnTemplates.rename(preferences.ownTemplates, own.id, checked.name, {replace: checked.clash}));
      const stored = savePreferences();
      showOwnTemplates();
      setPlainText('typeButtonText', checked.name);
      showBase();
      showTemplateSaved(stored);
    });

    // Deletes the selected own template once the user confirms; the question names it and, when other own templates
    // are based on it, lists them (menu order) as the ones that lose their link.
    $('deleteOwnTemplate').addEventListener('click', () => {
      const {own} = templateChoice(), dependents = root.FlexOwnTemplates.dependents(preferences.ownTemplates, own.id);
      const question = format(t('Delete the own template “{name}”?'), {name: own.name});
      const warning = dependentsWarning(t('It is the base template of: {names}. They keep their text but lose the link to it.'), dependents);
      if (!window.confirm(question + warning)) return;
      setOwnTemplates(root.FlexOwnTemplates.remove(preferences.ownTemplates, own.id));
      const stored = savePreferences();
      showOwnTemplates();
      // The deleted template's base is selected while it still exists, otherwise no template.
      const baseMenuKey = own.base && root.FlexOwnTemplates.baseMenuKey(own.base);
      $('type').value = root.FlexOwnTemplates.baseText(own, preferences.ownTemplates, builtins) ? baseMenuKey : '';
      typeMenu.sync();
      loadEditor();
      parametersChanged();
      showTemplateDeleted(stored);
    });

    // "Use base template text": at once, with no question, the selected own template and its recorded base text take
    // the base's current text (FlexOwnTemplates.takeBase), stored at once; the editor reloads and the email follows as
    // after an edit, so manual email edits stay.
    function useBaseText() {
      const {own} = templateChoice();
      setOwnTemplates(root.FlexOwnTemplates.takeBase(preferences.ownTemplates, own.id, builtins));
      const stored = savePreferences();
      loadEditor();
      parametersChanged();
      showTemplateSaved(stored);
    }
    $('useBaseText').addEventListener('click', useBaseText);

    // "Hide" in the base note: stores the base's current text as hidden (FlexOwnTemplates.hideBaseNote), so the note
    // stays away until the base changes again; the editor and the email stay as they are, and no status is shown.
    $('hideBaseNotice').addEventListener('click', () => {
      setOwnTemplates(root.FlexOwnTemplates.hideBaseNote(preferences.ownTemplates, templateChoice().own.id, builtins));
      savePreferences();
      showBase();
    });

    // The choices of the New template dialog's base select, in the current language: "Blank" (value ''), the built-in
    // templates as the type menu holds them (a group as an optgroup, an ungrouped one as an option, values the menu
    // keys), then the own templates in menu order under "My templates" (left out without own templates), names
    // untranslated.
    function baseOptions() {
      // An optgroup with the label that holds the options.
      const group = (label, options) => {
        const node = document.createElement('optgroup');
        node.label = label;
        node.append(...options);
        return node;
      };
      const own = root.FlexOwnTemplates.sorted(preferences.ownTemplates).map(template => new Option(template.name, root.FlexOwnTemplates.menuKey(template.id)));
      // builtinOptions, not builtins: that name is the dep with the built-in templates.
      const builtinOptions = typeTree.filter(node => node.id !== root.FlexOwnTemplates.groupId)
        .map(node => node.items ? group(t(node.label), node.items.map(leaf => new Option(t(leaf.label), leaf.key))) : new Option(t(node.label), node.key));
      return [new Option(t('Blank'), ''), ...builtinOptions, ...own.length ? [group(t('My templates'), own)] : []];
    }

    // Opens the New template dialog ("New template…" in the type menu) with an empty name, no status and the base
    // choices built for the current language and own templates, the current template (the menu's selected key)
    // preselected; Blank is preselected while no template is chosen (its key '' is the value of Blank) and for a share
    // link's own template, which is no base choice (it is not stored and carries no base).
    function openNewTemplate() {
      $('newTemplateName').value = '';
      setUiText('newTemplateStatus', '');
      $('newTemplateBase').replaceChildren(...baseOptions());
      $('newTemplateBase').value = templateChoice().shared ? '' : $('type').value;
      $('newTemplateDialog').showModal();
    }

    $('newTemplateCancel').addEventListener('click', () => $('newTemplateDialog').close());

    // Create in the New template dialog: under the name rules of checkedTemplateName (problems shown in the dialog,
    // which stays open, as it does when a replacement is declined) it stores the own template made from the chosen
    // base, selects it and opens it in the editor. A built-in base gives its shipped text, based on it by key; an own
    // one its stored text, based on it by id (see FlexTemplateChoice.resolve); Blank gives an empty subject and body
    // and no base.
    $('newTemplateForm').addEventListener('submit', event => {
      event.preventDefault();
      const checked = checkedTemplateName($('newTemplateName').value, 'newTemplateStatus');
      if (!checked) return;
      const key = $('newTemplateBase').value;
      const {base} = key ? root.FlexTemplateChoice.resolve(key, {linkTemplates: {}, linkOwn: undefined, ownTemplates: preferences.ownTemplates, builtins}) : {};
      $('newTemplateDialog').close();
      $('templateEditor').open = true;
      storeOwnTemplate({name: checked.name, subject: base?.subject ?? '', body: base?.body ?? '', base}, checked.clash);
    });

    // Whether the page holds unsaved edits of the stored own template: the editor's text while the template is
    // selected (also a text that fails the check), else the text a share link opened for it (linkTemplates.texts).
    function hasUnsavedEdits(own) {
      const key = root.FlexOwnTemplates.menuKey(own.id);
      const text = key === $('type').value ? editorText() : linkTemplates.texts[key];
      return Boolean(text) && root.FlexTemplateChoice.edited(text, own);
    }

    const exportDialog = root.FlexTemplateSetExportDialog.create({preferences, hasUnsavedEdits, t, format, setUiText, setPlainText});
    const importDialog = root.FlexTemplateSetImportDialog.create({preferences, setOwnTemplates, savePreferences, hasUnsavedEdits, workingTemplate,
      templateChoice, builtins, nameMaxLength, t, format, setUiText, setPlainText, showOwnTemplates, loadEditor, parametersChanged, showBase});
    // "Export…" in the editor opens the export dialog with only the selected own template ticked.
    $('exportOwnTemplate').addEventListener('click', () => exportDialog.open([templateChoice().own.id]));

    return {menuActions: {
      [root.FlexOwnTemplates.newKey]: openNewTemplate,
      [root.FlexOwnTemplates.importKey]: () => importDialog.open(),
      [root.FlexOwnTemplates.exportKey]: () => exportDialog.open(),
    }};
  }

  root.FlexOwnTemplateActions = {create};
})(window);
