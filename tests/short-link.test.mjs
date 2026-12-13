import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../', import.meta.url));
// Loads the module into its own realm with only the given web APIs.
function load(apis) {
  const context = vm.createContext({...apis});
  context.window = context;
  vm.runInContext(fs.readFileSync(path.join(root, 'src/short-link.js'), 'utf8'), context, {filename: 'src/short-link.js'});
  return context.FlexShortLink;
}

// Values from the module's realm are compared as plain JSON data.
const plain = value => JSON.parse(JSON.stringify(value));

// A fake fetch that records each request and answers from the given list in order: a Response-like object is
// returned, an Error is rejected. Only the network boundary is faked; the module reads ok, status and json().
function fakeFetch(...answers) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({url, method: options.method ?? 'GET', headers: options.headers, body: options.body});
    const answer = answers[calls.length - 1];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  fetch.calls = calls;
  return fetch;
}
// An answer with the given HTTP status and a JSON body.
const reply = (status, body) => ({ok: status >= 200 && status < 300, status, json: async () => body});
// An answer whose body is not JSON.
const unreadable = status => ({ok: status >= 200 && status < 300, status, json: async () => { throw new SyntaxError('Unexpected token'); }});

// 2026-06-01T00:00:00Z.
const NOW_MS = 1780272000000;
const clock = {now: () => NOW_MS};

// Makes a module in a context with the given fetch and the fixed clock.
const shortLinkWith = fetch => load({fetch, Date: clock, URL});

const longLink = 'https://example.com/?view=json#v1.abc&x';
const isgd = {name: 'is.gd', api: 'isgd', url: 'https://is.gd/create.php'};
const vgd = {name: 'v.gd', api: 'isgd', url: 'https://v.gd/create.php'};
const spoo = {name: 'spoo.me', api: 'spoo', url: 'https://spoo.me/api/v1/shorten'};
// A shorten function for one config; lifetimeDays 30 unless given.
const shortener = (fetch, shorteners, lifetimeDays = 30) => shortLinkWith(fetch).create({lifetimeDays, shorteners}).shorten;

test('is.gd is asked with a GET request for JSON, the long link URL-encoded', async () => {
  const fetch = fakeFetch(reply(200, {shorturl: 'https://is.gd/R709K6'}));
  await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(fetch.calls.map(({url, method}) => ({url, method})), [
    {url: 'https://is.gd/create.php?format=json&url=https%3A%2F%2Fexample.com%2F%3Fview%3Djson%23v1.abc%26x', method: 'GET'},
  ]);
});

test('is.gd answer with a short address gives the short link, with no lifetime', async () => {
  const fetch = fakeFetch(reply(200, {shorturl: 'https://is.gd/R709K6'}));
  const result = await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(plain(result), {ok: true, shortLink: 'https://is.gd/R709K6', shortener: 'is.gd', lifetimeDays: null});
});

test('is.gd error code in an answer with HTTP 200 is a service failure with its message and no status', async () => {
  const fetch = fakeFetch(reply(200, {errorcode: 1, errormessage: 'Please specify a URL to shorten.'}));
  const result = await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'is.gd', reason: 'service', message: 'Please specify a URL to shorten.'}]});
});

test('is.gd error code in an answer with HTTP 400 is a service failure that also carries the status', async () => {
  const fetch = fakeFetch(reply(400, {errorcode: 3, errormessage: 'Rate limit exceeded.'}));
  const result = await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'is.gd', reason: 'service', status: 400, message: 'Rate limit exceeded.'}]});
});

test('is.gd error code without a message text is a service failure named by its code', async () => {
  const fetch = fakeFetch(reply(200, {errorcode: 4}));
  const result = await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'is.gd', reason: 'service', message: 'Error code 4'}]});
});

test('is.gd HTTP error without an error code is an http failure with the status', async () => {
  const fetch = fakeFetch(reply(503, {}));
  const result = await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'is.gd', reason: 'http', status: 503}]});
});

test('is.gd answer that is not JSON is an unreadable failure', async () => {
  const fetch = fakeFetch(unreadable(200));
  const result = await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'is.gd', reason: 'unreadable'}]});
});

test('is.gd HTTP error whose body is not JSON is an http failure, as the status says more', async () => {
  const fetch = fakeFetch(unreadable(502));
  const result = await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'is.gd', reason: 'http', status: 502}]});
});

test('is.gd answer without a usable http or https short address is an unreadable failure', async () => {
  for (const body of [{}, {shorturl: 5}, {shorturl: ''}, {shorturl: 'not a URL'}, {shorturl: 'javascript:alert(1)'}, {shorturl: 'ftp://is.gd/R709K6'}]) {
    const result = await shortener(fakeFetch(reply(200, body)), [isgd])(longLink);
    assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'is.gd', reason: 'unreadable'}]}, JSON.stringify(body));
  }
});

test('is.gd request that fails to reach the service is a network failure', async () => {
  const fetch = fakeFetch(new TypeError('Failed to fetch'));
  const result = await shortener(fetch, [isgd])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'is.gd', reason: 'network'}]});
});

test('spoo.me is asked with a JSON POST request that holds the long link and an expiry 30 days ahead', async () => {
  const fetch = fakeFetch(reply(201, {short_url: 'https://spoo.me/Ab1'}));
  await shortener(fetch, [spoo])(longLink);
  assert.equal(fetch.calls.length, 1);
  const [{url, method, headers, body}] = fetch.calls;
  assert.equal(url, 'https://spoo.me/api/v1/shorten');
  assert.equal(method, 'POST');
  assert.deepEqual(plain(headers), {'Content-Type': 'application/json'});
  // 2026-07-01T00:00:00Z, 30 days after the fixed clock.
  assert.deepEqual(JSON.parse(body), {long_url: longLink, expire_after: 1782864000});
});

test('spoo.me answer with a short address gives the short link with the lifetime it got', async () => {
  const fetch = fakeFetch(reply(201, {short_url: 'https://spoo.me/Ab1'}));
  const result = await shortener(fetch, [spoo])(longLink);
  assert.deepEqual(plain(result), {ok: true, shortLink: 'https://spoo.me/Ab1', shortener: 'spoo.me', lifetimeDays: 30});
});

test('spoo.me error body is a service failure with its message and the HTTP status', async () => {
  const fetch = fakeFetch(reply(429, {error: 'Rate limit exceeded: 20 per 1 minute', code: 'rate_limited'}));
  const result = await shortener(fetch, [spoo])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'spoo.me', reason: 'service', status: 429, message: 'Rate limit exceeded: 20 per 1 minute'}]});
});

test('spoo.me validation error (HTTP 422) is a service failure with the first detail message', async () => {
  const fetch = fakeFetch(reply(422, {detail: [{type: 'url_parsing', loc: ['body', 'long_url'], msg: 'Input should be a valid URL', input: 'x'}]}));
  const result = await shortener(fetch, [spoo])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'spoo.me', reason: 'service', status: 422, message: 'Input should be a valid URL'}]});
});

test('spoo.me HTTP error without a message, an unreadable answer and a network error are each told apart', async () => {
  const cases = [
    [reply(500, {}), {reason: 'http', status: 500}],
    [reply(201, {}), {reason: 'unreadable'}],
    [unreadable(201), {reason: 'unreadable'}],
    [reply(201, {short_url: 'javascript:alert(1)'}), {reason: 'unreadable'}],
    [new TypeError('Failed to fetch'), {reason: 'network'}],
  ];
  for (const [answer, failure] of cases) {
    const result = await shortener(fakeFetch(answer), [spoo])(longLink);
    assert.deepEqual(plain(result), {ok: false, failures: [{shortener: 'spoo.me', ...failure}]});
  }
});

test('a failing shortener moves on to the next one of the list, which makes the short link', async () => {
  const fetch = fakeFetch(reply(503, {}), reply(200, {shorturl: 'https://v.gd/R709K6'}));
  const result = await shortener(fetch, [isgd, vgd])(longLink);
  assert.deepEqual(plain(result), {ok: true, shortLink: 'https://v.gd/R709K6', shortener: 'v.gd', lifetimeDays: null});
  assert.deepEqual(fetch.calls.map(({url}) => url.split('?')[0]), ['https://is.gd/create.php', 'https://v.gd/create.php']);
});

test('the first shortener that makes a short link wins and the later ones are not asked', async () => {
  const fetch = fakeFetch(reply(201, {short_url: 'https://spoo.me/Ab1'}), reply(200, {shorturl: 'https://is.gd/R709K6'}));
  const result = await shortener(fetch, [spoo, isgd, vgd])(longLink);
  assert.equal(result.shortener, 'spoo.me');
  assert.equal(fetch.calls.length, 1);
});

test('when every shortener fails, the result holds each failure in list order', async () => {
  const fetch = fakeFetch(new TypeError('Failed to fetch'), reply(400, {error: 'Invalid URL', code: 'invalid_url'}), reply(200, {errorcode: 3, errormessage: 'Rate limit exceeded.'}), unreadable(200));
  const result = await shortener(fetch, [spoo, spoo, isgd, vgd])(longLink);
  assert.deepEqual(plain(result), {ok: false, failures: [
    {shortener: 'spoo.me', reason: 'network'},
    {shortener: 'spoo.me', reason: 'service', status: 400, message: 'Invalid URL'},
    {shortener: 'is.gd', reason: 'service', message: 'Rate limit exceeded.'},
    {shortener: 'v.gd', reason: 'unreadable'},
  ]});
  assert.equal(fetch.calls.length, 4);
});

test('a repeated call for the same long link makes no new request and gives the same result', async () => {
  const fetch = fakeFetch(reply(200, {shorturl: 'https://is.gd/R709K6'}), reply(200, {shorturl: 'https://is.gd/OTHER1'}));
  const {shorten} = shortLinkWith(fetch).create({lifetimeDays: 30, shorteners: [isgd]});
  const first = await shorten(longLink);
  const second = await shorten(longLink);
  assert.equal(fetch.calls.length, 1);
  assert.deepEqual(plain(second), plain(first));
  assert.equal(second.shortLink, 'https://is.gd/R709K6');
});

test('a changed long link makes a new request and a new short link', async () => {
  const fetch = fakeFetch(reply(200, {shorturl: 'https://is.gd/R709K6'}), reply(200, {shorturl: 'https://is.gd/OTHER1'}));
  const {shorten} = shortLinkWith(fetch).create({lifetimeDays: 30, shorteners: [isgd]});
  const first = await shorten(longLink);
  const second = await shorten(`${longLink}y`);
  assert.equal(fetch.calls.length, 2);
  assert.deepEqual([first.shortLink, second.shortLink], ['https://is.gd/R709K6', 'https://is.gd/OTHER1']);
});

// A module whose clock the test moves: setNow(ms) sets the time the module reads.
function movableClock() {
  let now = NOW_MS;
  return {date: {now: () => now}, setNow: ms => { now = ms; }};
}
const DAY_MS = 86400000;

test('a short link with a lifetime is asked for again once its lifetime has passed, and not before', async () => {
  const fetch = fakeFetch(reply(201, {short_url: 'https://spoo.me/first'}), reply(201, {short_url: 'https://spoo.me/second'}));
  const {date, setNow} = movableClock();
  const {shorten} = load({fetch, Date: date, URL}).create({lifetimeDays: 30, shorteners: [spoo]});
  assert.equal((await shorten(longLink)).shortLink, 'https://spoo.me/first');
  setNow(NOW_MS + 30 * DAY_MS - 1000);
  assert.equal((await shorten(longLink)).shortLink, 'https://spoo.me/first');
  assert.equal(fetch.calls.length, 1);
  setNow(NOW_MS + 30 * DAY_MS);
  assert.equal((await shorten(longLink)).shortLink, 'https://spoo.me/second');
  assert.equal(fetch.calls.length, 2);
  assert.equal(JSON.parse(fetch.calls[1].body).expire_after, (NOW_MS + 60 * DAY_MS) / 1000);
});

test('a short link without a lifetime stays kept however much time passes', async () => {
  const fetch = fakeFetch(reply(200, {shorturl: 'https://is.gd/R709K6'}), reply(200, {shorturl: 'https://is.gd/OTHER1'}));
  const {date, setNow} = movableClock();
  const {shorten} = load({fetch, Date: date, URL}).create({lifetimeDays: 30, shorteners: [isgd]});
  await shorten(longLink);
  setNow(NOW_MS + 3650 * DAY_MS);
  assert.equal((await shorten(longLink)).shortLink, 'https://is.gd/R709K6');
  assert.equal(fetch.calls.length, 1);
});

test('two concurrent calls for the same long link make one request', async () => {
  const fetch = fakeFetch(reply(200, {shorturl: 'https://is.gd/R709K6'}), reply(200, {shorturl: 'https://is.gd/OTHER1'}));
  const {shorten} = shortLinkWith(fetch).create({lifetimeDays: 30, shorteners: [isgd]});
  const [first, second] = await Promise.all([shorten(longLink), shorten(longLink)]);
  assert.equal(fetch.calls.length, 1);
  assert.equal(second.shortLink, first.shortLink);
});

test('a failure is not kept, so a later call for the same long link tries again', async () => {
  const fetch = fakeFetch(reply(503, {}), reply(200, {shorturl: 'https://is.gd/R709K6'}));
  const {shorten} = shortLinkWith(fetch).create({lifetimeDays: 30, shorteners: [isgd]});
  assert.deepEqual(plain(await shorten(longLink)), {ok: false, failures: [{shortener: 'is.gd', reason: 'http', status: 503}]});
  assert.equal((await shorten(longLink)).shortLink, 'https://is.gd/R709K6');
  assert.equal(fetch.calls.length, 2);
});

const shortLink = shortLinkWith(fakeFetch());
// English as it is: the page's translate function when the page is in English.
const english = text => text;

test('describe tells that a short share link with a lifetime was copied, who got the data and when it expires', () => {
  assert.equal(
    shortLink.describe({ok: true, shortLink: 'https://spoo.me/Ab1', shortener: 'spoo.me', lifetimeDays: 30}, shortLink.texts.copied.share, english),
    'Short share link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.',
  );
});

test('describe tells that a short link without a lifetime never expires and cannot be deleted, after any copied text it is given', () => {
  const result = {ok: true, shortLink: 'https://is.gd/R709K6', shortener: 'is.gd', lifetimeDays: null};
  assert.equal(
    shortLink.describe(result, shortLink.texts.copied.share, english),
    'Short share link copied. The data you entered was sent to the link shortener is.gd. The link never expires and cannot be deleted.',
  );
  assert.equal(
    shortLink.describe(result, shortLink.texts.copied.agent, english),
    'Short JSON link copied. The data you entered was sent to the link shortener is.gd. The link never expires and cannot be deleted.',
  );
  assert.equal(
    shortLink.describe(result, shortLink.texts.copied.text, english),
    'Short text link copied. The data you entered was sent to the link shortener is.gd. The link never expires and cannot be deleted.',
  );
});

test('describe starts with the copied text it is given also when the link has a lifetime', () => {
  const result = {ok: true, shortLink: 'https://spoo.me/Ab1', shortener: 'spoo.me', lifetimeDays: 7};
  assert.equal(
    shortLink.describe(result, shortLink.texts.copied.agent, english),
    'Short JSON link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 7 days.',
  );
  assert.equal(
    shortLink.describe(result, shortLink.texts.copied.text, english),
    'Short text link copied. The data you entered was sent to the link shortener spoo.me. The link expires in 7 days.',
  );
});

test('details tells who got the data and how long the link lives, without saying that the link was copied', () => {
  assert.equal(
    shortLink.details({ok: true, shortLink: 'https://spoo.me/Ab1', shortener: 'spoo.me', lifetimeDays: 30}, english),
    'The data you entered was sent to the link shortener spoo.me. The link expires in 30 days.',
  );
  assert.equal(
    shortLink.details({ok: true, shortLink: 'https://is.gd/R709K6', shortener: 'is.gd', lifetimeDays: null}, english),
    'The data you entered was sent to the link shortener is.gd. The link never expires and cannot be deleted.',
  );
});

test('describe lists the reason of each shortener when no short link was made', () => {
  const failures = [
    {shortener: 'spoo.me', reason: 'network'},
    {shortener: 'is.gd', reason: 'http', status: 503},
    {shortener: 'v.gd', reason: 'unreadable'},
    {shortener: 'other.example', reason: 'service', status: 400, message: 'Invalid URL'},
  ];
  assert.equal(
    shortLink.describe({ok: false, failures}, shortLink.texts.copied.share, english),
    'No short link was made, so nothing was copied: spoo.me: the service could not be reached; is.gd: the service answered with HTTP error 503; v.gd: the answer could not be read; other.example: the service refused the link: Invalid URL',
  );
});

// A translate function over a table of English texts; an English text without an entry (such as one with its
// placeholders already filled in) fails the test.
const translateWith = table => text => Object.hasOwn(table, text) ? table[text] : assert.fail(`no translation for: ${text}`);
const {texts} = shortLink;
const russian = translateWith({
  [texts.copied.text]: 'Короткая текстовая ссылка скопирована.',
  [texts.sent]: 'Введённые данные отправлены сервису сокращения ссылок {shortener}.',
  [texts.expires]: 'Ссылка действует {days} дн.',
  [texts.permanent]: 'Ссылка бессрочная, удалить её нельзя.',
  [texts.failed]: 'Короткая ссылка не создана, ничего не скопировано: ',
  [texts.reasons.http]: '{shortener}: сервис ответил ошибкой HTTP {status}',
  [texts.reasons.service]: '{shortener}: сервис отклонил ссылку: {message}',
});

test('describe translates each text before it fills in the shortener and the days', () => {
  assert.equal(
    shortLink.describe({ok: true, shortLink: 'https://spoo.me/Ab1', shortener: 'spoo.me', lifetimeDays: 30}, shortLink.texts.copied.text, russian),
    'Короткая текстовая ссылка скопирована. Введённые данные отправлены сервису сокращения ссылок spoo.me. Ссылка действует 30 дн.',
  );
  assert.equal(
    shortLink.describe({ok: true, shortLink: 'https://is.gd/R709K6', shortener: 'is.gd', lifetimeDays: null}, shortLink.texts.copied.text, russian),
    'Короткая текстовая ссылка скопирована. Введённые данные отправлены сервису сокращения ссылок is.gd. Ссылка бессрочная, удалить её нельзя.',
  );
});

test('describe translates the reasons of a failure and leaves the service message as the service wrote it', () => {
  const failures = [
    {shortener: 'is.gd', reason: 'http', status: 503},
    {shortener: 'spoo.me', reason: 'service', status: 400, message: 'Bad {shortener} $& link'},
  ];
  assert.equal(
    shortLink.describe({ok: false, failures}, shortLink.texts.copied.text, russian),
    'Короткая ссылка не создана, ничего не скопировано: is.gd: сервис ответил ошибкой HTTP 503; spoo.me: сервис отклонил ссылку: Bad {shortener} $& link',
  );
});

const validConfig = {lifetimeDays: 30, shorteners: [spoo, isgd, vgd]};

test('checkConfig finds no error in a valid section', () => {
  assert.deepEqual(plain(shortLink.checkConfig(validConfig)), []);
});

test('checkConfig rejects a lifetime of null, as the link of a shortener with a lifetime always gets an expiry', () => {
  assert.deepEqual(plain(shortLink.checkConfig({...validConfig, lifetimeDays: null})), ['config.json: shortLinks.lifetimeDays must be a positive whole number']);
});

test('checkConfig reports a missing or empty list of shorteners', () => {
  const message = 'config.json: shortLinks.shorteners must be a non-empty array';
  assert.deepEqual(plain(shortLink.checkConfig({lifetimeDays: 30})), [message]);
  assert.deepEqual(plain(shortLink.checkConfig({lifetimeDays: 30, shorteners: []})), [message]);
  assert.deepEqual(plain(shortLink.checkConfig({lifetimeDays: 30, shorteners: 'spoo.me'})), [message]);
});

test('checkConfig reports a lifetime that is not a positive whole number', () => {
  const message = 'config.json: shortLinks.lifetimeDays must be a positive whole number';
  for (const lifetimeDays of [0, -1, 1.5, '30', undefined, NaN]) {
    assert.deepEqual(plain(shortLink.checkConfig({...validConfig, lifetimeDays})), [message], String(lifetimeDays));
  }
});

test('checkConfig reports a missing section like an empty one', () => {
  assert.deepEqual(plain(shortLink.checkConfig(undefined)), [
    'config.json: shortLinks.shorteners must be a non-empty array',
    'config.json: shortLinks.lifetimeDays must be a positive whole number',
  ]);
});

test('checkConfig reports each shortener entry that has no name, no known api or no absolute https address', () => {
  const entry = (...changes) => Object.assign({}, isgd, ...changes);
  const checked = shortener => plain(shortLink.checkConfig({...validConfig, shorteners: [spoo, shortener]}));
  assert.deepEqual(checked(entry({name: ''})), ['config.json: shortLinks.shorteners[1].name must be a non-empty string']);
  assert.deepEqual(checked(entry({name: 5})), ['config.json: shortLinks.shorteners[1].name must be a non-empty string']);
  assert.deepEqual(checked(entry({api: 'tinyurl'})), ['config.json: shortLinks.shorteners[1].api must be one of: isgd, spoo']);
  assert.deepEqual(checked(entry({url: 'http://is.gd/create.php'})), ['config.json: shortLinks.shorteners[1].url must be an absolute https: address']);
  assert.deepEqual(checked(entry({url: 'create.php'})), ['config.json: shortLinks.shorteners[1].url must be an absolute https: address']);
  assert.deepEqual(checked(entry({url: undefined})), ['config.json: shortLinks.shorteners[1].url must be an absolute https: address']);
  assert.deepEqual(checked(null), [
    'config.json: shortLinks.shorteners[1].name must be a non-empty string',
    'config.json: shortLinks.shorteners[1].api must be one of: isgd, spoo',
    'config.json: shortLinks.shorteners[1].url must be an absolute https: address',
  ]);
});

test('the shortLinks section of the shipped config.json is valid', () => {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
  assert.deepEqual(plain(shortLink.checkConfig(config.shortLinks)), []);
});
