// Finds the English UI texts of the page, so the build can warn about texts that translations/ru.json does not
// translate. It sees the texts the page translates by markup (data-i18n, data-i18n-placeholder, data-i18n-aria),
// the string literals given to t() and setUiText() in the page scripts, and the texts of declared tables of texts
// (such as FlexShareLink.texts). A text the page passes to them through any other variable is not seen.

// The texts of src/index.html the page translates: the text of each data-i18n element, the placeholder of each
// data-i18n-placeholder element and the aria-label of each data-i18n-aria element, in document order.
export function htmlStrings(html) {
  const strings = [];
  for (const [, , attributes, text] of html.matchAll(/<(\w+)((?:\s[^>]*)?)>([^<]*)/g)) {
    if (/\sdata-i18n(?![-\w])/.test(attributes)) strings.push(text);
    const placeholder = /\splaceholder="([^"]*)"/.exec(attributes);
    if (placeholder && /\sdata-i18n-placeholder(?![-\w])/.test(attributes)) strings.push(placeholder[1]);
    const label = /\saria-label="([^"]*)"/.exec(attributes);
    if (label && /\sdata-i18n-aria(?![-\w])/.test(attributes)) strings.push(label[1]);
  }
  return strings;
}

// The string literals that stand as a whole argument, or as a branch of a ternary that is the argument, of the call
// whose "(" is at start - 1: one list per argument. Literals inside nested calls, brackets and template literals are
// not taken, so $('type') or f('x') in an argument adds nothing.
function argumentLiterals(code, start) {
  const args = [[]];
  let depth = 0, previous = '(';
  for (let index = start; index < code.length; index++) {
    const char = code[index];
    if (char === "'" || char === '"' || char === '`') {
      let end = index + 1, text = '';
      for (; end < code.length && code[end] !== char; end++) text += code[end] === '\\' ? code[++end] : code[end];
      if (depth === 0 && char !== '`' && '(,?:'.includes(previous)) args.at(-1).push(text);
      index = end;
      previous = char;
      continue;
    }
    if (/\s/.test(char)) continue;
    if ('([{'.includes(char)) depth++;
    else if (')]}'.includes(char)) {
      if (depth === 0) break;
      depth--;
    } else if (char === ',' && depth === 0) args.push([]);
    previous = char;
  }
  return args;
}

// The UI texts a page script passes as literals: the text argument of t(text) and the source argument of
// setUiText(id, source, suffix), in code order. The suffix is not translated, so it is not taken.
export function callStrings(code) {
  const textArgument = {t: 0, setUiText: 1};
  const strings = [];
  for (const match of code.matchAll(/(?<![\w$.])(t|setUiText)\(/g)) {
    strings.push(...(argumentLiterals(code, match.index + match[0].length)[textArgument[match[1]]] ?? []));
  }
  return strings;
}

// Every text of a table of texts, nested tables and lists included, in declaration order.
export function tableStrings(table) {
  return Object.values(table).flatMap(value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? tableStrings(value) : []);
}

// The texts that have no entry in the translations, once each, in the order they were found. An empty text (one
// that clears a message) needs no translation.
export function missingTranslations(strings, translations) {
  return [...new Set(strings)].filter(text => text && !Object.hasOwn(translations, text));
}
