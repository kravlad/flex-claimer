// The fields of the form: the standard inputs of the block (date, start, end, station, name, details), one text
// input for each custom variable of the template, and which fields were edited, so that template defaults do not
// replace their values. create wires the handlers of the inputs on the page's elements and returns the functions
// the page (app.js) shows, reads, restores and checks the fields with. What the fields need from the page comes in
// through deps:
//   savedName()                   the name saved in this browser, or ''; a saved name fills the name input and
//                                 counts as edited from the start
//   onEdit()                      called after the driver edits a field
//   t(text)                       the text in the page's language
//   setUiText(id, source)         shows a UI text in an element, translated now and after a language change
// t and setUiText are called under these names, so the UI text check (scripts/ui-strings.mjs) finds their literals.
// Elements are read from document at call time, and nothing touches the DOM at load. Needs templating.js.
(root => {
  'use strict';

  // The keys of the standard fields; each is also the id of its input.
  const fieldIds = ['date', 'start', 'end', 'station', 'name', 'details'];

  // Wires the fields with deps (see the header comment) and returns {show, values, isEdited, edited, entered,
  // restore, checkRequired, reset}. Call it once, after the form's elements exist; the fields are laid out by show().
  function create({savedName, onEdit, t, setUiText}) {
    const $ = id => document.getElementById(id);
    // The inputs by key: the standard ones, then the custom ones in the order they were made.
    const fieldInputs = new Map(fieldIds.map(id => [id, $(id)]));
    // The keys of the fields edited by the driver or set by a share link, in the order they were first edited; a saved
    // name is among them from the start (see reset).
    const editedFields = new Set();
    // Whether the driver typed in the name input on this page; editedFields holds a saved name from the start.
    let nameTyped = false;

    // The input listener of every field: marks it edited, drops its validity message and tells the page.
    function fieldChanged(event) {
      const key = event.target.dataset.fieldKey || event.target.id;
      editedFields.add(key);
      if (key === 'name') nameTyped = true;
      event.target.setCustomValidity('');
      onEdit();
    }

    // Makes the labelled text input of a custom variable at the end of #customFields.
    function addCustomField(key) {
      const field = document.createElement('div');
      field.className = 'field custom-field';
      const input = document.createElement('input');
      input.type = 'text';
      input.id = `customFieldInput-${key}`;
      input.autocomplete = 'off';
      input.dataset.fieldKey = key;
      const label = document.createElement('label');
      label.htmlFor = input.id;
      label.append(document.createTextNode(key + ' '));
      const requirement = document.createElement('span');
      requirement.className = 'optional';
      requirement.id = `customFieldRequirement-${key}`;
      label.append(requirement);
      field.append(label, input);
      $('customFields').append(field);
      input.addEventListener('input', fieldChanged);
      fieldInputs.set(key, input);
    }

    // Lays the fields out for the template (its subject and body): shows the referenced ones, the custom ones in the
    // template's order, marks the required ones and fills the unedited visible ones with the template's defaults.
    function show(template) {
      const rules = root.FlexTemplating.fields(template.subject, template.body);
      const activeFields = new Set(rules.visible);
      const requiredFields = new Set(rules.required);
      const customFields = rules.visible.filter(key => !fieldIds.includes(key));
      for (const key of customFields) {
        if (!fieldInputs.has(key)) addCustomField(key);
        $('customFields').append(fieldInputs.get(key).closest('.field'));
      }
      $('customFields').hidden = !customFields.length;
      for (const [key, input] of fieldInputs) {
        const visible = activeFields.has(key);
        input.closest('.field').hidden = !visible;
        input.disabled = !visible;
        input.required = visible && requiredFields.has(key);
        if (visible && !editedFields.has(key)) input.value = rules.defaults[key] ?? '';
        input.setCustomValidity('');
        const requirementId = fieldIds.includes(key) ? `${key}Requirement` : `customFieldRequirement-${key}`;
        setUiText(requirementId, input.required ? '· required' : '· optional');
      }
      const timeRow = $('start').closest('.row');
      timeRow.hidden = !activeFields.has('start') && !activeFields.has('end');
      timeRow.classList.toggle('single-field', activeFields.has('start') !== activeFields.has('end'));
    }

    // The raw values of the field inputs by key, as FlexEmailModel.emailModel takes them.
    function values() {
      return Object.fromEntries([...fieldInputs].map(([key, input]) => [key, input.value]));
    }

    // Whether the field was edited.
    function isEdited(key) {
      return editedFields.has(key);
    }

    // The edited fields as key → current value, in the order they were edited, without the name: what a share link
    // carries, as the sender's name never travels.
    function edited() {
      const keys = [...editedFields].filter(key => key !== 'name');
      return Object.fromEntries(keys.map(key => [key, fieldInputs.get(key).value]));
    }

    // Whether the driver or a share link entered a value: an edited field is not empty (after trim). The name counts
    // only when it was typed on this page, not when it was filled from this browser.
    function entered() {
      return [...editedFields].some(key => (key !== 'name' || nameTyped) && fieldInputs.get(key).value.trim());
    }

    // Sets a field of a share link: makes the custom input if there is none and marks the field edited.
    function restore(key, value) {
      if (!fieldInputs.has(key)) addCustomField(key);
      editedFields.add(key);
      fieldInputs.get(key).value = value;
    }

    // Gives each required input that is empty (after trim) its validity message and clears it from the others, for
    // the form's reportValidity().
    function checkRequired() {
      for (const input of fieldInputs.values()) {
        input.setCustomValidity(input.required && !input.value.trim() ? t('Fill in this required field.') : '');
      }
    }

    // Puts the fields in their initial state: no value and no edited mark but the saved name, and no custom inputs.
    // The layout stays until the next show().
    function reset() {
      for (const [key, input] of fieldInputs) {
        input.value = '';
        if (fieldIds.includes(key)) continue;
        input.closest('.field').remove();
        fieldInputs.delete(key);
      }
      $('name').value = savedName();
      editedFields.clear();
      if (savedName()) editedFields.add('name');
      nameTyped = false;
    }

    reset();
    for (const id of fieldIds) $(id).addEventListener('input', fieldChanged);

    return {show, values, isEdited, edited, entered, restore, checkRequired, reset};
  }

  root.FlexBlockFields = {create};
})(window);
