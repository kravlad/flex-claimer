// Email model format: the serialized form of an email model (see FlexEmailModel): its part kinds, writing a model
// out, reading one back with a strict structure check, and mapping the literal text of a serialized model. Built on
// the variable and added line names of templating.js (FlexTemplating). Shared by the email model, the share link and
// build; it does not depend on email-model.js, which loads after it.
(root => {
  'use strict';
  const {derived, blockHelpers, baseVariable, validVariable, isCheckbox, letThrough, fieldsOf, addedLineKinds} = root.FlexTemplating.forModel;

  const isString = value => typeof value === 'string';
  const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
  // Whether a serialized value may name its variable so: a checkbox is only for conditions, its value is never text.
  const isValueName = name => isString(name) && validVariable(name) && !isCheckbox(name);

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
  // hidesBefore, {m: text, a: true} with hidesAfter), {v: name} or {v: name, p: prefix} for a value (never a checkbox,
  // a prefix only for a start variable, a comma and whitespace), {if: param, then: parts, else: parts} or {unless: …}
  // for a condition and {add: kind} for an added line.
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
      read: item => isValueName(item.v) ? {type: 'value', name: item.v} : null,
    },
    {
      keys: 'p,v',
      inParts: true,
      inTail: false,
      matches: part => part.type === 'value' && part.prefix !== undefined,
      write: part => ({v: part.name, p: part.prefix}),
      read: item => isValueName(item.v) && baseVariable(item.v) === 'start' && isString(item.p) && /^,\s*$/.test(item.p) ? {type: 'value', name: item.v, prefix: item.p} : null,
    },
    ...blockHelpers.map(blockKind),
    {
      keys: 'add',
      inParts: false,
      inTail: true,
      matches: part => part.type === 'added',
      write: part => ({add: part.kind}),
      read: item => addedLineKinds.some(({kind}) => kind === item.add) ? {type: 'added', kind: item.add} : null,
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

  // The keys of the checkboxes that the conditions of a state (see readModel) reference, those in branches that are
  // not shown too.
  function checkboxKeys(state) {
    const keys = new Set();
    const visit = list => {
      for (const part of list) {
        if (part.type !== 'block') continue;
        if (isCheckbox(part.param)) keys.add(baseVariable(part.param));
        visit(part.program);
        visit(part.inverse);
      }
    };
    visit(state.subject);
    visit(state.main);
    return keys;
  }

  // The given variable values with an empty one for each hidden field, for the lines the app adds: a field that a state
  // (see readModel) references only in branches that conditions on checkboxes do not show for these values, as
  // FlexTemplating.shownFields() hides it. A field without any reference left (the driver deleted it, say) is not hidden.
  function withoutHidden(state, data) {
    const shown = new Set(), hidden = new Set();
    // Adds the fields the parts of a list reference to a set, those in the branches not shown to hidden.
    const visit = (list, into) => {
      for (const part of list) {
        const name = part.type === 'value' ? part.name : part.param;
        if (name) for (const field of fieldsOf(name)) into.add(field);
        if (part.type !== 'block') continue;
        const through = letThrough(part.helper, name, data[baseVariable(name)]);
        visit(part.program, through.program ? into : hidden);
        visit(part.inverse, through.inverse ? into : hidden);
      }
    };
    visit(state.subject, shown);
    visit(state.main, shown);
    return {...data, ...Object.fromEntries([...hidden].filter(field => !shown.has(field)).map(field => [field, '']))};
  }

  // serialize, readModel, checkboxKeys and withoutHidden are what the email model needs: serialize writes the parts
  // of a list (see partKinds) and readModel reads a serialized model back as a state {used, subject, main, tail,
  // edited}, or returns null when it fails the check. checkModel and mapModelText are for the share link.
  root.FlexEmailModelFormat = {serialize, readModel, checkboxKeys, withoutHidden, checkModel, mapModelText};
})(window);
