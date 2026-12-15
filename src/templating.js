// Email template checking and rendering with Handlebars, shared by the page and build.
// Standard/custom variables support req: and one quoted default, e.g. {{weekday "Monday"}}.
// req:block requires date, start and end; req:blockStart requires date and start; set defaults on those individual fields.
(root => {
  'use strict';
  const variables = ['date', 'start', 'end', 'block', 'blockStart', 'station', 'name', 'details'];
  // The derived variables and the fields each one is made of; a derived variable is never a field itself.
  const derived = {block: ['date', 'start', 'end'], blockStart: ['date', 'start']};
  const blockHelpers = ['if', 'unless'];
  const baseVariable = name => name.startsWith('req:') ? name.slice(4) : name;
  const reservedNames = new Set(['this', 'true', 'false', 'null', 'undefined', 'prototype', ...Object.getOwnPropertyNames(Object.prototype), ...Object.keys(root.Handlebars.helpers)]);
  const validVariable = name => /^[A-Za-z][A-Za-z0-9_]*$/.test(baseVariable(name)) && !reservedNames.has(baseVariable(name));

  // Visit statements in source order, including both branches of conditions.
  function* statements(program) {
    for (let index = 0; index < program.body.length; index++) {
      const node = program.body[index];
      yield {node, body: program.body, index};
      if (node.program) yield* statements(node.program);
      if (node.inverse) yield* statements(node.inverse);
    }
  }

  // Whether a value is valid for a field: '' or YYYY-MM-DD for date, '' or HH:mm for start and end, never
  // a value for block or blockStart (they are derived), any text otherwise. Checks quoted defaults and share link fields.
  function validDefault(key, value) {
    if (Object.hasOwn(derived, key)) return false;
    if (value === '') return true;
    if (key === 'start' || key === 'end') return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
    if (key === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
      const date = new Date(`${value}T12:00:00Z`);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }
    return true;
  }

  // Returns null for valid sources, or {message, detail} for the first problem.
  // Checking the subject and body together also detects conflicting defaults.
  function check(...sources) {
    const defaults = new Map();
    for (const source of sources) {
      let ast;
      try {
        ast = root.Handlebars.parse(source);
      } catch (error) {
        const lines = error.message.split('\n');
        return {message: 'Template error: ', detail: [lines[0], lines[lines.length - 1]].join(' ')};
      }
      const lineStarts = [0];
      for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) lineStarts.push(i + 1);
      const opening = node => {
        const start = lineStarts[node.loc.start.line - 1] + node.loc.start.column;
        return source.slice(start, source.indexOf('}}', start) + 2);
      };
      for (const {node} of statements(ast)) {
        if (node.type === 'ContentStatement' || node.type === 'CommentStatement') continue;
        if (node.type === 'MustacheStatement' && node.path.type === 'PathExpression' && !node.hash &&
            (!node.params.length || (node.params.length === 1 && node.params[0].type === 'StringLiteral'))) {
          if (!validVariable(node.path.original)) return {message: 'Invalid variable name: ', detail: opening(node)};
          if (node.params.length) {
            const key = baseVariable(node.path.original), value = node.params[0].value;
            if (!validDefault(key, value)) return {message: 'Invalid default value: ', detail: opening(node)};
            if (defaults.has(key) && defaults.get(key) !== value) return {message: 'Conflicting default values: ', detail: key};
            defaults.set(key, value);
          }
          continue;
        }
        if (node.type === 'BlockStatement' && blockHelpers.includes(node.path.original) && node.params.length === 1 && !node.hash && node.params[0].type === 'PathExpression') {
          if (!validVariable(node.params[0].original)) return {message: 'Invalid variable name: ', detail: opening(node)};
          continue;
        }
        return {message: 'Template error: ', detail: opening(node)};
      }
    }
    return null;
  }

  // Splits the comma (and the whitespace after it) off the end of the content before a {{start}} reference: render()
  // drops it for an empty start. Returns the text without it and the removed part ('' when there is none).
  function splitStartComma(text) {
    const comma = /,\s*$/.exec(text);
    return comma ? {text: text.slice(0, comma.index), comma: comma[0]} : {text, comma: ''};
  }

  // Defaults initialize form fields; they never replace an explicitly empty value.
  function render(source, data, {omitEmptyStartComma = false} = {}) {
    const ast = root.Handlebars.parse(source);
    for (const {node, body, index} of statements(ast)) {
      if (node.type !== 'MustacheStatement') continue;
      node.params = [];
      if (omitEmptyStartComma && !data.start && baseVariable(node.path.original) === 'start') {
        const previous = body[index - 1];
        if (previous?.type === 'ContentStatement') {
          previous.value = splitStartComma(previous.value).text;
          previous.original = previous.value;
        }
      }
    }
    const values = {...data};
    for (const [key, value] of Object.entries(data)) values[`req:${key}`] = value;
    return root.Handlebars.compile(ast, {noEscape: true})(values);
  }

  function interpolates(source, key) {
    for (const {node} of statements(root.Handlebars.parse(source))) {
      if (node.type === 'MustacheStatement' && baseVariable(node.path.original) === key) return true;
    }
    return false;
  }

  // Inspect validated sources, including conditions but excluding comments.
  function fields(...sources) {
    const used = new Set(), required = new Set(), defaults = Object.create(null);
    const add = name => {
      const key = baseVariable(name);
      for (const field of Object.hasOwn(derived, key) ? derived[key] : [key]) {
        used.add(field);
        if (name.startsWith('req:')) required.add(field);
      }
    };
    for (const source of sources) {
      for (const {node} of statements(root.Handlebars.parse(source))) {
        if (node.type === 'MustacheStatement') {
          add(node.path.original);
          if (node.params.length) defaults[baseVariable(node.path.original)] = node.params[0].value;
        }
        if (node.type === 'BlockStatement') for (const param of node.params) add(param.original);
      }
    }
    const keys = [...variables.filter(key => !Object.hasOwn(derived, key)), ...[...used].filter(key => !variables.includes(key))];
    return {visible: keys.filter(key => used.has(key)), required: keys.filter(key => required.has(key)), defaults};
  }

  // A date input value (YYYY-MM-DD) in US English, e.g. "October 1, 2026"; '' stays ''.
  function formatDate(value) {
    if (!value) return '';
    const [y, m, d] = value.split('-').map(Number);
    return new Intl.DateTimeFormat('en-US', {year: 'numeric', month: 'long', day: 'numeric'}).format(new Date(y, m - 1, d, 12));
  }

  // A time input value (HH:mm) on a 12-hour clock, e.g. "9:05 PM"; '' stays ''.
  function formatTime(value) {
    if (!value) return '';
    const [h, m] = value.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  }

  // The values a template's variables take, by variable name, from raw field values by key (as the inputs hold them:
  // date YYYY-MM-DD, times HH:mm): only the fields in `used` (the keys the template uses) count, text fields are
  // trimmed, date and times are written in US English and joined into block and blockStart.
  function emailData(used, values, emailText) {
    const value = key => used.has(key) ? values[key] ?? '' : '';
    const startValue = value('start'), endValue = value('end');
    const date = formatDate(value('date')), start = formatTime(startValue), end = formatTime(endValue);
    const overnight = endValue && startValue && endValue < startValue;
    const time = start ? `${start}${end ? `–${end}${overnight ? ` (${emailText.overnight})` : ''}` : ''}` : end ? `(${emailText.endingAt} ${end})` : '';
    const block = [date, time].filter(Boolean).join(start ? ', ' : ' ');
    const blockStart = [date, start && `${emailText.startingAt} ${start}`].filter(Boolean).join(', ');
    const data = {date, start, end, block, blockStart, station: value('station').trim(), name: value('name').trim(), details: value('details').trim()};
    for (const key of used) if (!variables.includes(key)) data[key] = value(key).trim();
    return data;
  }

  // The variable values for a subject: the subject is one line (the form shows it in a one-line input, which drops
  // line breaks), so each line break of a value (a multi-line details text, for example) becomes a space.
  const subjectData = data => Object.fromEntries(Object.entries(data).map(([key, value]) => [key, value.replace(/\r\n|\r|\n/g, ' ')]));

  // The lines the app adds to the end of an email body, in order: the station, the details and the sign-off, each
  // added when the template's body does not place its value itself. One table, in the order of the lines: each entry
  // has its kind, the variable (place) whose placement in the body suppresses the line, and the text of the line for
  // the given variable values: the station and the details only while they have a value, the sign-off (from
  // emailText, see config.json) always, with the name under it while there is one.
  const addedLineKinds = [
    {kind: 'station', place: 'station', text: (data, emailText) => data.station ? `\n\n${emailText.stationLabel} ${data.station}` : ''},
    {kind: 'details', place: 'details', text: (data, emailText) => data.details ? `\n\n${emailText.detailsLabel}\n${data.details}` : ''},
    {kind: 'signoff', place: 'name', text: (data, emailText) => `\n\n${emailText.signoff}${data.name ? '\n' + data.name : ''}`},
  ];

  // The kinds (strings) of the lines to add to the given body, in order of addedLineKinds.
  function addedLines(body) {
    return addedLineKinds.filter(({place}) => !interpolates(body, place)).map(({kind}) => kind);
  }

  // The text of an added line of the given kind (see addedLineKinds).
  function addedText(kind, data, emailText) {
    return addedLineKinds.find(entry => entry.kind === kind).text(data, emailText);
  }

  // The email a template generates from raw field values by key (see emailData), as the form shows it: the body is
  // trimmed and gets the station, the details and the sign-off from emailText when the template uses those values but
  // its body does not place them (see addedText).
  function email(template, values, emailText) {
    const data = emailData(new Set(fields(template.subject, template.body).visible), values, emailText);
    const subject = render(template.subject, subjectData(data), {omitEmptyStartComma: true});
    let body = render(template.body, data, {omitEmptyStartComma: true}).trim();
    for (const kind of addedLines(template.body)) body += addedText(kind, data, emailText);
    return {subject, body};
  }

  // The template variables left in generated text ("{{…}}" with no braces inside), once each in order of
  // appearance: the form refuses to send an email that has any, and the machine view lists them.
  function leftVariables(text) {
    return [...new Set(text.match(/\{\{[^{}]+\}\}/g))];
  }

  // variables, check, render, fields, interpolates, validDefault, email and leftVariables are the public API. forModel holds
  // helpers used only by email-model.js (FlexEmailModel) and email-model-format.js (FlexEmailModelFormat); it is not public API.
  root.FlexTemplating = {variables, check, render, fields, interpolates, validDefault, email, leftVariables, forModel: {derived, blockHelpers, baseVariable, validVariable, emailData, subjectData, addedLineKinds, addedLines, addedText, splitStartComma}};
})(window);
