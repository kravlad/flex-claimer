// Short links: asks the link shorteners of a configured list, in order, to shorten a long link. Pure data in
// and out; fetch and the clock are read from root at call time so tests can replace them.
(root => {
  'use strict';

  // Whether the value is an absolute URL, as a string, whose protocol is one of the given ones ('https:').
  function hasProtocol(value, protocols) {
    if (typeof value !== 'string') return false;
    try {
      return protocols.includes(new root.URL(value).protocol);
    } catch {
      return false;
    }
  }

  // The shorteners' APIs by the api value of config.json. Each has: request, the fetch arguments for a submission
  // {longLink, lifetimeDays} (the long link and the lifetime in days the short link should get); error, the
  // service's error message in an answer body or undefined; shortLink, the short address in an answer body;
  // lifetime, whether the service supports a lifetime.
  const apis = {
    // is.gd and v.gd: a GET request with the long link as the url parameter.
    isgd: {
      lifetime: false,
      shortLink: body => body.shorturl,
      request: (endpoint, {longLink}) => [`${endpoint}?format=json&url=${encodeURIComponent(longLink)}`],
      // The service's error message of an answer body, or undefined when the body holds no error.
      error: body => body.errorcode === undefined ? undefined : typeof body.errormessage === 'string' ? body.errormessage : `Error code ${body.errorcode}`,
    },
    // spoo.me: a JSON POST request with the long link and its expiry as Unix seconds.
    spoo: {
      lifetime: true,
      shortLink: body => body.short_url,
      error: body => [body.error, body.detail?.[0]?.msg].find(message => typeof message === 'string'),
      request: (endpoint, {longLink, lifetimeDays}) => [endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          long_url: longLink,
          expire_after: Math.floor(root.Date.now() / 1000) + lifetimeDays * 86400,
        }),
      }],
    },
  };

  // English source texts of what the page tells about a short link, for the page to translate: the status after
  // copying one, per kind of link the copy menu copies (the page picks one and gives it to describe), what the
  // shortener got, how long the link lives, the start of the status when no short link was made and one text per
  // failure reason, and the status shown while the request runs. {shortener}, {days}, {status} and {message} are
  // filled in after translation.
  const texts = {
    copied: {share: 'Short share link copied.', agent: 'Short JSON link copied.', text: 'Short text link copied.'},
    sent: 'The data you entered was sent to the link shortener {shortener}.',
    expires: 'The link expires in {days} days.',
    permanent: 'The link never expires and cannot be deleted.',
    failed: 'No short link was made, so nothing was copied: ',
    reasons: {
      network: '{shortener}: the service could not be reached',
      http: '{shortener}: the service answered with HTTP error {status}',
      unreadable: '{shortener}: the answer could not be read',
      service: '{shortener}: the service refused the link: {message}',
    },
    making: 'Making a short link…',
  };

  // Asks one shortener for a short link of the submission {longLink, lifetimeDays}. Returns {ok: true, shortLink,
  // shortener, lifetimeDays}, where lifetimeDays is null when the shortener has no lifetime (the link is permanent),
  // or a failure {shortener, reason, status?, message?} of one reason: 'network' (the request failed), 'service'
  // (the answer reports an error; read before the HTTP status, as is.gd reports its errors with several statuses),
  // 'http' (a non-2xx status without a service error, also when the body is not JSON), 'unreadable' (no usable
  // answer).
  async function askShortener({name, api, url}, submission) {
    const {request, error, shortLink: readShortLink, lifetime} = apis[api];
    let response;
    try {
      response = await root.fetch(...request(url, submission));
    } catch {
      return {shortener: name, reason: 'network'};
    }
    let body = null;
    try {
      body = await response.json();
    } catch {}
    const message = body ? error(body) : undefined;
    if (message !== undefined) return {shortener: name, reason: 'service', ...!response.ok && {status: response.status}, message};
    if (!response.ok) return {shortener: name, reason: 'http', status: response.status};
    const shortLink = readShortLink(body ?? {});
    if (!hasProtocol(shortLink, ['http:', 'https:'])) return {shortener: name, reason: 'unreadable'};
    return {ok: true, shortLink, shortener: name, lifetimeDays: lifetime ? submission.lifetimeDays : null};
  }

  // Makes the shortening function of a shortLinks config section. shorten(longLink) returns a Promise of the
  // first shortener's success {ok: true, shortLink, shortener, lifetimeDays}, the shorteners being asked one by one
  // in list order, or of {ok: false, failures}, the failure of each shortener in list order when none made a short
  // link. The promise of each long link is kept in memory (never in storage) in the returned object, so a repeated
  // or concurrent call for the same long link makes no new request. A failure is dropped once it settles. A
  // success of a shortener with a lifetime is dropped once its lifetime has passed (the clock when the request
  // started plus lifetimeDays days, never later than the expiry the shortener was given), so a later call asks
  // again; a success without a lifetime is kept until the page is reloaded.
  function create(config) {
    const cache = new Map();
    async function shortenOnce(longLink) {
      const failures = [];
      for (const shortener of config.shorteners) {
        const result = await askShortener(shortener, {longLink, lifetimeDays: config.lifetimeDays});
        if (result.ok) return result;
        failures.push(result);
      }
      return {ok: false, failures};
    }
    function shorten(longLink) {
      const kept = cache.get(longLink);
      if (kept && root.Date.now() < kept.expiresAt) return kept.promise;
      const requestedAt = root.Date.now();
      // Infinity while the request is pending and for a link that never expires.
      const entry = {promise: shortenOnce(longLink), expiresAt: Infinity};
      cache.set(longLink, entry);
      entry.promise.then(result => {
        if (!result.ok) cache.delete(longLink);
        else if (result.lifetimeDays !== null) entry.expiresAt = requestedAt + result.lifetimeDays * 86400000;
      });
      return entry.promise;
    }
    return {shorten};
  }

  // Replaces each {key} of an already translated text with the value of values[key]. The values are put in as
  // they are, so a service's own message cannot inject a replacement pattern.
  function fillPlaceholders(text, values) {
    return text.replace(/\{(\w+)\}/g, (placeholder, key) => Object.hasOwn(values, key) ? String(values[key]) : placeholder);
  }

  // What a successful result tells the driver about the data: who got it and how long the link lives. result is what
  // shorten returned, a success; translate is as for describe. The page uses it alone when the short link could not
  // be copied, so the driver still learns that the data left the page.
  function details({shortener, lifetimeDays}, translate) {
    return [
      fillPlaceholders(translate(texts.sent), {shortener}),
      lifetimeDays === null ? translate(texts.permanent) : fillPlaceholders(translate(texts.expires), {days: lifetimeDays}),
    ].join(' ');
  }

  // The status line for the page after shorten: result is what shorten returned, copiedText is the English text
  // that says the short link was copied (one of texts.copied, chosen by the page for the link it copied); translate
  // turns each English text of texts into the reader's language (an identity function for English), and the
  // placeholders are filled in afterwards. A success says that the short link was copied, followed by the details; a
  // failure lists the reason of each shortener, the service's own message untranslated.
  function describe(result, copiedText, translate) {
    if (!result.ok) {
      const reasons = result.failures.map(({reason, ...values}) => fillPlaceholders(translate(texts.reasons[reason]), values));
      return translate(texts.failed) + reasons.join('; ');
    }
    return `${translate(copiedText)} ${details(result, translate)}`;
  }

  // The errors of a shortLinks config section, as English texts for the build; empty when the section is valid.
  // The section needs a non-empty list of shorteners, each with a name, a known api and an absolute https: url, and
  // a lifetime of a positive whole number of days (for the shorteners that support a lifetime).
  function checkConfig(config) {
    const errors = [];
    if (!Array.isArray(config?.shorteners) || !config.shorteners.length) errors.push('config.json: shortLinks.shorteners must be a non-empty array');
    for (const [index, entry] of (Array.isArray(config?.shorteners) ? config.shorteners : []).entries()) {
      const prefix = `config.json: shortLinks.shorteners[${index}]`;
      if (typeof entry?.name !== 'string' || !entry.name) errors.push(`${prefix}.name must be a non-empty string`);
      if (!Object.hasOwn(apis, entry?.api)) errors.push(`${prefix}.api must be one of: ${Object.keys(apis).join(', ')}`);
      if (!hasProtocol(entry?.url, ['https:'])) errors.push(`${prefix}.url must be an absolute https: address`);
    }
    if (!(Number.isInteger(config?.lifetimeDays) && config.lifetimeDays > 0)) errors.push('config.json: shortLinks.lifetimeDays must be a positive whole number');
    return errors;
  }

  root.FlexShortLink = {create, describe, details, checkConfig, texts};
})(window);
