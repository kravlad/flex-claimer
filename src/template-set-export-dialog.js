// The export dialog of template sets: the driver ticks own templates and downloads, shares or copies them as one
// template set. It only reads: the set is always made of the stored templates, never of unsaved edits, and nothing on
// the page or in storage changes. create wires the dialog's handlers and returns {open}, with these deps:
//   preferences          the page's preferences; its ownTemplates and saved name are read at call time
//   hasUnsavedEdits(own) whether the page holds unsaved edits of the stored own template
//   t(text)              translates a UI text to the current language
//   format(text, values) fills the {key} placeholders of a translated text
//   setUiText(id, source)  shows a UI text in an element, translated now and after a language change
//   setPlainText(id, text) shows a text in an element as given, never translated (it may hold template names)
// t and setUiText are called under these names, so the UI text check (scripts/ui-strings.mjs) finds their literals.
// Rows and notes are built in the language of the moment, which cannot change while the modal dialog is open.
// Elements are read from document at call time. The set, its file names and what to warn about come from
// root.FlexTemplateSet, the menu order from root.FlexOwnTemplates, root.FlexDom builds elements and
// root.FlexClipboard copies.
(root => {
  'use strict';

  // Wires the dialog on the page's elements with the deps above and returns {open}. Call it once.
  function create({preferences, hasUnsavedEdits, t, format, setUiText, setPlainText}) {
    const $ = id => document.getElementById(id);
    const {element} = root.FlexDom;

    // One row of the list: a checkbox labelled with the template's name, shown as typed, ticked when ticked is true.
    // A template with unsaved edits gets a note that they do not go into the set.
    function row(own, ticked) {
      const box = element('input', {type: 'checkbox', value: own.id});
      box.checked = ticked;
      const label = element('label', {class: 'template-tick'});
      label.append(box, element('span', {}, own.name));
      const node = element('div', {class: 'template-row'});
      node.append(label);
      if (hasUnsavedEdits(own)) node.append(element('p', {class: 'template-state'}, t('Unsaved edits: the saved text goes into the set.')));
      return node;
    }

    // The checkbox of the own template with the id.
    const box = id => $('exportList').querySelector(`input[value="${id}"]`);

    // The ids of the ticked templates.
    const tickedIds = () => new Set(Array.from($('exportList').querySelectorAll('input:checked'), input => input.value));

    // The note that the ticked template was made from the own template base, which is not ticked, with a button
    // that ticks it.
    function baseNote({template, base}) {
      const names = {template: template.name, base: base.name};
      const tick = element('button', {type: 'button', class: 'btn small'}, format(t('Tick “{base}”'), names));
      tick.addEventListener('click', () => {
        box(base.id).checked = true;
        showTicked();
      });
      const node = element('div', {class: 'notice'});
      node.append(element('p', {}, format(t('“{template}” was made from “{base}”, which is not ticked. The text of “{base}” is not in the set, and the link to it comes back only in a browser that has “{base}”.'), names)), tick);
      return node;
    }

    // The set of the ticked templates, made of the stored ones. The saved name is replaced only when the notice that
    // offers it is shown and ticked.
    function setText() {
      const replace = !$('exportNameNotice').hidden && $('exportReplaceName').checked;
      return root.FlexTemplateSet.make(preferences.ownTemplates, tickedIds(), {replaceName: replace ? preferences.name : undefined});
    }

    // The set as the text file the share menu takes; Chrome refuses .json files there.
    const setFile = () => new File([setText()], root.FlexTemplateSet.fileName(new Date(), 'txt'), {type: 'text/plain'});

    // Sends the set through the system share menu. A cancelled menu (AbortError) is not an error. While a call is
    // pending, further taps are ignored.
    let sharing = false;
    async function share() {
      if (sharing) return;
      sharing = true;
      setUiText('exportStatus', '');
      const sharedAt = changes;
      try {
        await navigator.share({files: [setFile()]});
        if (sharedAt === changes) setUiText('exportStatus', 'Template set shared.');
      } catch (error) {
        if (sharedAt === changes && error?.name !== 'AbortError') setUiText('exportStatus', 'Sharing is unavailable. Download the template set or copy it as text.');
      } finally {
        sharing = false;
      }
    }

    // Puts the set on the clipboard; when the browser refuses, offers it selected for copying by hand.
    async function copy() {
      setUiText('exportStatus', '');
      $('exportText').hidden = true;
      const text = setText(), copiedAt = changes, copied = await root.FlexClipboard.writeText(text);
      if (copiedAt !== changes) return;
      if (copied) return setUiText('exportStatus', 'Template set copied.');
      $('exportText').value = text;
      $('exportText').hidden = false;
      $('exportText').focus();
      $('exportText').select();
      setUiText('exportStatus', 'The text is selected. Copy it using the menu or Ctrl/Cmd+C.');
    }

    // Saves the set as a .json file. The object URL lives for a while after the click, as a browser may ask the driver
    // before it reads the file.
    function download() {
      const url = URL.createObjectURL(new Blob([setText()], {type: 'application/json'}));
      element('a', {href: url, download: root.FlexTemplateSet.fileName(new Date(), 'json')}).click();
      setTimeout(() => URL.revokeObjectURL(url), 40000);
      setUiText('exportStatus', 'The download of the template set has started.');
    }

    // Counts the changes of the ticks and of the name choice, each open included, so the status of an action started
    // before a change is dropped.
    let changes = 0;

    // Shows what follows from the current ticks and takes back what the last action showed; called on every change of
    // the ticks and of the name choice.
    function showTicked() {
      changes++;
      $('exportText').hidden = true;
      const ids = tickedIds();
      for (const id of ['exportDownload', 'exportShare', 'exportCopy']) $(id).disabled = !ids.size;
      // Without stored templates there is nothing to tick, so only the empty state is shown.
      setUiText('exportStatus', ids.size || !preferences.ownTemplates.length ? '' : 'Tick at least one template.');
      $('exportBases').replaceChildren(...root.FlexTemplateSet.missingBases(preferences.ownTemplates, ids).map(baseNote));
      const named = root.FlexTemplateSet.namedTemplates(preferences.ownTemplates, ids, preferences.name);
      $('exportNameNotice').hidden = !named.length;
      setPlainText('exportNameText', format(t('Your saved name appears in: {names}.'), {names: named.map(own => own.name).join(', ')}));
    }

    // Opens the dialog with the stored own templates in menu order: all ticked, or only those whose id is in only.
    function open(only) {
      const templates = root.FlexOwnTemplates.sorted(preferences.ownTemplates);
      $('exportList').replaceChildren(...templates.map(own => row(own, only?.includes(own.id) ?? true)));
      $('exportReplaceName').checked = false;
      $('exportEmpty').hidden = templates.length > 0;
      for (const id of ['exportContent', 'exportDownload', 'exportCopy']) $(id).hidden = !templates.length;
      showTicked();
      // Shown only where the browser confirms that it can share such a file.
      $('exportShare').hidden = !(templates.length && navigator.canShare?.({files: [setFile()]}));
      $('exportDialog').showModal();
    }

    $('exportList').addEventListener('change', showTicked);
    $('exportReplaceName').addEventListener('change', showTicked);
    $('exportDownload').addEventListener('click', download);
    $('exportShare').addEventListener('click', share);
    $('exportCopy').addEventListener('click', copy);
    $('exportClose').addEventListener('click', () => $('exportDialog').close());

    return {open};
  }

  root.FlexTemplateSetExportDialog = {create};
})(window);
