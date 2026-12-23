// Email model: an email that remembers its bound values and its manual edits, built on the email templating of
// templating.js (FlexTemplating) and Handlebars, and on the serialized model format of email-model-format.js
// (FlexEmailModelFormat). Shared by the page, the share link and build.
(root => {
  'use strict';
  const {fields} = root.FlexTemplating;
  const {serialize, readModel} = root.FlexEmailModelFormat;
  const {baseVariable, emailData, subjectData, addedLines, addedText, splitStartComma} = root.FlexTemplating.forModel;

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
  // empty start (see splitStartComma) is moved from the content before it into the value's prefix.
  function partsOf(program) {
    const parts = [];
    program.body.forEach((node, index) => {
      if (node.type === 'ContentStatement') parts.push({type: 'text', text: node.value, manual: false});
      else if (node.type === 'MustacheStatement') {
        const value = {type: 'value', name: node.path.original};
        const previous = parts[parts.length - 1];
        if (baseVariable(value.name) === 'start' && program.body[index - 1]?.type === 'ContentStatement') {
          const {text, comma} = splitStartComma(previous.text);
          if (comma) {
            value.prefix = comma;
            previous.text = text;
          }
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

  // Replaces the joined text of the parts of a list that starts at `start`, from range.start to range.end, with manual
  // text range.text (null: delete only). The parts in the range are text; parts at its edges stay outside it, and an empty part at an
  // insertion point stays after the insertion. Manual text next to the insertion takes it in. When the range removes
  // manual text with hidesBefore from its start to its end, the inserted text takes over its hidesBefore, so the
  // whitespace it hid stays hidden; the same holds for hidesAfter when the range removes such text from its start to
  // its end (hidesBefore wins when it does both).
  function splice(list, start, range, context) {
    const {start: a, end: b, text: inserted} = range;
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

  // Applies a manual edit to the state: the shown text of `part` ('subject' or 'body') from range.start to range.end
  // becomes range.text. The range is {start, end, text} (see FlexEmailModel.editRange); it is not changed.
  function applyEdit(state, part, range, context) {
    const {start, end, text} = range;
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
      state.main.push({type: 'text', text, manual: true, hidesBefore: true});
      return;
    }
    // Text typed at the shown start of main, after its trimmed whitespace (the start of a condition, say), goes before
    // every part of main, so it stays outside them; it hides that whitespace to read as typed.
    if (part === 'body' && a === b && a === out.from && out.from > 0) {
      state.main.unshift({type: 'text', text, manual: true, hidesAfter: true});
      return;
    }
    const inside = out.blocks.filter(({start: s, end: e}) => b > a ? s <= a && b <= e : s < a && a < e).pop();
    if (inside) {
      splice(shownBranch(inside.part, context.data), inside.start, {start: a, end: b, text}, context);
      return;
    }
    if (part === 'subject') {
      splice(state.subject, 0, {start: a, end: b, text}, context);
      return;
    }
    const intoMain = a < out.mainLength || (a === out.mainLength && a === b);
    if (b > a && a < out.mainLength && b > out.mainLength) {
      splice(state.tail, out.mainLength, {start: a, end: b, text: null}, context);
    }
    if (intoMain) splice(state.main, 0, {start: a, end: Math.min(b, out.mainLength), text}, context);
    else splice(state.tail, out.mainLength, {start: a, end: b, text}, context);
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
      // Applies a manual edit: the shown text of part ('subject' or 'body') from range.start to range.end becomes
      // range.text (range: {start, end, text}, as FlexEmailModel.editRange returns it). An edit that changes nothing
      // (an empty range with nothing inserted) is no manual edit and leaves the model as is.
      edit(part, range) {
        if (range.start === range.end && range.text === '') return;
        applyEdit(state, part, range, contextOf(part));
        state.edited = true;
      },
      // Whether the email has manual edits.
      get edited() {
        return state.edited;
      },
      // The serialized model (see FlexEmailModelFormat.checkModel): its structure and literal text, without the values of its fields.
      toJSON() {
        return {fields: [...state.used], subject: serialize(state.subject), body: serialize(state.main), tail: serialize(state.tail)};
      },
    };
  }

  // The email model of a serialized model (see modelOf's toJSON), with manual edits, for raw field values by key, or
  // null when it fails the check (see readModel).
  function restoreModel(json, values, emailText) {
    const state = readModel(json);
    return state && modelOf(state, values, emailText);
  }

  // The email model of a subject and an email body that are all manual text: it has no bound values, and it counts as
  // edited.
  function textModel(subject, body) {
    return modelOf({used: [], subject: [{type: 'text', text: subject, manual: true}], main: [{type: 'text', text: body, manual: true}], tail: [], edited: true}, {}, {});
  }

  // The email model of an email without a template that nobody has written yet: it is empty, the app adds no lines to
  // it, and it counts as edited only after a manual edit.
  function emptyModel() {
    return modelOf({used: [], subject: [], main: [], tail: [], edited: false}, {}, {});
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

  root.FlexEmailModel = {emailModel, restoreModel, textModel, emptyModel, editRange};
})(window);
