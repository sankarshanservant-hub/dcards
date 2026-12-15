// Временные отказы сервера (15.12.2026, воспроизведено через nginx с лимитом запросов как на сервере): при одновременном
// открытии нескольких вкладок часть запросов получает 503/429. Чтение (GET) повторяется до двух раз; изменяющие запросы — никогда;
// отказ проверки входа отличается от пропавшей связи. Отдельный процесс: подставлены минимальные document/localStorage/fetch.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

globalThis.document = { documentElement: { lang: 'ru', dataset: {} }, querySelector: () => null, addEventListener() {}, cookie: '' };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { pathname: '/', search: '', hash: '', href: 'http://localhost/', origin: 'http://localhost' };

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, headers: { get: (h) => (h === 'Retry-After' && status === 429 ? '0' : null) }, json: async () => body });
function fakeFetch(seq) { const calls = []; globalThis.fetch = async (url, o) => { calls.push([url, o.method]); const r = seq.shift(); if (r === 'net') throw new TypeError('fail'); return r; }; return calls; }
const mod = (f) => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', f)).href);

test('GET: 503, затем 200 — повтор и ответ', async () => {
  const { api } = await mod('util.js');
  const calls = fakeFetch([reply(503, null), reply(200, { a: 1 })]);
  assert.deepEqual(await api('/api/x'), { a: 1 });
  assert.equal(calls.length, 2);
});

test('GET: три отказа подряд — ошибка с кодом 503 (не больше трёх попыток)', async () => {
  const { api } = await mod('util.js');
  const calls = fakeFetch([reply(503, null), reply(429, { error: 'too_many' }), reply(503, null), reply(200, {})]);
  await assert.rejects(api('/api/x'), (e) => e.status === 503);
  assert.equal(calls.length, 3);
});

test('изменяющий запрос при 503 не повторяется', async () => {
  const { api } = await mod('util.js');
  const calls = fakeFetch([reply(503, null), reply(200, {})]);
  await assert.rejects(api('/api/x', { method: 'POST', body: { a: 1 } }), (e) => e.status === 503);
  assert.equal(calls.length, 1);
});

test('GET: 404 и 403 не повторяются; нет связи — без повтора', async () => {
  const { api } = await mod('util.js');
  let calls = fakeFetch([reply(404, { error: 'not_found' }), reply(200, {})]);
  await assert.rejects(api('/api/x'), (e) => e.status === 404); assert.equal(calls.length, 1);
  calls = fakeFetch([reply(403, { error: 'forbidden' }), reply(200, {})]);
  await assert.rejects(api('/api/x'), (e) => e.status === 403); assert.equal(calls.length, 1);
  calls = fakeFetch(['net', reply(200, {})]);
  await assert.rejects(api('/api/x'), (e) => e.status === 0); assert.equal(calls.length, 1);
});

test('проверка входа: отказ сервера и пропавшая связь различаются', async () => {
  const ui = await mod('ui.js');
  fakeFetch([reply(503, null), reply(503, null), reply(503, null), reply(503, null), reply(503, null), reply(503, null)]);
  await ui.refreshSession();
  assert.equal(ui.session.loadFailed, true); assert.equal(ui.session.loadError, 'server');
  fakeFetch(['net', 'net', 'net', 'net']);
  await ui.refreshSession();
  assert.equal(ui.session.loadFailed, true); assert.equal(ui.session.loadError, 'network');
  fakeFetch([reply(200, { user: null, showDemo: false }), reply(200, {})]);
  await ui.refreshSession();
  assert.equal(ui.session.loadFailed, false); assert.equal(ui.session.loadError, '');
});
