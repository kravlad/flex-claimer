// Email template checking and rendering with Handlebars, shared by the page and build.
// Standard/custom variables support req: and one quoted default, e.g. {{weekday "Monday"}}.
// req:block requires date, start and end; set defaults on those individual fields.
(root => {
  'use strict';
  const variables = ['date', 'start', 'end', 'block', 'station', 'name', 'details'];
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
  // a value for block (it is derived), any text otherwise. Checks quoted defaults and share link fields.
  function validDefault(key, value) {
    if (key === 'block') return false;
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

  // Defaults initialize form fields; they never replace an explicitly empty value.
  function render(source, data, {omitEmptyStartComma = false} = {}) {
    const ast = root.Handlebars.parse(source);
    for (const {node, body, index} of statements(ast)) {
      if (node.type !== 'MustacheStatement') continue;
      node.params = [];
      if (omitEmptyStartComma && !data.start && baseVariable(node.path.original) === 'start') {
        const previous = body[index - 1];
        if (previous?.type === 'ContentStatement') {
          previous.value = previous.value.replace(/,\s*$/, '');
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
      for (const field of key === 'block' ? ['date', 'start', 'end'] : [key]) {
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
    const keys = [...variables.filter(key => key !== 'block'), ...[...used].filter(key => !variables.includes(key))];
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
  // trimmed, date and times are written in US English and joined into block.
  function emailData(used, values, emailText) {
    const value = key => used.has(key) ? values[key] ?? '' : '';
    const startValue = value('start'), endValue = value('end');
    const date = formatDate(value('date')), start = formatTime(startValue), end = formatTime(endValue);
    const overnight = endValue && startValue && endValue < startValue;
    const time = start ? `${start}${end ? `–${end}${overnight ? ` (${emailText.overnight})` : ''}` : ''}` : end ? `(${emailText.endingAt} ${end})` : '';
    const block = [date, time].filter(Boolean).join(start ? ', ' : ' ');
    const data = {date, start, end, block, station: value('station').trim(), name: value('name').trim(), details: value('details').trim()};
    for (const key of used) if (!variables.includes(key)) data[key] = value(key).trim();
    return data;
  }

  // The lines the app adds to the end of an email body, in order: the station, the details and the sign-off, each
  // added when the template's body does not place its value itself.
  const addedKinds = ['station', 'details', 'signoff'];
  const addedPlaces = {station: 'station', details: 'details', signoff: 'name'};
  function addedLines(body) {
    return addedKinds.filter(kind => !interpolates(body, addedPlaces[kind]));
  }

  // The text of an added line for the given variable values: the station and the details only while they have a
  // value, the sign-off (from emailText, see config.json) always, with the name under it while there is one.
  function addedText(kind, data, emailText) {
    if (kind === 'station') return data.station ? `\n\n${emailText.stationLabel} ${data.station}` : '';
    if (kind === 'details') return data.details ? `\n\n${emailText.detailsLabel}\n${data.details}` : '';
    return `\n\n${emailText.signoff}${data.name ? '\n' + data.name : ''}`;
  }

  // The email a template generates from raw field values by key (see emailData), as the form shows it: the body is
  // trimmed and gets the station, the details and the sign-off from emailText when the template uses those values but
  // its body does not place them (see addedText).
  function email(template, values, emailText) {
    const data = emailData(new Set(fields(template.subject, template.body).visible), values, emailText);
    const subject = render(template.subject, data, {omitEmptyStartComma: true});
    let body = render(template.body, data, {omitEmptyStartComma: true}).trim();
    for (const kind of addedLines(template.body)) body += addedText(kind, data, emailText);
    return {subject, body};
  }

  // An email model: an email that remembers its bound values, so that they follow their fields after manual edits.
  // Its subject and email body are lists of parts that mirror the template's structure:
  //   {type: 'text', text, manual}  literal text: the template's (manual false) or the driver's (manual true);
  //   {type: 'value', name, prefix} one variable reference (name as written, req: included); its text is the
  //                                 variable's value, after prefix (the comma that is dropped before an empty start);
  //   {type: 'block', helper, param, program, inverse}  an {{#if}} or {{#unless}} condition with both branches;
  //   {type: 'added', kind}         a line the app adds (see addedText), in the body's tail only.
  // The body is `main` (the template's body, whose template whitespace at the start and end is trimmed as email()
  // trims it) followed by `tail` (the added lines). A manual edit unbinds every value, added line or condition whose
  // own text it changes: a value or added line becomes manual text, a condition is replaced by its shown branch. Each
  // edit leaves manual text (empty for a deletion) where it happened, and manual text stops the trimming, so the text
  // the driver edited always reads as they left it.

  // Parses a template source as render() renders it: Handlebars applies its whitespace control once in parse and once
  // more when it compiles the parsed template.
  const parseAsRendered = source => root.Handlebars.parse(root.Handlebars.parse(source));

  // The parts of a parsed program. The comma before a {{start}} reference that render() drops for an empty start is
  // moved from the content before it into the value's prefix.
  function partsOf(program) {
    const parts = [];
    program.body.forEach((node, index) => {
      if (node.type === 'ContentStatement') parts.push({type: 'text', text: node.value, manual: false});
      else if (node.type === 'MustacheStatement') {
        const value = {type: 'value', name: node.path.original};
        const previous = parts[parts.length - 1];
        const comma = baseVariable(value.name) === 'start' && program.body[index - 1]?.type === 'ContentStatement' && /,\s*$/.exec(previous.text);
        if (comma) {
          value.prefix = comma[0];
          previous.text = previous.text.slice(0, comma.index);
        }
        parts.push(value);
      } else if (node.type === 'BlockStatement') {
        parts.push({type: 'block', helper: node.path.original, param: node.params[0].original, program: node.program ? partsOf(node.program) : [], inverse: node.inverse ? partsOf(node.inverse) : []});
      }
    });
    return parts;
  }

  // The value of a variable by its name as written (req: included), as Handlebars looks it up.
  const valueOf = (data, name) => data[baseVariable(name)] ?? '';

  // The text of a part that has no parts of its own, for the given variable values.
  function partText(part, data, emailText) {
    if (part.type === 'text') return part.text;
    if (part.type === 'added') return addedText(part.kind, data, emailText);
    const value = valueOf(data, part.name);
    return part.prefix && value ? part.prefix + value : value;
  }

  // The branch of a condition that shows for the given variable values, as Handlebars chooses it.
  function shownBranch(block, data) {
    return Boolean(valueOf(data, block.param)) === (block.helper === 'if') ? block.program : block.inverse;
  }

  // Lays out the shown parts of a list from position `start`: leaves (parts without parts of their own) and blocks
  // (shown conditions), each with its list, its start and its end in the joined text. Returns the end.
  function layout(list, start, data, emailText, out) {
    let position = start;
    for (const part of list) {
      if (part.type === 'block') {
        const entry = {part, list, start: position};
        out.blocks.push(entry);
        position = layout(shownBranch(part, data), position, data, emailText, out);
        entry.end = position;
      } else {
        const text = partText(part, data, emailText);
        out.leaves.push({part, list, start: position, end: position + text.length, text});
        position += text.length;
      }
    }
    return position;
  }

  // The layout of a part of the email: for the subject, its list; for the body, main and tail one after the other,
  // with the bounds of main's trimmed template whitespace (hidden before `from` and from `to` on).
  function partLayout(state, part, data, emailText) {
    const out = {leaves: [], blocks: []};
    if (part === 'subject') {
      out.length = layout(state.subject, 0, data, emailText, out);
      out.from = 0;
      out.to = out.mainLength = out.length;
      return out;
    }
    out.mainLength = layout(state.main, 0, data, emailText, out);
    const main = out.leaves.slice();
    out.length = layout(state.tail, out.mainLength, data, emailText, out);
    // The length of the whitespace a walk over leaves passes before it meets a non-whitespace character or manual
    // text; whitespace is the leading (pattern /^\s*/) or trailing (/\s*$/) whitespace of each leaf.
    const walk = (leaves, whitespace) => {
      let length = 0;
      for (const leaf of leaves) {
        if (leaf.part.manual) return length;
        const chars = leaf.text.match(whitespace)[0].length;
        length += chars;
        if (chars < leaf.text.length) return length;
      }
      return length;
    };
    out.from = walk(main, /^\s*/);
    out.to = Math.max(out.from, out.mainLength - walk(main.slice().reverse(), /\s*$/));
    return out;
  }

  // The text of a laid out part as the email shows it.
  function shownText(out) {
    const joined = out.leaves.map(leaf => leaf.text).join('');
    return joined.slice(out.from, out.to) + joined.slice(out.mainLength);
  }

  // The position in the joined text of a position in the shown text: an edit boundary goes right after the shown
  // character before it (or right before the first shown character), never into the trimmed whitespace around it.
  function joinedPosition(out, shown) {
    const mainShown = out.to - out.from;
    const joinedOf = index => index < mainShown ? out.from + index : out.mainLength + index - mainShown;
    return shown === 0 ? (mainShown ? out.from : out.mainLength) : joinedOf(shown - 1) + 1;
  }

  // Replaces the joined text from a to b of the parts of a list that starts at `start` with manual text `inserted`
  // (null: delete only). The parts in the range are text; parts at its edges stay outside it, and an empty part at an
  // insertion point stays after the insertion. Manual text next to the insertion takes it in.
  function splice(list, start, a, b, inserted, data, emailText) {
    const before = [], after = [];
    let position = start;
    for (const part of list) {
      const partStart = position, partEnd = position + (part.type === 'block' ? blockLength(part, data, emailText) : partText(part, data, emailText).length);
      position = partEnd;
      if (part.type !== 'text') {
        if (partEnd < a || (partEnd === a && (partStart < a || a < b))) before.push(part);
        else after.push(part);
        continue;
      }
      if (partEnd < a || (partEnd === a && partStart < a)) before.push(part);
      else if (partStart > b || (partStart === b && partEnd > b)) after.push(part);
      else {
        const left = part.text.slice(0, Math.max(0, a - partStart)), right = part.text.slice(Math.max(0, Math.min(part.text.length, b - partStart)));
        if (left) before.push({...part, text: left});
        if (right) after.push({...part, text: right});
      }
    }
    if (inserted !== null) {
      const last = before[before.length - 1], next = after[0];
      if (last?.type === 'text' && last.manual) last.text += inserted;
      else if (next?.type === 'text' && next.manual) next.text = inserted + next.text;
      else before.push({type: 'text', text: inserted, manual: true});
    }
    list.splice(0, list.length, ...before, ...after);
  }

  // The length of the shown text of a condition.
  function blockLength(block, data, emailText) {
    const out = {leaves: [], blocks: []};
    return layout([block], 0, data, emailText, out);
  }

  // Replaces each part of the set in a list and in the branches of its conditions: a value or an added line with
  // manual text of its current text, a condition with its shown branch (whose parts are replaced in turn).
  function unbind(list, set, data, emailText) {
    const parts = [];
    for (const part of list) {
      if (part.type === 'block') {
        part.program = unbind(part.program, set, data, emailText);
        part.inverse = unbind(part.inverse, set, data, emailText);
        if (set.has(part)) parts.push(...shownBranch(part, data));
        else parts.push(part);
      } else if (set.has(part)) parts.push({type: 'text', text: partText(part, data, emailText), manual: true});
      else parts.push(part);
    }
    return parts;
  }

  // Applies a manual edit to the state: the shown text of `part` ('subject' or 'body') from `start` to `end` becomes
  // `inserted`.
  function applyEdit(state, part, start, end, inserted, data, emailText) {
    let out = partLayout(state, part, data, emailText);
    const a = joinedPosition(out, start), b = end > start ? joinedPosition(out, end) : a;
    const crosses = ({start: s, end: e}) => b > a ? (s < b && e > a) || (s === e && a < s && s < b) : s < a && a < e;
    const set = new Set([
      ...out.leaves.filter(leaf => leaf.part.type !== 'text' && crosses(leaf)).map(leaf => leaf.part),
      ...out.blocks.filter(block => b > a && crosses(block) && !(block.start <= a && b <= block.end)).map(block => block.part),
    ]);
    const lists = part === 'subject' ? ['subject'] : ['main', 'tail'];
    for (const name of lists) state[name] = unbind(state[name], set, data, emailText);
    out = partLayout(state, part, data, emailText);
    const inside = out.blocks.filter(({start: s, end: e}) => b > a ? s <= a && b <= e : s < a && a < e).pop();
    if (inside) {
      splice(shownBranch(inside.part, data), inside.start, a, b, inserted, data, emailText);
      return;
    }
    if (part === 'subject') {
      splice(state.subject, 0, a, b, inserted, data, emailText);
      return;
    }
    const intoMain = a < out.mainLength || (a === out.mainLength && a === b);
    if (b > a && a < out.mainLength && b > out.mainLength) {
      splice(state.tail, out.mainLength, a, b, null, data, emailText);
    }
    if (intoMain) splice(state.main, 0, a, Math.min(b, out.mainLength), inserted, data, emailText);
    else splice(state.tail, out.mainLength, a, b, inserted, data, emailText);
  }

  // The model of a state (see emailModel above) whose bound values take raw field values by key (see emailData).
  function modelOf(state, values, emailText) {
    const used = new Set(state.used);
    let data = emailData(used, values, emailText);
    return {
      // The subject and the email body as the email shows them.
      text() {
        return {subject: shownText(partLayout(state, 'subject', data, emailText)), body: shownText(partLayout(state, 'body', data, emailText))};
      },
      // Makes every bound value follow new raw field values; manual text stays.
      follow(newValues) {
        data = emailData(used, newValues, emailText);
      },
      // Applies a manual edit: the shown text of part ('subject' or 'body') from start to end becomes inserted.
      edit(part, start, end, inserted) {
        applyEdit(state, part, start, end, inserted, data, emailText);
        state.edited = true;
      },
      // Whether the email has manual edits.
      get edited() {
        return state.edited;
      },
      // The serialized model (see checkModel): its structure and literal text, without the values of its fields.
      toJSON() {
        return {fields: [...state.used], subject: serialize(state.subject), body: serialize(state.main), tail: serialize(state.tail)};
      },
    };
  }

  // Serialized parts: {t: text} for the template's text, {m: text} for manual text, {v: name} or {v: name, p: prefix}
  // for a value, {if: param, then: parts, else: parts} or {unless: …} for a condition and {add: kind} for an added line.
  function serialize(list) {
    return list.map(part => {
      if (part.type === 'text') return {[part.manual ? 'm' : 't']: part.text};
      if (part.type === 'value') return part.prefix === undefined ? {v: part.name} : {v: part.name, p: part.prefix};
      if (part.type === 'block') return {[part.helper]: part.param, then: serialize(part.program), else: serialize(part.inverse)};
      return {add: part.kind};
    });
  }

  const isString = value => typeof value === 'string';
  const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

  // Reads serialized parts back, or returns null when any of them is not a part as serialize() writes it. The tail
  // holds only manual text and added lines, the other lists no added lines.
  function deserialize(list, tail) {
    if (!Array.isArray(list)) return null;
    const parts = [];
    for (const item of list) {
      if (!isObject(item)) return null;
      const keys = Object.keys(item).sort().join();
      if (keys === 'm' && isString(item.m)) parts.push({type: 'text', text: item.m, manual: true});
      else if (tail) {
        if (keys !== 'add' || !addedKinds.includes(item.add)) return null;
        parts.push({type: 'added', kind: item.add});
      } else if (keys === 't' && isString(item.t)) parts.push({type: 'text', text: item.t, manual: false});
      else if (keys === 'v' && isString(item.v) && validVariable(item.v)) parts.push({type: 'value', name: item.v});
      else if (keys === 'p,v' && isString(item.v) && validVariable(item.v) && baseVariable(item.v) === 'start' && isString(item.p) && /^,\s*$/.test(item.p)) {
        parts.push({type: 'value', name: item.v, prefix: item.p});
      } else {
        const helper = blockHelpers.find(name => keys === ['else', name, 'then'].sort().join());
        if (!helper || !isString(item[helper]) || !validVariable(item[helper])) return null;
        const program = deserialize(item.then, false), inverse = deserialize(item.else, false);
        if (!program || !inverse) return null;
        parts.push({type: 'block', helper, param: item[helper], program, inverse});
      }
    }
    return parts;
  }

  // The state of a serialized model (see modelOf's toJSON), or null when it fails the check: an object with exactly
  // fields (field keys, as fields() lists them), subject, body and tail (serialized parts). A structure nested too
  // deeply to read fails it too.
  function readModel(json) {
    if (!isObject(json) || Object.keys(json).sort().join() !== 'body,fields,subject,tail') return null;
    if (!Array.isArray(json.fields) || !json.fields.every(key => isString(key) && validVariable(key) && baseVariable(key) === key && key !== 'block')) return null;
    let subject, main, tail;
    try {
      subject = deserialize(json.subject, false);
      main = deserialize(json.body, false);
      tail = deserialize(json.tail, true);
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
    if (!subject || !main || !tail) return null;
    return {used: [...json.fields], subject, main, tail, edited: true};
  }

  // A serialized model as plain data with only its known properties, or null when it fails the check (see readModel).
  function checkModel(json) {
    const state = readModel(json);
    return state && {fields: state.used, subject: serialize(state.subject), body: serialize(state.main), tail: serialize(state.tail)};
  }

  // The email model of a serialized model (see modelOf's toJSON), with manual edits, for raw field values by key, or
  // null when it fails the check (see readModel).
  function restoreModel(json, values, emailText) {
    const state = readModel(json);
    return state && modelOf(state, values, emailText);
  }

  // A copy of a checked serialized model with `map` applied to every literal text, the template's and the manual
  // text, in hidden branches too; the values of fields are not in it.
  function mapModelText(json, map) {
    const mapParts = list => list.map(item => {
      if (isString(item.t)) return {t: map(item.t)};
      if (isString(item.m)) return {m: map(item.m)};
      if (Array.isArray(item.then)) return {...item, then: mapParts(item.then), else: mapParts(item.else)};
      return {...item};
    });
    return {fields: [...json.fields], subject: mapParts(json.subject), body: mapParts(json.body), tail: mapParts(json.tail)};
  }

  // The email model of a subject and an email body that are all manual text: it has no bound values, and it counts as
  // edited.
  function textModel(subject, body) {
    return modelOf({used: [], subject: [{type: 'text', text: subject, manual: true}], main: [{type: 'text', text: body, manual: true}], tail: [], edited: true}, {}, {});
  }

  // The manual edit that turned the text `before` into `after`, as {start, end, text}: the range from start to end of
  // `before` became `text`. It comes from the selection the driver changed ({start, end} of the text before the input)
  // and the input type of the edit event: a deletion with a collapsed selection removes the characters before it
  // (input types ending in "Backward") or after it ("Forward"), any other input replaces the selection. When that does
  // not explain the change (an undo, a spelling replacement, no selection), the texts are compared: the range lies
  // between their common start and their common end.
  function editRange(before, after, selection, inputType = '') {
    const {start, end} = selection ?? {};
    if (Number.isInteger(start) && Number.isInteger(end) && 0 <= start && start <= end && end <= before.length) {
      const removed = before.length - after.length;
      let from = start, to = end;
      if (start === end && /^delete.*Backward$/.test(inputType)) from = end - removed;
      else if (start === end && /^delete.*Forward$/.test(inputType)) to = start + removed;
      const text = after.slice(from, after.length - (before.length - to));
      if (from >= 0 && from <= to && to <= before.length && before.slice(0, from) + text + before.slice(to) === after) return {start: from, end: to, text};
    }
    let common = 0;
    while (common < before.length && common < after.length && before[common] === after[common]) common++;
    let suffix = 0;
    while (suffix < before.length - common && suffix < after.length - common && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    return {start: common, end: before.length - suffix, text: after.slice(common, after.length - suffix)};
  }

  // The email model of a template for raw field values by key (see emailData), without manual edits: its text is
  // what email() generates for the same inputs.
  function emailModel(template, values, emailText) {
    const state = {
      used: fields(template.subject, template.body).visible,
      subject: partsOf(parseAsRendered(template.subject)),
      main: partsOf(parseAsRendered(template.body)),
      tail: addedLines(template.body).map(kind => ({type: 'added', kind})),
      edited: false,
    };
    return modelOf(state, values, emailText);
  }

  // The template variables left in generated text ("{{…}}" with no braces inside), once each in order of
  // appearance: the form refuses to send an email that has any, and the machine view lists them.
  function leftVariables(text) {
    return [...new Set(text.match(/\{\{[^{}]+\}\}/g))];
  }

  root.FlexTemplating = {variables, check, render, fields, interpolates, validDefault, email, emailModel, restoreModel, checkModel, mapModelText, textModel, editRange, leftVariables};
})(window);
