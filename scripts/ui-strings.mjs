// Finds the English UI texts of the page, so the build can warn about texts that translations/ru.json does not
// translate. It sees the texts the page translates by markup (data-i18n, data-i18n-placeholder, data-i18n-aria),
// the string literals given to t() and setUiText() in the page scripts, and the texts of declared tables of texts
// (such as FlexShareLink.texts). A text the page passes to them through any other variable is not seen, nor is a
// template literal or a literal inside a nested call, array or object of an argument.
// The page is read with parse5 (HTML) and acorn with acorn-walk (JavaScript), vendored in vendor/node_modules so the
// build and the tests need no npm install; they are a real HTML and JavaScript parse, so comments, strings and
// character references are handled as the browser handles them. A script that does not parse fails the build.
import {parse as parseHtml} from '../vendor/node_modules/parse5/dist/index.js';
import {parse} from '../vendor/node_modules/acorn/dist/acorn.mjs';
import * as walk from '../vendor/node_modules/acorn-walk/dist/walk.mjs';

// The texts of src/index.html the page translates: the text of each data-i18n element, the placeholder of each
// data-i18n-placeholder element and the aria-label of each data-i18n-aria element, in document order. The text of an
// element is the text before its first child element or comment, as the browser decodes it (&amp; is "&"). The
// document is parsed as a browser parses it, so markup inside comments and scripts is not read as elements.
export function htmlStrings(html) {
  const strings = [];
  const visit = node => {
    if (node.attrs) {
      const attribute = name => node.attrs.find(attr => attr.name === name)?.value;
      if (attribute('data-i18n') !== undefined) strings.push(node.childNodes[0]?.nodeName === '#text' ? node.childNodes[0].value : '');
      if (attribute('data-i18n-placeholder') !== undefined && attribute('placeholder') !== undefined) strings.push(attribute('placeholder'));
      if (attribute('data-i18n-aria') !== undefined && attribute('aria-label') !== undefined) strings.push(attribute('aria-label'));
    }
    // The children of a <template> element are in its content fragment, not in its childNodes.
    (node.content ?? node).childNodes?.forEach(visit);
  };
  visit(parseHtml(html));
  return strings;
}

// The string literals of an argument expression: the literal itself, or the literals of both branches of a ternary,
// nested ternaries included. Anything else (a template literal, a call, an array, an object, a variable) has none.
function literalTexts(node) {
  if (node?.type === 'Literal') return typeof node.value === 'string' ? [node] : [];
  if (node?.type === 'ConditionalExpression') return [...literalTexts(node.consequent), ...literalTexts(node.alternate)];
  return [];
}

// The UI texts a page script passes as literals: the text argument of t(text) and the source argument of
// setUiText(id, source, suffix), in code order. The suffix is not translated, so it is not taken. Only direct calls
// of those two names count, not member calls such as x.t(). The page scripts are classic scripts, not modules.
export function callStrings(code) {
  const textArgument = {t: 0, setUiText: 1};
  const literals = [];
  walk.simple(parse(code, {ecmaVersion: 'latest', sourceType: 'script'}), {
    CallExpression({callee, arguments: args}) {
      if (callee.type === 'Identifier' && Object.hasOwn(textArgument, callee.name)) literals.push(...literalTexts(args[textArgument[callee.name]]));
    },
  });
  return literals.sort((a, b) => a.start - b.start).map(literal => literal.value);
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
