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

  root.FlexDom = {element};
})(window);
