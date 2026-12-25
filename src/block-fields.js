// The fields of the form: the standard inputs of the block (date, start, end, station, name, details), one field
// for each custom variable of the template (a text input, or a checkbox where the template declares one), and which
// fields were edited, so that template defaults do not replace their values. create wires the handlers of the inputs
// on the page's elements and returns the functions the page (app.js) shows, reads, restores and checks the fields
// with. What the fields need from the page comes in through deps:
//   savedName()                   the name saved in this browser, or ''; a saved name fills the name input and
//                                 counts as edited from the start
//   onEdit()                      called after the driver edits a field
//   t(text)                       the text in the page's language
//   setUiText(id, source)         shows a UI text in an element, translated now and after a language change
//   setPlainText(id, text)        shows a text in an element as written, also after a language change
// t and setUiText are called under these names, so the UI text check (scripts/ui-strings.mjs) finds their literals.
// Elements are read from document at call time, and nothing touches the DOM at load. Needs dom.js and templating.js.
(root => {
  'use strict';

  // The keys of the standard fields; each is also the id of its input.
  const fieldIds = ['date', 'start', 'end', 'station', 'name', 'details'];
  // The messages of an unfilled any: group (see checkRequired): reason for a group with both a checkbox and the details,
  // fields for any other. The build reads the table to check their translations.
  const texts = {reason: 'Tick a reason or fill in the details.', fields: 'Fill in at least one of these fields.'};

  // Wires the fields with deps (see the header comment) and returns {show, values, isEdited, edited, entered,
  // restore, checkRequired, reset}. Call it once, after the form's elements exist; the fields are laid out by show().
  function create({savedName, onEdit, t, setUiText, setPlainText}) {
    // The element with the id.
    const $ = id => document.getElementById(id);
    // Taken here, not at load: the build loads this script without dom.js, to read its texts.
    const {element} = root.FlexDom;
    // The inputs by key: the standard ones, then the custom ones in the order they were made.
    const fieldInputs = new Map(fieldIds.map(id => [id, $(id)]));
    // The keys of the fields edited by the driver or set by a share link, in the order they were first edited; a saved
    // name is among them from the start (see reset).
    const editedFields = new Set();
    // The custom keys a share link restored that no template has placed yet: only their text inputs may hold a tick.
    // Once a template places a field as text, its value is text.
    const linkKeys = new Set();
    // The template of the last show(), whose field rules layout() applies.
    let shownTemplate;
    // The input that checkRequired() last gave the group message, if it did.
    let groupInput;

    // The input listener of every field: marks it edited, drops its validity message and the group message, which an
    // edit of any field may answer and which would block the form's own submit, and tells the page. A toggled
    // checkbox first lays the fields out again, so that a default, such as the minutes of a delay, is in its input
    // before the page reads the values.
    function fieldChanged(event) {
      const key = event.target.dataset.fieldKey || event.target.id;
      editedFields.add(key);
      event.target.setCustomValidity('');
      groupInput?.setCustomValidity('');
      if (kindOf(event.target).relayouts) layout();
      onEdit();
    }

    // The parts of a text field of a custom variable: its label, with the name and the "required/optional" marker,
    // and its input.
    function textParts(key, input) {
      input.autocomplete = 'off';
      const label = element('label', {for: input.id}, key + ' ');
      label.append(element('span', {class: 'optional', id: `customFieldRequirement-${key}`}));
      return [label, input];
    }

    // The parts of a checkbox of a custom variable: the input inside its label, whose text show() fills. It has no
    // "required/optional" marker.
    function checkboxParts(key, input) {
      const label = element('label', {class: 'template-tick'});
      label.append(input, element('span', {id: `customFieldLabel-${key}`}));
      return [label];
    }

    // What differs between the two kinds of field, by kind, which is also the input type of a custom field:
    //   parts(key, input)    the elements inside the field of a custom variable
    //   read(input)          the raw value: the text of a text input; FlexTemplating.ticked for a ticked checkbox and
    //                        '' for an unticked one
    //   write(input, value)  puts a raw value into the input; a checkbox is ticked only for exactly
    //                        FlexTemplating.ticked
    //   marked               whether the field has a "required/optional" marker
    //   relayouts            whether a change of the field lays the fields out again
    const kinds = {
      text: {
        parts: textParts, marked: true, relayouts: false,
        read: input => input.value,
        write: (input, value) => { input.value = value; },
      },
      checkbox: {
        parts: checkboxParts, marked: false, relayouts: true,
        read: input => input.checked ? root.FlexTemplating.ticked : '',
        write: (input, value) => { input.checked = value === root.FlexTemplating.ticked; },
      },
    };
    // The kind of an input: every input that is not a checkbox is a text one.
    const kindOf = input => kinds[input.type === 'checkbox' ? 'checkbox' : 'text'];
    // The raw value an input holds.
    const valueOf = input => kindOf(input).read(input);
    // Puts a raw value into an input.
    const setValue = (input, value) => kindOf(input).write(input, value);

    // Makes the field of a custom variable, of the given kind, at the end of #customFields.
    function addCustomField(key, kind = 'text') {
      const field = element('div', {class: 'field custom-field'});
      const input = element('input', {type: kind, id: `customFieldInput-${key}`, 'data-field-key': key});
      field.append(...kinds[kind].parts(key, input));
      $('customFields').append(field);
      input.addEventListener('input', fieldChanged);
      fieldInputs.set(key, input);
    }

    // Replaces a custom field whose kind the template changed (text ↔ checkbox). Only a ticked value of a share link
    // that no template has placed yet (fromLink) is carried over, into a checkbox; in every other case, also for the
    // same text typed by the driver, the new input starts empty and counts as not edited. place() puts it in its place.
    function changeKind(input, kind, fromLink) {
      const key = input.dataset.fieldKey;
      const ticked = kind === 'checkbox' && fromLink && input.value === root.FlexTemplating.ticked;
      input.closest('.field').remove();
      addCustomField(key, kind);
      if (ticked) setValue(fieldInputs.get(key), root.FlexTemplating.ticked);
      else editedFields.delete(key);
    }

    // Puts the custom fields of the template into its order, making the missing ones and those of another kind, and
    // names the checkboxes.
    function place({visible, checkboxes}) {
      for (const key of visible.filter(key => !fieldIds.includes(key))) {
        const checkbox = key in checkboxes, kind = checkbox ? 'checkbox' : 'text';
        const input = fieldInputs.get(key), fromLink = linkKeys.delete(key);
        if (!input) addCustomField(key, kind);
        else if (kindOf(input) !== kinds[kind]) changeKind(input, kind, fromLink);
        $('customFields').append(fieldInputs.get(key).closest('.field'));
        if (checkbox && checkboxes[key]) setUiText(`customFieldLabel-${key}`, checkboxes[key]);
        else if (checkbox) setPlainText(`customFieldLabel-${key}`, key);
      }
    }

    // Applies the field rules of the shown template for the ticked checkboxes (FlexTemplating.shownFields) to the
    // inputs: shows and enables the fields they let through, marks the required ones, fills the unedited visible ones
    // with the template's defaults and shows #customFields and the time row only with a field in them. A hidden input
    // keeps its value. It moves no element, so a toggled checkbox keeps the focus.
    function layout() {
      const rules = root.FlexTemplating.shownFields(shownTemplate, values());
      const activeFields = new Set(rules.visible);
      const requiredFields = new Set(rules.required);
      $('customFields').hidden = !rules.visible.some(key => !fieldIds.includes(key));
      for (const [key, input] of fieldInputs) {
        const visible = activeFields.has(key);
        input.closest('.field').hidden = !visible;
        input.disabled = !visible;
        input.required = visible && requiredFields.has(key);
        if (visible && !editedFields.has(key)) setValue(input, rules.defaults[key] ?? '');
        input.setCustomValidity('');
        if (!kindOf(input).marked) continue;
        const requirementId = fieldIds.includes(key) ? `${key}Requirement` : `customFieldRequirement-${key}`;
        setUiText(requirementId, input.required ? '· required' : '· optional');
      }
      const timeRow = $('start').closest('.row');
      timeRow.hidden = !activeFields.has('start') && !activeFields.has('end');
      timeRow.classList.toggle('single-field', activeFields.has('start') !== activeFields.has('end'));
    }

    // Lays the fields out for the template (its subject and body): shows the referenced ones, the custom ones in the
    // template's order, as far as the ticked checkboxes let them through (see layout).
    function show(template) {
      shownTemplate = template;
      place(root.FlexTemplating.fields(template.subject, template.body));
      layout();
    }

    // The raw values of the field inputs by key, as FlexEmailModel.emailModel takes them.
    function values() {
      return Object.fromEntries([...fieldInputs].map(([key, input]) => [key, valueOf(input)]));
    }

    // Whether the field was edited.
    function isEdited(key) {
      return editedFields.has(key);
    }

    // The edited fields as key → current value, in the order they were edited, without the name: what a share link
    // carries, as the sender's name never travels. textValue rewrites the values of text fields; the value of a
    // checkbox, also a link's tick that no template has placed yet, is not text and stays as it is.
    function edited(textValue = text => text) {
      const keys = [...editedFields].filter(key => key !== 'name');
      return Object.fromEntries(keys.map(key => {
        const input = fieldInputs.get(key), value = valueOf(input);
        const tick = kindOf(input) === kinds.checkbox || (linkKeys.has(key) && value === root.FlexTemplating.ticked);
        return [key, tick ? value : textValue(value)];
      }));
    }

    // Whether the driver or a share link entered a value: an edited field is not empty (after trim). The name does not
    // count, as the browser keeps a typed one and reset fills it in again.
    function entered() {
      return Object.values(edited()).some(value => value.trim() !== '');
    }

    // Sets a field of a share link: makes the custom input if there is none, marks the field edited and notes a custom
    // one in linkKeys.
    function restore(key, value) {
      if (!fieldInputs.has(key)) addCustomField(key);
      editedFields.add(key);
      if (!fieldIds.includes(key)) linkKeys.add(key);
      setValue(fieldInputs.get(key), value);
    }

    // Gives each required input that is empty (after trim) its validity message and clears it from the others, for
    // the form's reportValidity(). While none of the any: fields of the shown template is filled in, the first of them
    // gets the group message (a required one keeps its own). Returns the English source of the group message, or ''.
    function checkRequired() {
      for (const input of fieldInputs.values()) {
        input.setCustomValidity(input.required && !valueOf(input).trim() ? t('Fill in this required field.') : '');
      }
      const rules = root.FlexTemplating.shownFields(shownTemplate, values());
      groupInput = undefined;
      if (!root.FlexTemplating.unfilledGroup(rules, values())) return '';
      const reasons = rules.any.includes('details') && rules.any.some(key => key in rules.checkboxes);
      const message = reasons ? texts.reason : texts.fields;
      const first = fieldInputs.get(rules.any[0]);
      if (!first.required) {
        first.setCustomValidity(t(message));
        groupInput = first;
      }
      return message;
    }

    // Puts the fields in their initial state: no value and no edited mark but the saved name, and no custom inputs.
    // The layout stays until the next show().
    function reset() {
      for (const [key, input] of fieldInputs) {
        setValue(input, '');
        if (fieldIds.includes(key)) continue;
        input.closest('.field').remove();
        fieldInputs.delete(key);
      }
      $('name').value = savedName();
      editedFields.clear();
      linkKeys.clear();
      if (savedName()) editedFields.add('name');
    }

    reset();
    for (const id of fieldIds) $(id).addEventListener('input', fieldChanged);

    return {show, values, isEdited, edited, entered, restore, checkRequired, reset};
  }

  root.FlexBlockFields = {create, texts};
})(window);
