// Share link encoding: the page's draft travels in the URL fragment as compressed JSON. The module also
// builds and formats the machine view of an agent link from the email a link carries.
// Pure data in and out; every web API is read from root at call time so tests can withhold it.
// Field formats come from root.FlexTemplating, serialized email models are checked by root.FlexEmailModelFormat and own
// template ids by root.FlexOwnTemplates.isId, all read at call time, so templating.js, email-model-format.js and
// own-templates.js load first.
(root => {
  'use strict';

  // FNV-1a 32-bit over the UTF-16 code units of the subject and body joined by a newline.
  // Returns 8 lowercase hex chars; the page compares it to detect a changed built-in template.
  function fingerprint(subject, body) {
    const text = `${subject}\n${body}`;
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  // Calls replace with the trimmed name; an empty or whitespace-only name leaves the text unchanged.
  function ifNamed(text, name, replace) {
    const trimmed = name.trim();
    return trimmed ? replace(trimmed) : text;
  }

  // The sender's name never travels: before encoding, every whole-word occurrence of the trimmed name becomes {{name}}
  // or another replacement (as String.replace takes it); a letter or digit (any script) next to it makes another word.
  function replaceName(text, name, replacement = '{{name}}') {
    return ifNamed(text, name, trimmed => {
      const escaped = trimmed.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
      return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'gu'), replacement);
    });
  }

  // The receiver's own trimmed name fills every {{name}} placeholder of an opened link.
  // Without a name the placeholder stays visible, so the receiver sees what is missing.
  function fillName(text, name) {
    return ifNamed(text, name, trimmed => text.split('{{name}}').join(trimmed));
  }

  // replaceName and fillName for every literal text of a serialized email model (see FlexEmailModelFormat.checkModel),
  // hidden branches included; its bound values carry no text, so the receiver's own name fills them.
  const replaceModelName = (model, name) => root.FlexEmailModelFormat.mapModelText(model, text => replaceName(text, name));
  const fillModelName = (model, name) => root.FlexEmailModelFormat.mapModelText(model, text => fillName(text, name));

  // Runs bytes through a CompressionStream or DecompressionStream and collects the output.
  // Rejects when the stream fails, e.g. on cut or corrupt deflate data.
  async function runStream(Stream, bytes) {
    const stream = new Stream('deflate');
    const writer = stream.writable.getWriter();
    // Write and read concurrently; a failure surfaces through the reader, so these are muted.
    writer.write(bytes).catch(() => {});
    writer.close().catch(() => {});
    const reader = stream.readable.getReader(), chunks = [];
    let length = 0;
    for (let result = await reader.read(); !result.done; result = await reader.read()) {
      chunks.push(result.value);
      length += result.value.length;
    }
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      output.set(chunk, offset);
      offset += chunk.length;
    }
    return output;
  }

  // base64url without padding; bytes are passed to btoa in chunks to stay under argument limits.
  function toBase64Url(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return root.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // Returns null when the text is not unpadded base64url.
  function fromBase64Url(text) {
    if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) return null;
    const binary = root.atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, char => char.charCodeAt(0));
  }

  // Serializes the page's draft into a fragment without '#': 'v1.' + deflated JSON, or
  // 'v1u.' + plain JSON where the browser has no CompressionStream. It does not validate the state.
  async function encode(state) {
    const json = new root.TextEncoder().encode(JSON.stringify(state));
    if (!root.CompressionStream) return `v1u.${toBase64Url(json)}`;
    return `v1.${toBase64Url(await runStream(root.CompressionStream, json))}`;
  }

  // The decode result for a link that opens nothing: an empty state and its one problem.
  const rejected = problem => ({state: {}, problems: [problem]});
  // A JSON object, not null or an array.
  const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
  const isString = value => typeof value === 'string';

  // Checks one field entry. Keys are standard or custom field names (the fields checker drops the name
  // before this check). Values follow the field formats of templating.js (date, start and end as the page's inputs hold them).
  function validField(key, value) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || !isString(value)) return false;
    return root.FlexTemplating.validDefault(key, value);
  }

  // The parts of a state, each with its check and its label. Each part of a decoded state is checked on its own:
  // check returns the part as plain data with only its known properties, or undefined when the part is invalid,
  // and may also keep the valid entries of a part and add a problem for each entry it drops. The label names a
  // part that could not be restored (an English text the page translates, see texts.parts).
  const stateParts = {
    // A built-in template travels as its key and fingerprint; an edited one carries its sources, and an own template
    // also its name (opened trimmed) and, when the sender's template is stored, its id (16 lowercase hex characters, as
    // own template ids are). A name that is not a string, is empty after trimming, or comes with a built-in marker is
    // damaged, and so is an id that is not valid or comes without a name, so the part is not restored. Whether the key
    // exists or the sources are valid templates is left to the page; the length of a name is not checked, the name
    // rules apply when it is saved.
    template: {
      label: 'template',
      check(value) {
        if (!isObject(value) || !isString(value.key) || !value.key) return undefined;
        const named = Object.hasOwn(value, 'name');
        if (named && !(isString(value.name) && value.name.trim())) return undefined;
        if (Object.hasOwn(value, 'id') && !(named && root.FlexOwnTemplates.isId(value.id))) return undefined;
        if (isString(value.builtin) && /^[0-9a-f]{8}$/.test(value.builtin)) return named ? undefined : {key: value.key, builtin: value.builtin};
        if (!isString(value.subject) || !isString(value.body)) return undefined;
        return {key: value.key, ...named && {name: value.name.trim()}, ...Object.hasOwn(value, 'id') && {id: value.id}, subject: value.subject, body: value.body};
      },
    },
    // Field values by key; each entry is checked on its own so one bad value drops only itself.
    // A name entry is dropped silently: the sender's name never travels.
    fields: {
      label: 'field values',
      check(value, problems) {
        if (!isObject(value)) return undefined;
        const fields = {};
        for (const [key, entry] of Object.entries(value)) {
          if (key === 'name') continue;
          if (!validField(key, entry)) problems.push({part: 'field', key});
          else fields[key] = entry;
        }
        return fields;
      },
    },
    // The subject and body as the sender edited them by hand, and the serialized email model they came from (model,
    // see FlexEmailModelFormat.checkModel), which links made before bound values lack. A model that fails its check is
    // dropped on its own with a boundValues problem: the manual edits then open as text.
    edits: {
      label: 'manual edits',
      check(value, problems) {
        if (!isObject(value) || !isString(value.subject) || !isString(value.body)) return undefined;
        const edits = {subject: value.subject, body: value.body};
        if (!Object.hasOwn(value, 'model')) return edits;
        const model = root.FlexEmailModelFormat.checkModel(value.model);
        if (model) edits.model = model;
        else problems.push({part: 'boundValues'});
        return edits;
      },
    },
    // Which recipient checkboxes are on, and the custom address as typed.
    recipients: {
      label: 'recipients',
      check(value) {
        if (!isObject(value) || !isString(value.address)) return undefined;
        const {support, jeff, custom, address} = value;
        if (![support, jeff, custom].every(flag => typeof flag === 'boolean')) return undefined;
        return {support, jeff, custom, address};
      },
    },
    // The email the sender's page generated: recipient addresses, subject and body.
    email: {
      label: 'generated email',
      check(value) {
        if (!isObject(value) || !Array.isArray(value.to) || !value.to.every(isString)) return undefined;
        if (!isString(value.subject) || !isString(value.body)) return undefined;
        return {to: [...value.to], subject: value.subject, body: value.body};
      },
    },
  };

  // English source texts of what the page tells about an opened link, for the page to translate: a link that
  // opens nothing by its problem part, the template notes by the ids openTemplate returns, how a part that
  // could not be restored is named (the labels of stateParts, and boundValues for the model of the manual
  // edits), the name of one field, with {key} for its key, the start of the line that lists the parts not
  // restored, and the status after copying a link, by the kind of link the copy menu copies.
  const texts = {
    unreadable: {
      link: 'This link is damaged or incomplete and could not be opened.',
      version: 'This link was made by an unknown version of the page and could not be opened.',
      compression: 'This browser cannot decompress this link, so it could not be opened.',
    },
    notes: {
      templateUpdated: 'The template was updated after this link was made. The email may differ from what the sender saw.',
      typeRemoved: 'The issue type from this link no longer exists. Its template opened as “Other issue”.',
    },
    parts: {...Object.fromEntries(Object.entries(stateParts).map(([part, {label}]) => [part, label])), boundValues: 'bound values'},
    field: 'field “{key}”',
    partly: 'Some parts of this link could not be restored: ',
    copied: {
      share: 'Share link copied. It contains the data you entered, so share it only with people you trust.',
      agent: 'JSON link copied. It contains the data you entered, so share it only with people you trust.',
      text: 'Text link copied. It contains the data you entered, so share it only with people you trust.',
    },
  };

  // Reads a fragment back into {state, problems}. Never throws: a link that cannot be read at
  // all yields an empty state with one problem of part 'link', 'version' or 'compression'.
  async function decode(fragment) {
    const match = /^#?v(\d+)(u?)\.(.+)$/.exec(fragment);
    if (!match) return rejected({part: 'link'});
    const [, version, uncompressed, data] = match;
    if (version !== '1') return rejected({part: 'version', version});
    if (!uncompressed && !root.DecompressionStream) return rejected({part: 'compression'});
    const raw = fromBase64Url(data);
    if (!raw) return rejected({part: 'link'});
    let state;
    try {
      const bytes = uncompressed ? raw : await runStream(root.DecompressionStream, raw);
      state = JSON.parse(new root.TextDecoder('utf-8', {fatal: true}).decode(bytes));
    } catch {
      return rejected({part: 'link'});
    }
    if (!isObject(state)) return rejected({part: 'link'});
    const result = {}, problems = [];
    for (const [part, {check}] of Object.entries(stateParts)) {
      if (!Object.hasOwn(state, part)) continue;
      const value = check(state[part], problems);
      if (value === undefined) problems.push({part});
      else result[part] = value;
    }
    return {state: result, problems};
  }

  // The key an own template travels under: the key of the built-in “Other issue” type, so that a page without own
  // templates opens the link's text as an edit of “Other issue” instead of failing on an unknown type.
  const ownTemplateKey = 'custom';

  // Decides how the page opens a decoded template, given the built-in templates by key; template text is
  // checked with FlexTemplating.check. Returns plain data: the key to select, the template that the type opens
  // with on this page only, instead of its built-in template, and a note id when the page should tell
  // something ('templateUpdated': the built-in text changed since the link was made; 'typeRemoved': the text
  // of a type that no longer exists opened as the built-in “Other issue” template, key 'custom'). Text that fails
  // the check, or a built-in marker
  // of a type that no longer exists, is not restored: the result holds a template problem alone, without a key,
  // whether or not the type exists. A named template (an own template of the sender) stands for no issue type,
  // whatever its key: it opens as {name, template} without a key or note, plus the link's id when it carries one,
  // and text that fails the check as a problem alone.
  function openTemplate(template, builtins) {
    if (template.name !== undefined) {
      if (root.FlexTemplating.check(template.subject, template.body)) return {problem: {part: 'template'}};
      return {name: template.name, ...template.id !== undefined && {id: template.id}, template: {subject: template.subject, body: template.body}};
    }
    const known = Object.hasOwn(builtins, template.key);
    if (template.builtin ? !known : root.FlexTemplating.check(template.subject, template.body)) return {problem: {part: 'template'}};
    if (!template.builtin) {
      const opened = {key: known ? template.key : 'custom', template: {subject: template.subject, body: template.body}};
      if (!known) opened.note = 'typeRemoved';
      return opened;
    }
    const builtin = builtins[template.key];
    const opened = {key: template.key, template: {subject: builtin.subject, body: builtin.body}};
    if (template.builtin !== fingerprint(builtin.subject, builtin.body)) opened.note = 'templateUpdated';
    return opened;
  }

  // The problems of the machine view. They are always English, whatever the interface language, so agents get stable text.
  const machineTexts = {
    missing: 'Required field “{key}” is empty.',
    anyGroup: 'At least one of these fields must be ticked or filled in: {list}.',
    variables: 'The email still contains template variables: {list}.',
    noRecipient: 'No recipient is selected.',
    mismatch: 'The stored email differs from what the current template generates.',
    none: 'The address holds no share link.',
  };

  // The line that names the parts of a link that could not be restored, for the form notice and the machine view:
  // parts are decode or openTemplate problems of single parts; translate turns each English text of texts into the
  // reader's language (English as is by default).
  function describeParts(parts, translate = text => text) {
    const name = ({part, key}) => part === 'field' ? translate(texts.field).replace('{key}', key) : translate(texts.parts[part]);
    return translate(texts.partly) + parts.map(name).join(', ');
  }

  // Whether a decode problem kept the whole link from opening ('link', 'version', 'compression'), rather than one part.
  const isWholeLinkProblem = ({part}) => Object.hasOwn(texts.unreadable, part);

  // The first problem that kept the whole link from opening, or undefined when the link opened at least in part.
  const wholeLinkProblem = problems => problems.find(isWholeLinkProblem);

  // The template variables left in the text, as the form's send check finds them (FlexTemplating.leftVariables);
  // the name placeholder is not counted, as an agent may sign the email itself.
  function leftVariables(text) {
    return root.FlexTemplating.leftVariables(text).filter(variable => variable !== '{{name}}');
  }

  // What the machine view needs from a decoded link ({state, problems} from decode), from the link and the templates
  // alone, as the form would open it: the template openTemplate chooses and its defaults for the fields the link
  // lacks. builtins: the built-in templates by key; emailText: the text FlexTemplating.email adds; name: the saved
  // name. The email is regenerated with the name as the stored one carries it (the placeholder, or none), so the
  // names never differ; an edited email is not compared. The name is never missing: the agent may sign the {{name}}
  // placeholder. Returns machineOutput's input: {name, problems} for a link not opened as a whole, else the stored
  // email too, the empty required fields (missing), mismatch (none and false without a template that opens), anyGroup
  // (the unfilled shown any: fields; with the name only if a stored, unedited email lacks one that the template would
  // show) and notes: ['typeRemoved'] when a removed type's text opened as “Other issue” ('templateUpdated': mismatch).
  function machineInput({state: {template, fields = {}, edits, email}, problems}, {builtins, name, emailText}) {
    if (wholeLinkProblem(problems)) return {name, problems};
    const opened = template ? openTemplate(template, builtins) : {};
    const active = opened.template;
    const result = {name, email, problems: opened.problem ? [opened.problem, ...problems] : problems};
    if (!active) return {...result, missing: [], mismatch: false};
    const storedSignature = email && `${email.subject}\n${email.body}`.includes('{{name}}') ? '{{name}}' : '';
    const values = {...root.FlexTemplating.fields(active.subject, active.body).defaults};
    for (const [field, value] of Object.entries(fields)) values[field] = fillName(value, storedSignature);
    values.name = storedSignature;
    const generated = root.FlexTemplating.email(active, values, emailText), shown = root.FlexTemplating.shownFields(active, values);
    const signed = root.FlexTemplating.email(active, {...values, name: '{{name}}'}, emailText);
    const tellsName = email && !edits && `${signed.subject}\n${signed.body}`.includes('{{name}}');
    return {
      ...result,
      ...opened.note === 'typeRemoved' && {notes: ['typeRemoved']},
      ...root.FlexTemplating.unfilledGroup(shown, values) && (tellsName || !shown.any.includes('name')) && {anyGroup: shown.any},
      missing: shown.required.filter(field => field !== 'name' && !(values[field] ?? '').trim()),
      mismatch: !!email && !edits && (generated.subject !== email.subject || generated.body !== email.body),
    };
  }

  // The machine view of an agent link: the email stored in the link, the saved name filling {{name}} (else it stays),
  // whether it is ready to send, and what keeps it from that. problems holds what decode and openTemplate report; noLink
  // tells that the address holds no link. Without the email part the email is empty, and a link that was read names it
  // among the parts not restored. notes are ids of texts.notes, each adding its text. missing holds the required fields
  // left empty, anyGroup the fields of which none is filled in though one must be, mismatch whether the stored email differs
  // from what the template generates; notes and mismatch are warnings that leave complete as it is. Returns plain data:
  // {to, subject, body, name, complete, problems}, the shape of "Copy as JSON object" plus three keys.
  function machineOutput({email: storedEmail, name = '', noLink = false, problems: linkProblems = [], notes = [], missing = [], anyGroup = [], mismatch = false}) {
    const email = storedEmail ?? {to: [], subject: '', body: ''};
    const subject = fillName(email.subject, name), body = fillName(email.body, name);
    const problems = noLink ? [machineTexts.none] : [];
    const whole = linkProblems.filter(isWholeLinkProblem);
    for (const {part} of whole) problems.push(texts.unreadable[part]);
    const parts = linkProblems.filter(problem => !isWholeLinkProblem(problem));
    // A link that was read but carries no email is a reading problem too: the machine view shows nothing else.
    if (!storedEmail && !noLink && !whole.length && !parts.some(({part}) => part === 'email')) parts.push({part: 'email'});
    if (parts.length) problems.push(describeParts(parts));
    for (const note of notes) problems.push(texts.notes[note]);
    for (const key of missing) problems.push(machineTexts.missing.replace('{key}', key));
    if (anyGroup.length) problems.push(machineTexts.anyGroup.replace('{list}', anyGroup.map(key => `“${key}”`).join(', ')));
    const variables = leftVariables(`${subject}\n${body}`);
    if (variables.length) problems.push(machineTexts.variables.replace('{list}', variables.join(', ')));
    if (!email.to.length) problems.push(machineTexts.noRecipient);
    if (mismatch) problems.push(machineTexts.mismatch);
    const complete = !missing.length && !anyGroup.length && !variables.length && email.to.length > 0;
    return {to: [...email.to], subject, body, name, complete, problems};
  }

  // The writers of the machine view by format: 'json' is the output as JSON indented by two spaces; 'text' is, when
  // there are problems, a "Problems:" line with one "- " line per problem, then "To:" (addresses joined by ", ") and
  // "Subject:" lines, an empty line and the body.
  const machineWriters = {
    json: output => JSON.stringify(output, null, 2),
    text: output => {
      const problems = output.problems.length ? ['Problems:', ...output.problems.map(problem => `- ${problem}`)] : [];
      return [...problems, `To: ${output.to.join(', ')}`, `Subject: ${output.subject}`, '', output.body].join('\n');
    },
  };
  // The formats a ?view= value may name; the page opens the form for any other value.
  const machineFormats = Object.keys(machineWriters);

  // Writes a machineOutput result in one of machineFormats; any other format is a RangeError.
  function formatMachine(output, format) {
    if (!Object.hasOwn(machineWriters, format)) throw new RangeError(`Unknown machine view format: ${format}`);
    return machineWriters[format](output);
  }

  root.FlexShareLink = {fingerprint, replaceName, fillName, replaceModelName, fillModelName, encode, decode, openTemplate, ownTemplateKey, describeParts, wholeLinkProblem, machineInput, machineOutput, machineFormats, formatMachine, texts};
})(window);
