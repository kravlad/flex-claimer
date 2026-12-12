// Own templates: the email templates the user saves under a name of their own, kept in the stored preferences
// as plain data. The module reads them back from storage, checks names, sorts them and builds the updated list
// on saving. Pure data in and out; every web API is read from root at call time so tests can withhold it.
// Template checks come from root.FlexTemplating, so templating.js loads first.
(root => {
  'use strict';

  // The type menu key of an own template; built-in issue type keys never contain ':', so keys cannot clash.
  function menuKey(id) {
    return `own:${id}`;
  }

  // A new own template id: 16 lowercase hex chars from 8 random bytes, so ids of templates made on different
  // pages or devices do not collide.
  function newId() {
    const bytes = root.crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  // Compares names as the user reads them: case is ignored, accents are not ("Late" = "late", "Cafe" ≠ "Café").
  function compareNames(a, b) {
    return a.localeCompare(b, undefined, {sensitivity: 'accent'});
  }

  // Whether two own template names count as the same name, so one of them must not be kept or saved beside the other.
  function sameName(a, b) {
    return compareNames(a, b) === 0;
  }

  // A new list of the templates in menu order: by name, compared as sameName does; Array.prototype.sort is stable,
  // so templates whose names compare equal keep their stored order.
  function sorted(list) {
    return [...list].sort((a, b) => compareNames(a.name, b.name));
  }

  // Whether a value is a string, the only type a stored text field may have.
  const isString = value => typeof value === 'string';

  // Whether a value is a string with more than whitespace in it.
  const filled = value => isString(value) && value.trim() !== '';

  // Whether a stored item can be an own template on its own: an object with an id as newId makes, a name,
  // and a subject and body that pass the page's template check, so a kept template can always fill the email.
  function validEntry(item) {
    return typeof item === 'object' && item !== null && isString(item.id) && /^[0-9a-f]{16}$/.test(item.id) &&
      filled(item.name) && filled(item.subject) && filled(item.body) && !root.FlexTemplating.check(item.subject, item.body);
  }

  // A stored base as plain data, or null when it is malformed or names a template that does not exist: a built-in
  // key of builtins, or the id of another kept own template than selfId (ids). The template's text stays usable
  // without it.
  function readBase(base, builtins, ids, selfId) {
    if (typeof base !== 'object' || base === null || !isString(base.subject) || !isString(base.body)) return null;
    if (isString(base.key) && Object.hasOwn(builtins, base.key)) return {key: base.key, subject: base.subject, body: base.body};
    if (ids.has(base.id) && base.id !== selfId) return {id: base.id, subject: base.subject, body: base.body};
    return null;
  }

  // Reads the own templates from the stored preferences value (ownTemplates); builtins are the built-in templates
  // by issue type key. Storage may hold anything, so a value that is not a list reads as no own templates, and an
  // entry that is not validEntry, or repeats the id or the name (sameName) of an entry kept before it, is dropped.
  // Kept entries are plain data {id, name (trimmed), subject, body, base?}; a base that readBase rejects is dropped
  // and its template kept. Names longer than the configured maximum are kept: the limit applies to saving.
  function parse(value, builtins) {
    if (!Array.isArray(value)) return [];
    const kept = [], storedBases = new Map();
    for (const item of value) {
      if (!validEntry(item)) continue;
      const name = item.name.trim();
      // Of entries sharing an id or a name, the first one kept wins.
      if (kept.some(other => other.id === item.id || sameName(other.name, name))) continue;
      kept.push({id: item.id, name, subject: item.subject, body: item.body});
      storedBases.set(item.id, item.base);
    }
    // Bases are read once every kept template is known, as a base may name an own template stored after it.
    const ids = new Set(storedBases.keys());
    return kept.map(template => {
      const base = readBase(storedBases.get(template.id), builtins, ids, template.id);
      return base ? {...template, base} : template;
    });
  }

  // The number of characters in text as the user sees them (grapheme clusters): an emoji, a joined emoji sequence
  // or a letter with combining accents counts as one.
  function characterCount(text) {
    let count = 0;
    for (const _ of new Intl.Segmenter(undefined, {granularity: 'grapheme'}).segment(text)) count++;
    return count;
  }

  // Checks a name the user typed for an own template against the saved list: {name} (trimmed) when it can be saved,
  // {problem: 'empty'} or {problem: 'tooLong'} (longer than maxLength characters, counted as characterCount does)
  // when it cannot, or {name, clash} with the saved template of the same name (sameName) the user may replace.
  // The template exceptId is the one being saved, so its own name is no clash. A name equal to a built-in issue
  // type's label is valid.
  function checkName(input, list, {maxLength, exceptId}) {
    const name = input.trim();
    if (!name) return {problem: 'empty'};
    if (characterCount(name) > maxLength) return {problem: 'tooLong'};
    const clash = list.find(template => template.id !== exceptId && sameName(template.name, name));
    return clash ? {name, clash} : {name};
  }

  // Saves the editor's text as an own template and returns {list, template}: the new list and the saved template.
  // Without replace, the template gets id (the caller makes it with newId) and is appended. With replace, the
  // saved template the user agreed to replace after a name clash keeps its id and its place in the list and takes
  // the new name, text and base; a base on itself would name text that no longer exists, so the replaced template
  // keeps its own base instead (none when it has none), as Save keeps it.
  // base is optional; entries are plain data and the input list is not changed.
  function saveAs(list, {name, subject, body, base}, {replace, id}) {
    const savedId = replace ? replace.id : id;
    const keptBase = base && base.id === savedId ? replace.base : base;
    const template = keptBase ? {id: savedId, name, subject, body, base: {...keptBase}} :
      {id: savedId, name, subject, body};
    if (!replace) return {list: [...list, template], template};
    return {list: list.map(other => other.id === savedId ? template : other), template};
  }

  // A new list where the own template with the id has the editor's subject and body (Save on an own template);
  // its id, name and base stay, so the base still records the text the template was made from.
  function overwrite(list, id, {subject, body}) {
    return list.map(template => template.id === id ? {...template, subject, body} : template);
  }

  root.FlexOwnTemplates = {menuKey, newId, sameName, sorted, parse, checkName, saveAs, overwrite};
})(window);
