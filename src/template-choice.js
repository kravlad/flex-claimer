// Template choice: the template text ({subject, body}) the page edits, and which template a type menu key stands
// for. Pure data in and out, no DOM; own template keys come from root.FlexOwnTemplates at call time, so
// own-templates.js loads first.
(root => {
  'use strict';

  // A template text: the subject and body pair the editor, the email and the share link work with, without the
  // name, id or base an own template carries.
  function text(subject, body) {
    return {subject, body};
  }

  // A new template text with the subject and body trimmed, as a template is saved.
  function trimmed({subject, body}) {
    return text(subject.trim(), body.trim());
  }

  // Whether two template texts have the same subject and body, whatever else either object carries.
  function same(a, b) {
    return a.subject === b.subject && a.body === b.body;
  }

  // What a type menu key stands for, from the share link's templates by key (linkTemplates), the own templates
  // (ownTemplates) and the built-in templates by key (builtins): {template, own, builtin, base}. own is the own
  // template of the key and builtin the built-in one (each undefined otherwise). template is the text the editor
  // starts from: the share link's template of the key, else the own template, else the built-in one. base is the
  // text a template saved from this choice is based on: an own template's stored text under its id, else the
  // built-in type's shipped text under its key, also when a share link changed it. A key that only a share link
  // template stands for (an own template of the sender, which carries no base) has neither, and no base.
  function resolve(key, {linkTemplates, ownTemplates, builtins}) {
    const own = ownTemplates.find(template => root.FlexOwnTemplates.menuKey(template.id) === key);
    const builtin = own ? undefined : builtins[key], source = linkTemplates[key] || own || builtin;
    const base = own ? {id: own.id, subject: own.subject, body: own.body} : builtin && {key, subject: builtin.subject, body: builtin.body};
    return {template: text(source.subject, source.body), own, builtin, base};
  }

  root.FlexTemplateChoice = {text, trimmed, same, resolve};
})(window);
