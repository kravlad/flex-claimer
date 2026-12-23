// Template sets: the own templates a driver exports as one versioned JSON text and imports in another browser (see
// docs/adr/0004-template-sets-as-json.md). The module makes a set, tells what the driver should know before handing
// it over, and reads a set back into checked entries; matching them with the stored templates is another module's.
// Pure data in and out, always from the stored templates. Entry and base checks come from root.FlexOwnTemplates, the
// name rule and fingerprints from root.FlexShareLink, both read at call time.
(root => {
  'use strict';

  // The marker that tells a template set from other JSON, and the version this page writes. Sets stay with drivers,
  // so read must keep reading every version ever written.
  const format = 'flex-claimer-templates', version = 1;

  // A quoted default in a tag as the Handlebars lexer reads it: a backslash escapes the quote.
  const quoted = String.raw`"(?:\\"|[^"])*"|'(?:\\'|[^'])*'`;

  // Whether the saved name stands in the text as a whole word (the rule of replaceName); never for a blank name.
  function hasName(text, name) {
    return root.FlexShareLink.replaceName(text, name, '') !== text;
  }

  // The plain text of a template with {{name}} for the saved name. Handlebars reads "{{{name}}}" and "\{{name}}" as
  // something else, so a space keeps a neighbouring brace or backslash off the new braces.
  function withoutNameInText(text, name) {
    return root.FlexShareLink.replaceName(text, name, (match, offset) => {
      const before = text.charAt(offset - 1), after = text.charAt(offset + match.length);
      return `${before === '{' || before === '\\' ? ' ' : ''}{{name}}${after === '}' ? ' ' : ''}`;
    });
  }

  // A tag without a quoted default that holds the saved name, and the whitespace before that default. A default is
  // compared as Handlebars reads it, with its quotes unescaped.
  function withoutNameInTag(tag, name) {
    return tag.replace(new RegExp(`\\s*(${quoted})`, 'g'), (match, literal) => {
      const value = literal.slice(1, -1).replaceAll(`\\${literal[0]}`, literal[0]);
      return hasName(value, name) ? '' : match;
    });
  }

  // The index after the comment that opens at start, or undefined when no whole comment is there. As in Handlebars,
  // "{{!--" ends only at "--}}" and any other comment at the first "}}".
  function commentEnd(source, start) {
    const comment = /\{\{~?!(?:(?=--)[^]*?--|(?!--)[^]*?)~?\}\}/y;
    comment.lastIndex = start;
    return comment.test(source) ? comment.lastIndex : undefined;
  }

  // The index after the tag that opens at start, or undefined when it never closes. Quoted defaults are passed over
  // whole, as they may hold "}}"; the braces of "}}}" and "}}}}" belong to the tag.
  function tagEnd(source, start) {
    const parts = new RegExp(`${quoted}|\\}\\}+`, 'g');
    parts.lastIndex = start;
    for (let part = parts.exec(source); part; part = parts.exec(source)) if (part[0][0] === '}') return parts.lastIndex;
    return undefined;
  }

  // A template source with every whole-word saved name taken out: {{name}} stands for it in plain text, the word
  // name in a comment, and a default that holds it goes. The result stays a valid template; variable names stay.
  function withoutName(source, name) {
    let result = '', textStart = 0, next;
    for (let open = source.indexOf('{{'); open !== -1; open = source.indexOf('{{', next)) {
      next = open + 2;
      // One backslash makes the braces plain text; two are a backslash before a tag.
      if (source[open - 1] === '\\' && source[open - 2] !== '\\') continue;
      const comment = commentEnd(source, open), end = comment ?? tagEnd(source, open);
      if (end === undefined) break;
      const tag = source.slice(open, end);
      result += withoutNameInText(source.slice(textStart, open), name) +
        (comment ? root.FlexShareLink.replaceName(tag, name, 'name') : withoutNameInTag(tag, name));
      textStart = next = end;
      // The content of a raw block ({{{{if name}}}}…{{{{/if}}}}) is plain text up to its closing tag.
      if (/^\{{4}[^/]/.test(tag)) next = end + Math.max(0, source.slice(end).search(/\{{4}\/[^\s{}]+\}{4}/));
    }
    return result + withoutNameInText(source.slice(textStart), name);
  }

  // The fingerprint of a recorded base as it travels: when it is the one of the current text of the base template in
  // list, that of this text cleaned, so an unchanged base does not look changed. Else it stays as recorded.
  function travellingFingerprint(fingerprint, list, id, cleaned) {
    const current = list.find(template => template.id === id);
    const print = ({subject, body}) => root.FlexShareLink.fingerprint(subject, body);
    return current && print(current) === fingerprint ? print(cleaned(current)) : fingerprint;
  }

  // The base of a template as it travels in the set of the templates of list with ids, or null when it has none; clean
  // takes the saved name out of a source. Text of an own template outside the set must not leave unnoticed, so such a
  // base keeps only its id and the fingerprint of the recorded text (cleaned first, as the receiver may get the base
  // cleaned too; so is a recorded fingerprint of its current text). A base on a built-in template is shipped text and
  // never changes.
  function setBase(template, list, ids, clean) {
    const base = root.FlexOwnTemplates.plainBase(template.base);
    if (!base || !root.FlexOwnTemplates.isOwnBase(base)) return base;
    const cleaned = ({subject, body}) => ({subject: clean(subject), body: clean(body)});
    const {id, fingerprint, hidden} = base;
    const recorded = fingerprint === undefined ? cleaned(base)
      : {fingerprint: travellingFingerprint(fingerprint, list, id, cleaned)};
    if (ids.has(id)) return {id, ...recorded, ...(hidden && {hidden: cleaned(hidden)})};
    return {id, fingerprint: recorded.fingerprint ?? root.FlexShareLink.fingerprint(recorded.subject, recorded.body)};
  }

  // The JSON text of the set of the own templates of list whose id is in ids (a Set), in list order.
  // replaceName is the saved name to keep out of it; undefined or blank changes nothing. A template's own name stays,
  // as a variable has no meaning there.
  function make(list, ids, {replaceName = ''} = {}) {
    const clean = text => withoutName(text, replaceName);
    const templates = list.filter(({id}) => ids.has(id)).map(template => {
      const {id, name, subject, body} = template, base = setBase(template, list, ids, clean);
      return {id, name, subject: clean(subject), body: clean(body), ...(base && {base})};
    });
    return JSON.stringify({format, version, templates});
  }

  // What the export window warns about before a base text stays behind: [{template, base}], in menu order, for the
  // templates in ids that are based on an own template of list that is not in ids.
  function missingBases(list, ids) {
    return root.FlexOwnTemplates.sorted(list).filter(({id}) => ids.has(id)).flatMap(template => {
      const base = list.find(({id}) => id === template.base?.id && !ids.has(id));
      return base ? [{template, base}] : [];
    });
  }

  // The texts {subject, body} of the driver's own that leave with a template in the set of ids: its own and, for a base
  // on an own template in the set, the recorded and the hidden base text.
  function travellingTexts(template, list, ids) {
    const base = setBase(template, list, ids, text => text);
    if (!base || !root.FlexOwnTemplates.isOwnBase(base)) return [template];
    return [template, base, base.hidden].filter(text => text?.subject !== undefined);
  }

  // Whether a template source holds the saved name: as a whole word anywhere in it, or in a default whose quotes are
  // escaped, which only withoutName reads.
  function sourceHasName(source, name) {
    return hasName(source, name) || withoutName(source, name) !== source;
  }

  // What the export window warns about before the saved name leaves: the templates in ids, in menu order, that hold it
  // as a whole word in the name or in a text that travels with them. None for a blank name.
  function namedTemplates(list, ids, name = '') {
    return root.FlexOwnTemplates.sorted(list).filter(template => ids.has(template.id) && (hasName(template.name, name) ||
      travellingTexts(template, list, ids).some(({subject, body}) =>
        sourceHasName(subject, name) || sourceHasName(body, name))));
  }

  // The name of the file of a set made at date (a Date), by the driver's local calendar.
  function fileName(date, extension) {
    const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
    return `${format}-${day}.${extension}`;
  }

  // The value of a JSON text, or undefined when it is none. trim also takes the byte order mark a file may start with.
  function parseJson(text) {
    try {
      return JSON.parse(text.trim());
    } catch {
      return undefined;
    }
  }

  // One template of a set: plain data {id, name (trimmed), subject, body, base?} when it could be a stored own template,
  // else {damaged: true, name?} with the name that tells the driver which one it is. An id already in ids (a Set of
  // those of the valid entries before it, which this one joins) is damage too, as bases name templates by id.
  function readEntry(item, ids) {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    if (!root.FlexOwnTemplates.validEntry(item) || ids.has(item.id)) return {damaged: true, ...(name && {name})};
    const {id, subject, body} = item, base = root.FlexOwnTemplates.plainBase(item.base);
    ids.add(id);
    return {id, name, subject, body, ...(base && {base})};
  }

  // Reads the text of a set, as pasted or from a file, into {newer, entries}; {problem: 'notSet'} when it is none.
  // newer tells that another version of the page wrote it, so parts of it may be unknown here and are left out.
  function read(text) {
    const set = parseJson(text);
    if (set?.format !== format) return {problem: 'notSet'};
    const templates = Array.isArray(set.templates) ? set.templates : [], ids = new Set();
    return {newer: set.version !== version, entries: templates.map(item => readEntry(item, ids))};
  }

  root.FlexTemplateSet = {make, missingBases, namedTemplates, fileName, read};
})(window);
