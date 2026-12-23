// The preview rows of the import dialog of template sets: one element per row of FlexTemplateSetImport.match, with
// the driver's controls and the notes at them. create takes the page's t and format, through which every text passes,
// and the longest own template name; names and texts of templates show as typed. dom.js loads first.
(root => {
  'use strict';

  const {element} = root.FlexDom;

  // Returns {build}, which makes the view of a row with the deps (see the header comment).
  function create({t, format, nameMaxLength}) {
    // What the state line of a row says about its template.
    function stateText({state, mine}) {
      if (state === 'new') return t('New');
      if (state === 'there') return t('Already there');
      if (state === 'match') return format(t('Matches your template “{name}”'), {name: mine.name});
      return t('Damaged: it cannot be imported.');
    }

    // The subject and body of an entry, folded away and shown as plain text.
    function texts({subject, body}) {
      const node = element('details');
      node.append(element('summary', {}, t('Show text')), element('p', {class: 'hint'}, t('Subject')),
        element('p', {class: 'template-text'}, subject), element('p', {class: 'hint'}, t('Email body')),
        element('p', {class: 'template-text'}, body));
      return node;
    }

    // A labelled control of a row: the label, then the control with the id.
    function field(label, control) {
      const node = element('div', {class: 'field'});
      node.append(element('label', {for: control.id}, label), control);
      return node;
    }

    // The select of what to do with a matching template, Keep both first and so the default.
    function actionSelect(index) {
      const select = element('select', {id: `importAction${index}`});
      select.append(new Option(t('Keep both'), 'both'), new Option(t('Replace'), 'replace'), new Option(t('Skip'), 'skip'));
      return select;
    }

    // Why a row cannot be imported, by the problem of FlexTemplateSetImport.check.
    function problemText(problem, {mine}) {
      if (problem === 'empty') return t('Enter a template name.');
      if (problem === 'tooLong') return format(t('The template name can be at most {max} characters long.'), {max: nameMaxLength});
      if (problem === 'taken') return t('Another template has this name. Change the name to import this one.');
      return format(t('Another row already replaces “{name}”. Choose something else here.'), {name: mine.name});
    }

    // The name of the template a row makes: {node, input, typed(), show(action), reveal()}. The field holds the name
    // suggested for the action until the driver types one, which typed returns while the field shows (else
    // undefined); names are kept per action, as a name for a copy is none for the replaced template. A replacing row
    // asks for no name until reveal, for a name it cannot take as it is, and then keeps the field, so it does not
    // vanish as the driver types. Its label names the row's template (element nameId).
    function nameField({entry, state, copyName}, index, nameId) {
      const input = element('input', {id: `importNewName${index}`, autocomplete: 'off',
        'aria-labelledby': `importNewNameLabel${index} ${nameId}`});
      const node = field(t('Name'), input);
      node.firstChild.id = `importNewNameLabel${index}`;
      const typed = {};
      let action = 'both', revealed = false;
      // Whether the field shows: for a new template and a copy, and for a replaced one once revealed.
      const place = () => {
        node.hidden = state === 'match' && action !== 'both' && !(action === 'replace' && revealed);
      };
      input.addEventListener('input', () => { typed[action] = input.value; });
      return {
        node, input,
        typed: () => node.hidden ? undefined : typed[action],
        reveal() {
          revealed = true;
          place();
        },
        show(next) {
          action = next;
          input.value = typed[action] ?? (state === 'match' && action === 'both' ? copyName : entry.name);
          place();
        },
      };
    }

    // Shows why a row cannot be imported (problem) at the field that solves it, the select for a template replaced
    // twice and the name field else, or, when its replacing drops unsaved edits (dropsEdits, never with a problem),
    // that warning at the select. error and warning are the row's elements for the texts.
    function showNotes(row, {problem, dropsEdits}, {select, name, error, warning}) {
      for (const control of [select, name?.input]) {
        control?.removeAttribute('aria-invalid');
        control?.removeAttribute('aria-describedby');
      }
      error.remove();
      warning.remove();
      if (dropsEdits) {
        select.setAttribute('aria-describedby', warning.id);
        select.parentNode.append(warning);
      }
      if (!problem) return;
      if (problem !== 'replacedTwice') name.reveal();
      const control = problem === 'replacedTwice' ? select : name.input;
      control.setAttribute('aria-invalid', 'true');
      control.setAttribute('aria-describedby', error.id);
      error.textContent = problemText(problem, row);
      control.parentNode.append(error);
    }

    // The view of one row of match: {node, choice(), show(result, dropsEdits), action()?, choose?(action)}. node
    // holds the tick with the name, the state, the controls and the texts; a row that cannot be imported (already
    // there or damaged) has no tick to set, and a damaged one no texts. choice is what the driver chose, as
    // FlexTemplateSetImport.check takes it, and show takes what check says about the row and whether importing it
    // drops unsaved edits. Only a matching row has action and choose, which read and set what to do with it.
    function build(row, index) {
      const {entry, state} = row, importable = state === 'new' || state === 'match';
      const node = element('div', {class: 'template-row'});
      const tick = element('input', {type: 'checkbox', id: `importTick${index}`});
      tick.checked = importable;
      tick.disabled = !importable;
      const label = element('label', {class: 'template-tick'});
      const nameId = `importRowName${index}`;
      label.append(tick, element('span', {id: nameId}, entry.name ?? t('Damaged template')));
      node.append(label, element('p', {class: 'template-state'}, stateText(row)));
      const select = state === 'match' ? actionSelect(index) : undefined;
      if (select) node.append(field(format(t('What to do with “{name}”'), {name: row.mine.name}), select));
      const name = importable ? nameField(row, index, nameId) : undefined;
      if (name) {
        name.show('both');
        node.append(name.node);
        select?.addEventListener('change', () => name.show(select.value));
      }
      // Sets what to do with a matching row, as picking it in the select does.
      const choose = action => {
        select.value = action;
        name.show(action);
      };
      if (state !== 'damaged') node.append(texts(entry));
      const error = element('p', {class: 'error', id: `importProblem${index}`});
      const warning = element('p', {class: 'notice', id: `importWarning${index}`}, t('Replacing drops your unsaved edits of this template.'));
      return {node, choice: () => ({ticked: tick.checked, action: select?.value ?? 'both', name: name?.typed()}),
        show: ({problem}, dropsEdits) => showNotes(row, {problem, dropsEdits}, {select, name, error, warning}),
        ...(select && {action: () => select.value, choose})};
    }

    return {build};
  }

  root.FlexTemplateSetImportRows = {create};
})(window);
