// Email model: an email that remembers its bound values and its manual edits, built on the email templating of
// templating.js (FlexTemplating) and Handlebars. Shared by the page, the share link and build.
(root => {
  'use strict';
  const {derived, blockHelpers, baseVariable, validVariable, fields, emailData, subjectData, addedKinds, addedLines, addedText} = root.FlexTemplating;

  // An email model: an email that remembers its bound values, so that they follow their fields after manual edits.
  // Its subject and email body are lists of parts that mirror the template's structure:
  //   {type: 'text', text, manual, hidesBefore, hidesAfter}  literal text: the template's (manual false) or the
  //                                 driver's (manual true); the driver's text with hidesBefore (hidesAfter) true hides
  //                                 the template whitespace right before (after) it (see below);
  //   {type: 'value', name, prefix} one variable reference (name as written, req: included); its text is the
  //                                 variable's value, after prefix (the comma that is dropped before an empty start);
  //   {type: 'block', helper, param, program, inverse}  an {{#if}} or {{#unless}} condition with both branches;
  //   {type: 'added', kind}         a line the app adds (see addedText), in the body's tail only.
  // The body is `main` (the template's body, whose template whitespace at the start and end is trimmed as
  // FlexTemplating.email() trims it) followed by `tail` (the added lines). A manual edit unbinds every value, added line or condition whose
  // own text it changes: a value or added line becomes manual text, a condition is replaced by its shown branch. Each
  // edit leaves manual text (empty for a deletion) where it happened, and manual text stops the trimming, so the text
  // the driver edited always reads as they left it. Text typed at the shown end of main while its trimmed whitespace
  // follows (the end of a condition that ends the body, say) goes after every part of main with hidesBefore: it stays
  // outside them, and it hides the template whitespace a walk backwards from it passes before it meets a
  // non-whitespace character or other manual text, so it reads as typed. Deleting all of it keeps hidesBefore on the
  // empty manual text left behind. Likewise, text typed at the shown start of main while its trimmed whitespace comes
  // before it (the start of a condition that starts the body, say) goes before every part of main with hidesAfter: it
  // hides the template whitespace a walk forwards from it passes, and deleting all of it keeps hidesAfter on the empty
  // manual text left behind, where text typed at the start again joins it.

  // Parses a template source as FlexTemplating.render() renders it: Handlebars applies its whitespace control once in
  // parse and once more when it compiles the parsed template.
  const parseAsRendered = source => root.Handlebars.parse(root.Handlebars.parse(source));

  // The parts of a parsed program. The comma before a {{start}} reference that FlexTemplating.render() drops for an
  // empty start is moved from the content before it into the value's prefix.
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

  // The text of a part that has no parts of its own. The text of a part depends on a context {data, emailText}: the
  // variable values by name (see valueOf) and the email's wording (see addedText); the functions below take it as
  // `context`.
  function partText(part, context) {
    if (part.type === 'text') return part.text;
    if (part.type === 'added') return addedText(part.kind, context.data, context.emailText);
    const value = valueOf(context.data, part.name);
    return part.prefix && value ? part.prefix + value : value;
  }

  // The branch of a condition that shows for the given variable values, as Handlebars chooses it.
  function shownBranch(block, data) {
    return Boolean(valueOf(data, block.param)) === (block.helper === 'if') ? block.program : block.inverse;
  }

  // Lays out the shown parts of a list from position `start`: leaves (parts without parts of their own) and blocks
  // (shown conditions), each with its list, its start and its end in the joined text. Returns the end.
  function layout(list, start, context, out) {
    let position = start;
    for (const part of list) {
      if (part.type === 'block') {
        const entry = {part, list, start: position};
        out.blocks.push(entry);
        position = layout(shownBranch(part, context.data), position, context, out);
        entry.end = position;
      } else {
        const text = partText(part, context);
        out.leaves.push({part, list, start: position, end: position + text.length, text});
        position += text.length;
      }
    }
    return position;
  }

  // The layout of a part of the email: for the subject, its list; for the body, main and tail one after the other,
  // with the bounds of main's trimmed template whitespace (hidden before `from` and from `to` on). `hiddenBefore` lists
  // the ranges of the joined text that manual text with hidesBefore hides: the whitespace a walk backwards from it
  // passes, each range ending where that text starts. `hiddenAfter` lists the ranges that manual text with hidesAfter
  // hides: the whitespace a walk forwards from it passes, each range starting where that text ends. `shown` lists the
  // ranges of the joined text the email shows, in order: everything but main's trimmed whitespace and the hiddenBefore
  // and hiddenAfter ranges.
  function partLayout(state, part, context) {
    const out = {leaves: [], blocks: []};
    if (part === 'subject') {
      out.length = layout(state.subject, 0, context, out);
      out.from = 0;
      out.to = out.mainLength = out.length;
      out.hiddenBefore = out.hiddenAfter = [];
      out.shown = [{start: 0, end: out.length}];
      return out;
    }
    out.mainLength = layout(state.main, 0, context, out);
    const main = out.leaves.slice();
    out.length = layout(state.tail, out.mainLength, context, out);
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
    out.hiddenBefore = main.filter(leaf => leaf.part.hidesBefore).map(leaf => ({start: leaf.start - walk(main.slice(0, main.indexOf(leaf)).reverse(), /\s*$/), end: leaf.start}));
    out.hiddenAfter = main.filter(leaf => leaf.part.hidesAfter).map(leaf => ({start: leaf.end, end: leaf.end + walk(main.slice(main.indexOf(leaf) + 1), /^\s*/)}));
    const hidden = [{start: 0, end: out.from}, ...out.hiddenBefore, ...out.hiddenAfter, {start: out.to, end: out.mainLength}].sort((x, y) => x.start - y.start);
    out.shown = [];
    let position = 0;
    for (const range of hidden) {
      if (range.start > position) out.shown.push({start: position, end: range.start});
      position = Math.max(position, range.end);
    }
    out.shown.push({start: position, end: out.length});
    return out;
  }

  // The text of a laid out part as the email shows it.
  function shownText(out) {
    const joined = out.leaves.map(leaf => leaf.text).join('');
    return out.shown.map(range => joined.slice(range.start, range.end)).join('');
  }

  // The position in the joined text of a position in the shown text: an edit boundary goes right after the shown
  // character before it (or right before the first shown character), never into the hidden whitespace around it.
  function joinedPosition(out, shown) {
    if (shown === 0) return (out.shown.find(range => range.end > range.start) ?? {start: out.mainLength}).start;
    let index = shown - 1;
    for (const range of out.shown) {
      if (index < range.end - range.start) return range.start + index + 1;
      index -= range.end - range.start;
    }
    return out.length;
  }

  // Replaces the joined text from a to b of the parts of a list that starts at `start` with manual text `inserted`
  // (null: delete only). The parts in the range are text; parts at its edges stay outside it, and an empty part at an
  // insertion point stays after the insertion. Manual text next to the insertion takes it in. When the range removes
  // manual text with hidesBefore from its start to its end, the inserted text takes over its hidesBefore, so the
  // whitespace it hid stays hidden; the same holds for hidesAfter when the range removes such text from its start to
  // its end (hidesBefore wins when it does both).
  function splice(list, start, a, b, inserted, context) {
    const before = [], after = [];
    let position = start, hides = false, hidesAfter = false;
    for (const part of list) {
      const partStart = position, partEnd = position + (part.type === 'block' ? blockLength(part, context) : partText(part, context).length);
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
        if (part.hidesBefore && partStart === a && !right) hides = true;
        if (part.hidesAfter && partEnd === b && !left) hidesAfter = true;
      }
    }
    if (inserted !== null) {
      const last = before[before.length - 1], next = after[0];
      if (last?.type === 'text' && last.manual && !hidesAfter) last.text += inserted;
      else if (next?.type === 'text' && next.manual && !hides) next.text = inserted + next.text;
      else if (hides) before.push({type: 'text', text: inserted, manual: true, hidesBefore: true});
      else before.push(hidesAfter ? {type: 'text', text: inserted, manual: true, hidesAfter: true} : {type: 'text', text: inserted, manual: true});
    }
    list.splice(0, list.length, ...before, ...after);
  }

  // The length of the shown text of a condition.
  function blockLength(block, context) {
    const out = {leaves: [], blocks: []};
    return layout([block], 0, context, out);
  }

  // Replaces each part of the set in a list and in the branches of its conditions: a value or an added line with
  // manual text of its current text, a condition with its shown branch (whose parts are replaced in turn).
  function unbind(list, set, context) {
    const parts = [];
    for (const part of list) {
      if (part.type === 'block') {
        part.program = unbind(part.program, set, context);
        part.inverse = unbind(part.inverse, set, context);
        if (set.has(part)) parts.push(...shownBranch(part, context.data));
        else parts.push(part);
      } else if (set.has(part)) parts.push({type: 'text', text: partText(part, context), manual: true});
      else parts.push(part);
    }
    return parts;
  }

  // Applies a manual edit to the state: the shown text of `part` ('subject' or 'body') from `start` to `end` becomes
  // `inserted`.
  function applyEdit(state, part, start, end, inserted, context) {
    let out = partLayout(state, part, context);
    // An edit that starts right before whitespace hidden by manual text with hidesBefore starts at that text: the
    // whitespace stays hidden before it, and the edit stays out of the parts before the whitespace. Likewise an edit
    // that ends right after whitespace hidden by manual text with hidesAfter ends at that text, and an insertion there
    // goes to that text.
    let a = joinedPosition(out, start);
    a = out.hiddenBefore.find(range => range.start === a && range.end > a)?.end ?? a;
    let b = end > start ? joinedPosition(out, end) : a;
    b = out.hiddenAfter.find(range => range.end === b && range.start < b)?.start ?? b;
    if (end === start) a = b;
    const crosses = ({start: s, end: e}) => b > a ? (s < b && e > a) || (s === e && a < s && s < b) : s < a && a < e;
    const set = new Set([
      ...out.leaves.filter(leaf => leaf.part.type !== 'text' && crosses(leaf)).map(leaf => leaf.part),
      ...out.blocks.filter(block => b > a && crosses(block) && !(block.start <= a && b <= block.end)).map(block => block.part),
    ]);
    const lists = part === 'subject' ? ['subject'] : ['main', 'tail'];
    for (const name of lists) state[name] = unbind(state[name], set, context);
    out = partLayout(state, part, context);
    // Text typed at the shown end of main, before its trimmed whitespace (the end of a condition, say), goes after
    // every part of main, so it stays outside them; it hides that whitespace to read as typed.
    if (part === 'body' && a === b && a === out.to && out.to < out.mainLength) {
      state.main.push({type: 'text', text: inserted, manual: true, hidesBefore: true});
      return;
    }
    // Text typed at the shown start of main, after its trimmed whitespace (the start of a condition, say), goes before
    // every part of main, so it stays outside them; it hides that whitespace to read as typed.
    if (part === 'body' && a === b && a === out.from && out.from > 0) {
      state.main.unshift({type: 'text', text: inserted, manual: true, hidesAfter: true});
      return;
    }
    const inside = out.blocks.filter(({start: s, end: e}) => b > a ? s <= a && b <= e : s < a && a < e).pop();
    if (inside) {
      splice(shownBranch(inside.part, context.data), inside.start, a, b, inserted, context);
      return;
    }
    if (part === 'subject') {
      splice(state.subject, 0, a, b, inserted, context);
      return;
    }
    const intoMain = a < out.mainLength || (a === out.mainLength && a === b);
    if (b > a && a < out.mainLength && b > out.mainLength) {
      splice(state.tail, out.mainLength, a, b, null, context);
    }
    if (intoMain) splice(state.main, 0, a, Math.min(b, out.mainLength), inserted, context);
    else splice(state.tail, out.mainLength, a, b, inserted, context);
  }

  // The model of a state (see emailModel above) whose bound values take raw field values by key (see emailData).
  function modelOf(state, values, emailText) {
    const used = new Set(state.used);
    let data = emailData(used, values, emailText);
    // The context of a part: the subject's variable values are one line, as FlexTemplating.email() writes them (see
    // subjectData).
    const contextOf = part => ({data: part === 'subject' ? subjectData(data) : data, emailText});
    return {
      // The subject and the email body as the email shows them.
      text() {
        return {subject: shownText(partLayout(state, 'subject', contextOf('subject'))), body: shownText(partLayout(state, 'body', contextOf('body')))};
      },
      // Makes every bound value follow new raw field values; manual text stays.
      follow(newValues) {
        data = emailData(used, newValues, emailText);
      },
      // Applies a manual edit: the shown text of part ('subject' or 'body') from start to end becomes inserted. An
      // edit that changes nothing (an empty range with nothing inserted) is no manual edit and leaves the model as is.
      edit(part, start, end, inserted) {
        if (start === end && inserted === '') return;
        applyEdit(state, part, start, end, inserted, contextOf(part));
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

  const isString = value => typeof value === 'string';
  const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);

  // The kind of serialized manual text that hides the whitespace next to it: {m: text, <key>: true}, for a part of
  // manual text with `hides` (hidesBefore or hidesAfter) set.
  const hidingTextKind = (key, hides) => ({
    keys: ['m', key].sort().join(),
    inParts: true,
    inTail: false,
    matches: part => part.type === 'text' && part[hides],
    write: part => ({m: part.text, [key]: true}),
    read: item => isString(item.m) && item[key] === true ? {type: 'text', text: item.m, manual: true, [hides]: true} : null,
  });

  // The kind of serialized condition {<helper>: param, then: parts, else: parts}.
  const blockKind = helper => ({
    keys: ['else', helper, 'then'].sort().join(),
    inParts: true,
    inTail: false,
    matches: part => part.type === 'block' && part.helper === helper,
    write: part => ({[helper]: part.param, then: serialize(part.program), else: serialize(part.inverse)}),
    read: item => {
      if (!isString(item[helper]) || !validVariable(item[helper])) return null;
      const program = deserializeParts(item.then), inverse = deserializeParts(item.else);
      return program && inverse ? {type: 'block', helper, param: item[helper], program, inverse} : null;
    },
  });

  // The serialized part kinds, the one place that defines their shapes. A part is written as the first kind whose
  // `matches` accepts it (`write` makes its item); an item is read as the kind whose `keys` (the item's keys, sorted
  // and joined by commas) it has exactly (`read` makes the part, or returns null when the values of the item are not
  // valid). `inParts` / `inTail` tell where the kind may be read: in the lists of the subject, the body and the
  // branches of conditions, or in the tail, which holds only manual text without hidesBefore or hidesAfter and added
  // lines. The kinds are {t: text} for the template's text, {m: text} for manual text ({m: text, h: true} with
  // hidesBefore, {m: text, a: true} with hidesAfter), {v: name} or {v: name, p: prefix} for a value (a prefix only
  // for a start variable, a comma and whitespace), {if: param, then: parts, else: parts} or {unless: …} for a condition
  // and {add: kind} for an added line.
  const partKinds = [
    hidingTextKind('h', 'hidesBefore'),
    hidingTextKind('a', 'hidesAfter'),
    {
      keys: 'm',
      inParts: true,
      inTail: true,
      matches: part => part.type === 'text' && part.manual,
      write: part => ({m: part.text}),
      read: item => isString(item.m) ? {type: 'text', text: item.m, manual: true} : null,
    },
    {
      keys: 't',
      inParts: true,
      inTail: false,
      matches: part => part.type === 'text' && !part.manual,
      write: part => ({t: part.text}),
      read: item => isString(item.t) ? {type: 'text', text: item.t, manual: false} : null,
    },
    {
      keys: 'v',
      inParts: true,
      inTail: false,
      matches: part => part.type === 'value' && part.prefix === undefined,
      write: part => ({v: part.name}),
      read: item => isString(item.v) && validVariable(item.v) ? {type: 'value', name: item.v} : null,
    },
    {
      keys: 'p,v',
      inParts: true,
      inTail: false,
      matches: part => part.type === 'value' && part.prefix !== undefined,
      write: part => ({v: part.name, p: part.prefix}),
      read: item => isString(item.v) && validVariable(item.v) && baseVariable(item.v) === 'start' && isString(item.p) && /^,\s*$/.test(item.p) ? {type: 'value', name: item.v, prefix: item.p} : null,
    },
    ...blockHelpers.map(blockKind),
    {
      keys: 'add',
      inParts: false,
      inTail: true,
      matches: part => part.type === 'added',
      write: part => ({add: part.kind}),
      read: item => addedKinds.includes(item.add) ? {type: 'added', kind: item.add} : null,
    },
  ];

  // Serialized parts of a list (see partKinds).
  function serialize(list) {
    return list.map(part => partKinds.find(kind => kind.matches(part)).write(part));
  }

  // The kinds that may be read in the lists of the subject, the body and the branches of conditions, and in the tail,
  // by their keys (see partKinds).
  const partsKindsByKeys = new Map(partKinds.filter(kind => kind.inParts).map(kind => [kind.keys, kind]));
  const tailKindsByKeys = new Map(partKinds.filter(kind => kind.inTail).map(kind => [kind.keys, kind]));

  // Reads serialized parts back as the given kinds (see partKinds), or returns null when any of them is not a part as
  // serialize() writes it.
  function deserialize(list, kindsByKeys) {
    if (!Array.isArray(list)) return null;
    const parts = [];
    for (const item of list) {
      if (!isObject(item)) return null;
      const part = kindsByKeys.get(Object.keys(item).sort().join())?.read(item);
      if (!part) return null;
      parts.push(part);
    }
    return parts;
  }

  // Reads the serialized parts of the subject, the body or a branch of a condition, or returns null when any of them
  // is not a part as serialize() writes it (these lists hold no added lines).
  function deserializeParts(list) {
    return deserialize(list, partsKindsByKeys);
  }

  // Reads the serialized parts of the tail, or returns null when any of them is not a part as serialize() writes it
  // (the tail holds only manual text without hidesBefore or hidesAfter and added lines).
  function deserializeTail(list) {
    return deserialize(list, tailKindsByKeys);
  }

  // The state of a serialized model (see modelOf's toJSON), or null when it fails the check: an object with exactly
  // fields (field keys, as fields() lists them), subject, body and tail (serialized parts). A structure nested too
  // deeply to read fails it too.
  function readModel(json) {
    if (!isObject(json) || Object.keys(json).sort().join() !== 'body,fields,subject,tail') return null;
    if (!Array.isArray(json.fields) || !json.fields.every(key => isString(key) && validVariable(key) && baseVariable(key) === key && !Object.hasOwn(derived, key))) return null;
    let subject, main, tail;
    try {
      subject = deserializeParts(json.subject);
      main = deserializeParts(json.body);
      tail = deserializeTail(json.tail);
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
      if (isString(item.m)) return item.h ? {m: map(item.m), h: true} : item.a ? {m: map(item.m), a: true} : {m: map(item.m)};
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
  // what FlexTemplating.email() generates for the same inputs.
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

  root.FlexEmailModel = {emailModel, restoreModel, checkModel, mapModelText, textModel, editRange};
})(window);
