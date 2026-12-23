// The templates opened from a share link: they apply to this page only and are never saved. create returns one empty
// object that holds them for the page (app.js passes it to the modules that read or change them). Pure data, no DOM.
(root => {
  'use strict';

  // Returns {texts, own, clear}. texts: the templates opened from a share link by type menu key. own: the sender's own
  // template of the link, {name, id, template} (id only when the link carried one), shown in the type menu under
  // FlexOwnTemplates.linkKey; undefined while the page has none. A link whose id names an own template stored on this
  // page does not set it (see link-opening.js). clear(): drops them all; texts stays the same object.
  function create() {
    const texts = {};
    return {
      texts,
      own: undefined,
      // Drops the texts and the own template.
      clear() {
        for (const key of Object.keys(texts)) delete texts[key];
        this.own = undefined;
      },
    };
  }

  root.FlexLinkTemplates = {create};
})(window);
