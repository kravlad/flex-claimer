// Share link encoding: the page's draft travels in the URL fragment as compressed JSON.
// Pure data in and out; every web API is read from root at call time so tests can withhold it.
// Field formats come from root.FlexTemplating, so templating.js loads first.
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

  // The sender's name never travels: before encoding, every occurrence of the trimmed name
  // becomes {{name}}. An empty or whitespace-only name leaves the text unchanged.
  function replaceName(text, name) {
    const trimmed = name.trim();
    return trimmed ? text.split(trimmed).join('{{name}}') : text;
  }

  // The receiver's own trimmed name fills every {{name}} placeholder of an opened link.
  // Without a name the placeholder stays visible, so the receiver sees what is missing.
  function fillName(text, name) {
    const trimmed = name.trim();
    return trimmed ? text.split('{{name}}').join(trimmed) : text;
  }

  // Runs bytes through a CompressionStream or DecompressionStream and collects the output.
  // Rejects when the stream fails, e.g. on cut or corrupt deflate data.
  async function transform(Stream, bytes) {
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
    return `v1.${toBase64Url(await transform(root.CompressionStream, json))}`;
  }

  // The decode result for a link that opens nothing: an empty state and its one problem.
  const rejected = problem => ({state: {}, problems: [problem]});
  // A JSON object, not null or an array.
  const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
  const isString = value => typeof value === 'string';

  // Checks one field entry. Keys are standard or custom field names; the name never travels.
  // Values follow the field formats of templating.js (date, start and end as the page's inputs hold them).
  function validField(key, value) {
    if (key === 'name' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || !isString(value)) return false;
    return root.FlexTemplating.validDefault(key, value);
  }

  // Each part of a decoded state is checked on its own. A checker returns the part as plain data
  // with only its known properties, or undefined when the part is invalid. A checker may also
  // keep the valid entries of a part and add a problem for each entry it drops.
  const checkers = {
    // A built-in template travels as its key and fingerprint; a custom one carries its sources.
    // Whether the key exists or the sources are valid templates is left to the page.
    template(value) {
      if (!isObject(value) || !isString(value.key) || !value.key) return undefined;
      if (isString(value.builtin) && /^[0-9a-f]{8}$/.test(value.builtin)) return {key: value.key, builtin: value.builtin};
      if (isString(value.subject) && isString(value.body)) return {key: value.key, subject: value.subject, body: value.body};
      return undefined;
    },
    // Field values by key; each entry is checked on its own so one bad value drops only itself.
    fields(value, problems) {
      if (!isObject(value)) return undefined;
      const fields = {};
      for (const [key, entry] of Object.entries(value)) {
        if (!validField(key, entry)) problems.push({part: 'field', key});
        else fields[key] = entry;
      }
      return fields;
    },
    // The subject and body as the sender edited them by hand.
    edits(value) {
      if (!isObject(value) || !isString(value.subject) || !isString(value.body)) return undefined;
      return {subject: value.subject, body: value.body};
    },
    // Which recipient checkboxes are on, and the custom address as typed.
    recipients(value) {
      if (!isObject(value) || !isString(value.address)) return undefined;
      const {support, jeff, custom, address} = value;
      if (![support, jeff, custom].every(flag => typeof flag === 'boolean')) return undefined;
      return {support, jeff, custom, address};
    },
    // The email the sender's page generated: recipient addresses, subject and body.
    email(value) {
      if (!isObject(value) || !Array.isArray(value.to) || !value.to.every(isString)) return undefined;
      if (!isString(value.subject) || !isString(value.body)) return undefined;
      return {to: [...value.to], subject: value.subject, body: value.body};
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
      const bytes = uncompressed ? raw : await transform(root.DecompressionStream, raw);
      state = JSON.parse(new root.TextDecoder('utf-8', {fatal: true}).decode(bytes));
    } catch {
      return rejected({part: 'link'});
    }
    if (!isObject(state)) return rejected({part: 'link'});
    const result = {}, problems = [];
    for (const [part, check] of Object.entries(checkers)) {
      if (!Object.hasOwn(state, part)) continue;
      const value = check(state[part], problems);
      if (value === undefined) problems.push({part});
      else result[part] = value;
    }
    return {state: result, problems};
  }

  root.FlexShareLink = {fingerprint, replaceName, fillName, encode, decode};
})(window);
