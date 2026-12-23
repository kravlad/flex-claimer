// Own templates: the email templates the user saves under a name of their own, kept in the stored preferences
// as plain data. The module reads them back from storage, checks names, sorts them and builds the updated list
// on saving, renaming (also over another template of the same name), deleting and following the base template.
// Pure data in and out; every web API is read from root at call time so tests can withhold it. Template checks come
// from root.FlexTemplating and fingerprints from root.FlexShareLink, both read at call time.
(root => {
  'use strict';

  // The type menu key of an own template; built-in issue type keys never contain ':', so keys cannot clash.
  function menuKey(id) {
    return `own:${id}`;
  }

  // The id of the type menu group of the own templates ("My templates"); the page lists the stored templates in it.
  const groupId = 'own';

  // The type menu key of the "New template…" action leaf, the first leaf of that group; it is no template, and
  // its id part cannot clash with a template id (newId makes 16 hex chars).
  const newKey = 'own:new';

  // The type menu keys of the "Import…" and "Export…" action leaves after it, which open the template set dialogs.
  const importKey = 'own:import', exportKey = 'own:export';

  // The type menu key of a share link's own template (page-only); it never names a stored own template because
  // parse keeps only ids of 16 lowercase hex chars (see the id check in parse).
  const linkKey = 'own:link';

  // Whether a stored base is on an own template (it names an id) and not on a built-in template (it names a key).
  function isOwnBase(base) {
    return base.key === undefined;
  }

  // The type menu key of a stored base: the built-in key of a base on a built-in template, or the menuKey of the
  // own template a base on an own template names, so a base is found in the type menu as the template it names.
  function baseMenuKey(base) {
    return isOwnBase(base) ? menuKey(base.id) : base.key;
  }

  // A new own template id: 16 lowercase hex chars from 8 random bytes, so ids of templates made on different
  // pages or devices do not collide.
  function newId() {
    const bytes = root.crypto.getRandomValues(new Uint8Array(8));
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }

  // Whether a value has the shape of an own template id as newId makes it: a string of 16 lowercase hex chars.
  // One check for the stored templates (parse) and for the ids a share link carries.
  function isId(value) {
    return isString(value) && /^[0-9a-f]{16}$/.test(value);
  }

  // Compares names as the user reads them: case is ignored, accents are not ("Late" = "late", "Cafe" ≠ "Café").
  // One collator for all comparisons, as localeCompare with options is slow over many names.
  const {compare: compareNames} = new Intl.Collator(undefined, {sensitivity: 'accent'});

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
  // and a subject and body that are strings (empty ones are kept: a blank template starts empty) and pass the
  // page's template check, so a kept template can always fill the email.
  function validEntry(item) {
    return typeof item === 'object' && item !== null && isId(item.id) &&
      filled(item.name) && isString(item.subject) && isString(item.body) && !root.FlexTemplating.check(item.subject, item.body);
  }

  // Whether a value is a stored text {subject, body}: an object whose subject and body are strings.
  const isText = value => typeof value === 'object' && value !== null && isString(value.subject) && isString(value.body);

  // A base as plain data, whether or not its template exists, or null when it is malformed: {key, subject, body} on a
  // built-in template, or {id, subject, body} on an own one. A base on an own template imported from a template set
  // that left that template out holds {id, fingerprint} instead: the fingerprint (FlexShareLink.fingerprint) of the
  // recorded base text. A hidden text (the base text whose change note the user hid) is kept when it is a stored
  // text and dropped otherwise, with the base kept.
  function plainBase(base) {
    if (typeof base !== 'object' || base === null) return null;
    const hidden = isText(base.hidden) ? {hidden: {subject: base.hidden.subject, body: base.hidden.body}} : {};
    const text = isText(base) ? {subject: base.subject, body: base.body} : undefined;
    if (isString(base.key)) return text ? {key: base.key, ...text, ...hidden} : null;
    if (!isId(base.id)) return null;
    if (text) return {id: base.id, ...text, ...hidden};
    const {fingerprint} = base;
    return isString(fingerprint) && /^[0-9a-f]{8}$/.test(fingerprint) ? {id: base.id, fingerprint, ...hidden} : null;
  }

  // A stored base as plain data (plainBase), or null when it is malformed or names a template that does not exist: a
  // built-in key of builtins, or the id of another kept own template than selfId (ids). The template's text stays
  // usable without it.
  function readBase(stored, builtins, ids, selfId) {
    const base = plainBase(stored);
    if (!base) return null;
    return (isOwnBase(base) ? ids.has(base.id) && base.id !== selfId : Object.hasOwn(builtins, base.key)) ? base : null;
  }

  // Reads the own templates from the stored preferences value (ownTemplates); builtins are the built-in templates
  // by issue type key. Storage may hold anything, so a value that is not a list reads as no own templates, and an
  // entry that is not validEntry, or repeats the id or the name (sameName) of an entry kept before it, is dropped.
  // Kept entries are plain data {id, name (trimmed), subject, body, base?}; a subject or body may be empty (a blank
  // template). A base that readBase rejects is dropped and its template kept. Names longer than the configured
  // maximum are kept: the limit applies to saving.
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

  // Checks a name the user typed for an own template against the own templates: {name} (trimmed) when it can be saved,
  // {problem: 'empty'} or {problem: 'tooLong'} (longer than maxLength characters, counted as characterCount does)
  // when it cannot, or {name, clash} with the own template of the same name (sameName) the user may replace.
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
  // own template the user agreed to replace after a name clash keeps its id and its place in the list and takes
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

  // A copy of the own template without its base: rename and remove use it when the base is gone or replaced.
  function withoutBase(template) {
    const {base, ...unbased} = template;
    return unbased;
  }

  // A new list where the own template with the id has the editor's subject and body (Save on an own template);
  // its id, name and base stay, so the base still records the text the template was made from.
  function overwrite(list, id, {subject, body}) {
    return list.map(template => template.id === id ? {...template, subject, body} : template);
  }

  // A new list where the own template with the id has the given name (already checked with checkName by the
  // caller); its id, text and base stay, and so does every other template. With replace (the other own template
  // whose name the user agreed to replace), that template is removed and the templates based on it follow the
  // renamed one: their base names its id, and their recorded base text and hidden text stay. The renamed template
  // keeps its own base as saveAs does, except when that base is the replaced template, which no longer exists: it
  // then takes a copy of the base of the replaced template, or none when that has none or is the renamed template.
  function rename(list, id, name, {replace} = {}) {
    // Whether the template is based on the replaced template and so follows the renamed one.
    const followed = template => replace && isBasedOn(template, replace.id);
    return list.filter(template => !replace || template.id !== replace.id).map(template => {
      if (template.id !== id) return followed(template) ? {...template, base: {...template.base, id}} : template;
      if (!followed(template)) return {...template, name};
      const unbased = withoutBase(template);
      return replace.base && replace.base.id !== id ? {...unbased, name, base: {...replace.base}} : {...unbased, name};
    });
  }

  // Whether the template's base is the own template with the id.
  function isBasedOn(template, id) {
    return Boolean(template.base) && template.base.id === id;
  }

  // A new list without the own template with the id (deleting it). A template based on it keeps its text and
  // loses its base, as the base text no longer exists to follow; other templates stay as they are.
  function remove(list, id) {
    return list.filter(template => template.id !== id).map(template => {
      if (!isBasedOn(template, id)) return template;
      return withoutBase(template);
    });
  }

  // The own templates whose base is the own template with the id, in menu order (sorted): the ones that lose
  // their link when it is deleted.
  function dependents(list, id) {
    return sorted(list).filter(template => isBasedOn(template, id));
  }

  // The template the template's base names, as stored: the built-in template of its key in builtins, or the own
  // template of its id in list. Undefined when the template has no base or the base no longer exists, so a caller
  // treats both as no base to follow.
  function baseSource(template, list, builtins) {
    const {base} = template;
    if (!base) return undefined;
    return isOwnBase(base) ? list.find(other => other.id === base.id) :
      (Object.hasOwn(builtins, base.key) ? builtins[base.key] : undefined);
  }

  // The current text {subject, body} of the template's base: the text of its baseSource. Undefined when there is
  // no such template, so a caller treats it as no base to follow.
  function baseText(template, list, builtins) {
    const source = baseSource(template, list, builtins);
    return source ? {subject: source.subject, body: source.body} : undefined;
  }

  // Whether the base of the template has changed since it was recorded and the user has not hidden that change:
  // the base's current text (baseText) differs from the recorded base text (or from its fingerprint, when the base
  // holds that instead) and is not equal to base.hidden, the text the user hid the note for. False without a live base, so the note comes back when the base changes again.
  function baseNoteShown(template, list, builtins) {
    const current = baseText(template, list, builtins);
    if (!current) return false;
    // Whether a text {subject, body} equals the base's current text.
    const same = text => text.subject === current.subject && text.body === current.body;
    const {fingerprint, hidden} = template.base;
    const unchanged = fingerprint === undefined ? same(template.base) :
      fingerprint === root.FlexShareLink.fingerprint(current.subject, current.body);
    return !unchanged && !(hidden && same(hidden));
  }

  // A new list where the own template with the id is replaced by update(template, current), current being the
  // current text of its base (baseText); a template without a live base stays as it is, as do all the others.
  function updateWithBase(list, id, builtins, update) {
    return list.map(template => {
      const current = template.id === id ? baseText(template, list, builtins) : undefined;
      return current ? update(template, current) : template;
    });
  }

  // A new list where the own template with the id takes the current text of its base ("Use base template text"):
  // its subject and body and its recorded base text (in place of a fingerprint) become the base's current text, and
  // base.hidden is dropped, as the text is no longer behind the base. A copy of the list with the template unchanged
  // when it has no live base.
  function takeBase(list, id, builtins) {
    return updateWithBase(list, id, builtins, (template, current) => {
      const {hidden, fingerprint, ...base} = template.base;
      return {...template, ...current, base: {...base, ...current}};
    });
  }

  // A new list where the base of the own template with the id records the base's current text as hidden ("Hide"),
  // so baseNoteShown is false until the base text changes again; the template's text and recorded base text stay.
  // A copy of the list with the template unchanged when it has no live base.
  function hideBaseNote(list, id, builtins) {
    return updateWithBase(list, id, builtins,
      (template, current) => ({...template, base: {...template.base, hidden: current}}));
  }

  root.FlexOwnTemplates = {
    menuKey, groupId, newKey, importKey, exportKey, linkKey, isOwnBase, baseMenuKey, newId, isId, sameName, sorted, validEntry, plainBase, parse, checkName, saveAs, overwrite, rename, remove, dependents,
    baseSource, baseText, baseNoteShown, takeBase, hideBaseNote,
  };
})(window);
