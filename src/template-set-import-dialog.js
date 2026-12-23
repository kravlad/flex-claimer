// The import dialog of template sets: its source step (a chosen or dropped file, or pasted text), the preview of the
// set with the driver's choices, and the summary of the import. Nothing is stored before "Import". create wires the
// handlers on the dialog's elements and returns {open}. The page's state and functions come in through deps (see
// own-template-actions.js, which creates the dialog):
//   preferences          the page's preferences object; its ownTemplates is read here
//   setOwnTemplates      the one write of the own templates
//   savePreferences()    stores the preferences; returns whether storage took the write
//   hasUnsavedEdits(own) whether the page holds unsaved edits of the stored own template
//   workingTemplate()    the editor's working copy ({subject, body})
//   templateChoice()     what the type menu's selected key stands for; own is the selected own template
//   builtins             the built-in templates by key: the base texts an imported base may name
//   nameMaxLength        the longest own template name
//   t, format, setUiText, setPlainText   the page's text functions
//   showOwnTemplates()   refreshes the "My templates" group of the type menu
//   loadEditor()         loads the active template into the editor
//   parametersChanged()  rebuilds the email, or marks it as pending while it holds manual edits
//   showBase()           refreshes the editor's base line and the base note
// t and setUiText are called under these names, so the UI text check (scripts/ui-strings.mjs) finds their literals.
// Template data comes from root.FlexTemplateSet, root.FlexTemplateSetImport and root.FlexOwnTemplates, and the
// preview rows from root.FlexTemplateSetImportRows, so their scripts load first.
(root => {
  'use strict';

  // Wires the dialog on the page's elements with the deps (see the header comment) and returns {open}. Call it once.
  function create({preferences, setOwnTemplates, savePreferences, hasUnsavedEdits, workingTemplate, templateChoice, builtins,
    nameMaxLength, t, format, setUiText, setPlainText, showOwnTemplates, loadEditor, parametersChanged, showBase}) {
    const $ = id => document.getElementById(id);
    const {element} = root.FlexDom;
    const rowViews = root.FlexTemplateSetImportRows.create({t, format, nameMaxLength});

    // The elements of the dialog that only some steps show, and those steps.
    const parts = {
      importSource: ['source'], importRead: ['source'], importPreview: ['preview'], importConfirm: ['preview'],
      importBack: ['preview'], importCancel: ['source', 'preview'], importSummary: ['summary'], importClose: ['summary'],
    };

    // Shows the elements of one step ('source', 'preview' or 'summary') and hides the others, from the top.
    function showStep(step) {
      for (const [id, steps] of Object.entries(parts)) $(id).hidden = !steps.includes(step);
      $('importDialog').scrollTop = 0;
    }

    // The rows of the latest preview and their views, set before anything of the preview can be used.
    let preview;

    // The views of the matching rows, those with a choice of what to do.
    const matching = () => preview.views.filter(view => view.choose);

    // Shows in the select for all matching rows the choice they share, or that they differ.
    function showSharedAction() {
      const actions = new Set(matching().map(view => view.action()));
      $('importAll').value = actions.size === 1 ? [...actions][0] : '';
    }

    // Sets what to do with every matching row to the choice for all.
    function chooseForAll() {
      const action = $('importAll').value;
      for (const view of matching()) view.choose(action);
      refresh();
    }

    // What the choices in the preview lead to (see FlexTemplateSetImport.check), shown after every change of them:
    // Import is disabled while it would import no row.
    function refresh() {
      const {rows, views} = preview;
      const results = root.FlexTemplateSetImport.check(rows, views.map(view => view.choice()), preferences.ownTemplates,
        {maxLength: nameMaxLength});
      // The own template open in the editor when it holds unsaved edits, which replacing it would drop.
      const {own} = templateChoice(), edited = own && hasUnsavedEdits(own) ? own.id : undefined;
      views.forEach((view, index) => view.show(results[index], edited !== undefined && results[index].target?.id === edited));
      $('importConfirm').disabled = !results.some(result => result.imported);
      showSharedAction();
    }

    // Shows the preview of the set in text; a text that is no set only shows an error.
    function showPreview(text) {
      setUiText('importError', '');
      const {problem, newer, entries} = root.FlexTemplateSet.read(text);
      if (problem) {
        setUiText('importError', 'This is not a template set. Choose another file or paste another text.');
        return;
      }
      const rows = root.FlexTemplateSetImport.match(entries, preferences.ownTemplates, {maxLength: nameMaxLength});
      preview = {rows, views: rows.map(rowViews.build)};
      $('importList').replaceChildren(...preview.views.map(view => view.node));
      $('importNewer').hidden = !newer;
      $('importEmpty').hidden = rows.length > 0;
      $('importAllField').hidden = matching().length < 2;
      refresh();
      showStep('preview');
    }

    // A click handler of the summary that leaves out the second click of a double click or double tap: the summary
    // appears under the finger that pressed Import, so that click was not meant for what it lands on.
    const meant = handler => event => {
      if (event.detail <= 1) handler();
    };

    // Closes the dialog and selects the own template with the id, as the type menu does; the selected one stays.
    function goTo(id) {
      $('importDialog').close();
      const key = root.FlexOwnTemplates.menuKey(id);
      if ($('type').value === key) return;
      $('type').value = key;
      $('type').dispatchEvent(new Event('change', {bubbles: true}));
    }

    // Shows the counts of what apply did and the names of the imported templates in menu order, each a button to it;
    // when storage refused the write (stored is false), also that they last only until the page is closed.
    function showSummary({added, replaced, skipped}, stored) {
      $('importUnsaved').hidden = stored;
      setPlainText('importCounts', format(t('Added: {added}. Replaced: {replaced}. Skipped: {skipped}.'),
        {added: added.length, replaced: replaced.length, skipped}));
      $('importedList').replaceChildren(...root.FlexOwnTemplates.sorted([...added, ...replaced]).map(({id, name}) => {
        const button = element('button', {type: 'button', class: 'btn small'}, name);
        button.addEventListener('click', meant(() => goTo(id)));
        return button;
      }));
      showStep('summary');
    }

    // Brings the editor and the email after an import that replaced the templates of the ids in replaced. The open
    // template, when replaced, is loaded again, and the email follows as after an edit where its text differs from
    // the working one; else only the base line and note may have changed.
    function followImport(replaced) {
      const {own} = templateChoice();
      if (!own || !replaced.some(({id}) => id === own.id)) {
        showBase();
        return;
      }
      const before = workingTemplate();
      loadEditor();
      const {subject, body} = workingTemplate();
      if (subject !== before.subject || body !== before.body) parametersChanged();
    }

    // Imports what the preview shows, stores it and shows the summary. It runs only while the preview shows, so
    // once per preview however fast the button is activated again.
    function importShown() {
      if ($('importPreview').hidden) return;
      const {rows, views} = preview;
      const result = root.FlexTemplateSetImport.apply(rows, views.map(view => view.choice()), preferences.ownTemplates,
        {maxLength: nameMaxLength, builtins, newId: root.FlexOwnTemplates.newId});
      setOwnTemplates(result.list);
      const stored = savePreferences();
      showOwnTemplates();
      followImport(result.replaced);
      showSummary(result, stored);
    }

    // The number of the latest read asked for: a file that finishes after a newer read, or after the dialog was
    // closed or opened again, is out of date.
    let latest = 0;

    // Shows the preview of the set in a chosen or dropped file; a file that cannot be read only shows an error.
    async function readFile(file) {
      const number = ++latest;
      let text;
      try {
        text = await file.text();
      } catch {
        text = null;
      }
      if (number !== latest || !$('importDialog').open) return;
      if (text === null) setUiText('importError', 'The file could not be read.');
      else showPreview(text);
    }

    // Reads the pasted text, which is then newer than any file still being read.
    function readPasted() {
      latest++;
      showPreview($('importText').value);
    }

    // Marks the dialog while a file is dragged over its source step, the one that reads a dropped file.
    function markDropTarget(marked) {
      $('importDialog').classList.toggle('drop-target', marked && !$('importSource').hidden);
    }

    // Lets the dialog take dragged files and stops the browser from opening a dropped one in place of the page, at
    // every step. A modal dialog's backdrop belongs to it, so this covers the whole window while it is open.
    function dragFile(event) {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      markDropTarget(true);
    }

    // Removes the mark once the dragged file leaves the dialog, not when it moves between the elements inside it.
    function dragLeave(event) {
      if (!$('importDialog').contains(event.relatedTarget)) markDropTarget(false);
    }

    // Reads a file dropped on the source step.
    function dropFile(event) {
      dragFile(event);
      markDropTarget(false);
      const [file] = event.dataTransfer.files;
      if (file && !$('importSource').hidden) readFile(file);
    }

    // Opens the dialog at its source step with nothing left from before. The file input needs no reset, as a
    // chosen file is taken out of it at once.
    function open() {
      latest++;
      $('importText').value = '';
      setUiText('importError', '');
      showStep('source');
      $('importDialog').showModal();
    }

    $('importRead').addEventListener('click', readPasted);
    // The input is emptied, so choosing the same file again reads it again.
    $('importFile').addEventListener('change', () => {
      const [file] = $('importFile').files;
      $('importFile').value = '';
      if (file) readFile(file);
    });
    for (const type of ['dragenter', 'dragover']) $('importDialog').addEventListener(type, dragFile);
    $('importDialog').addEventListener('dragleave', dragLeave);
    $('importDialog').addEventListener('drop', dropFile);
    // A select and a tick fire both events; the row's own change listener has run by then.
    for (const type of ['input', 'change']) $('importList').addEventListener(type, refresh);
    $('importAll').addEventListener('change', chooseForAll);
    $('importConfirm').addEventListener('click', importShown);
    $('importBack').addEventListener('click', () => showStep('source'));
    $('importCancel').addEventListener('click', () => $('importDialog').close());
    $('importClose').addEventListener('click', meant(() => $('importDialog').close()));

    return {open};
  }

  root.FlexTemplateSetImportDialog = {create};
})(window);
