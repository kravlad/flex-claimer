// Small DOM helpers shared by the page scripts. Load before the scripts that use them.
(root => {
  'use strict';

  // Creates a <tag> element with the given attributes and, when `text` is given, that text content.
  function element(tag, attributes = {}, text) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Creates the row of a template with a checkbox: a div.template-row holding a label with the checkbox `box` and a
  // span with the template's name, given the attributes nameAttributes. The caller appends the rest of the row.
  function tickRow(box, name, nameAttributes = {}) {
    const label = element('label', {class: 'template-tick'});
    label.append(box, element('span', nameAttributes, name));
    const node = element('div', {class: 'template-row'});
    node.append(label);
    return node;
  }

  root.FlexDom = {element, tickRow};
})(window);
