// Встречи (05.12.2026): подписка отдельно от фильтра, онлайн без города и по желанию без языка, совпадение города,
// уведомление только подходящим; создание встречи — только фасилитатору (сервер); этап пути фасилитатора.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-msubs-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');

let server; let base; let admin;
async function call(method, url, body, { cookie, visitor } = {}) {
  const headers = {}; if (body) headers['Content-Type'] = 'application/json'; if (cookie) headers.Cookie = cookie; if (visitor) headers['X-DC-Visitor'] = visitor;
  if (method !== 'GET') headers.Origin = base;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const a = await call('POST', '/api/auth/request', { email });
  const v = await call('POST', '/api/auth/verify', { email, code: a.json.demoCode, name });
  return { cookie: v.cookie, user: v.json.user };
}
before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie;
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const day = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
const bellKinds = async (opts) => (await call('GET', '/api/bell', null, opts)).json.items.filter((n) => n.kind === 'meeting_new');

test('создание встречи — только фасилитатору; этап пути фасилитатора', async () => {
  const p = await login('member@example.org', 'Участник');
  const r = await call('POST', '/api/fac/meetings', { title: 'Чужая', country: 'Россия', city: 'Казань', venue: 'Кафе', language: 'ru', timezone: 'Europe/Moscow', capacity: 5, firstDate: `${day}T19:00` }, { cookie: p.cookie });
  assert.ok(r.status === 403 || r.status === 404, 'участник не создаёт встречу: ' + r.status);
  assert.equal((await call('POST', '/api/fac/meetings', { title: 'Гость' })).status >= 400, true);
  let st = (await call('GET', '/api/fac/application/status', null, { cookie: p.cookie })).json;
  assert.deepEqual(st, { status: null, isFacilitator: false });
  await call('POST', '/api/fac/application', {}, { cookie: p.cookie });
  st = (await call('GET', '/api/fac/application/status', null, { cookie: p.cookie })).json;
  assert.equal(st.status, 'in_progress');
  assert.equal((await call('GET', '/api/fac/application/status')).status, 401, 'гостю этап не отдаётся');
});

test('подписка отдельно от фильтра; онлайн без города и языка; уведомления — только подходящим', async () => {
  const VA = 'a'.repeat(32); const VB = 'b'.repeat(32);
  const kaz = await login('kazan@example.org', 'Казанец'); const msk = await login('moscow@example.org', 'Москвич');
  // фильтр по городу ничего не подписывает
  await call('GET', '/api/meetings?mode=live&city=' + encodeURIComponent('Казань'), null, { cookie: kaz.cookie });
  assert.equal((await call('GET', '/api/meeting-subs', null, { cookie: kaz.cookie })).json.subs.length, 0, 'просмотр с фильтром не создаёт подписку');
  // онлайн-интерес: без языка и без города
  const a = (await call('POST', '/api/meeting-subs', { mode: 'online' }, { visitor: VA })).json.sub;
  assert.equal(a.language, ''); assert.equal(a.city, '');
  await call('POST', '/api/meeting-subs', { mode: 'online', language: 'fr' }, { visitor: VB });
  // живые — по городу из справочника, в том числе без встреч в нём
  assert.equal((await call('POST', '/api/meeting-subs', { mode: 'live', city: 'Казань', country: 'Россия' }, { cookie: kaz.cookie })).status, 201);
  assert.equal((await call('POST', '/api/meeting-subs', { mode: 'live', city: 'Москва', country: 'Россия' }, { cookie: msk.cookie })).status, 201);
  // подписка не меняет выдачу: список встреч тот же
  assert.equal((await call('GET', '/api/meetings?mode=live', null, { cookie: kaz.cookie })).json.dates.length, 0);
  // фасилитатор публикует онлайн (de) и живую в Казани
  const f = await login('fac@example.org', 'Фасилитатор');
  await call('POST', `/api/admin/users/${f.user.id}/roles`, { role: 'facilitator', grant: true }, { cookie: admin });
  const on = await call('POST', '/api/fac/meetings', { mode: 'online', title: 'Онлайн', platform: 'Zoom', joinInfo: 'https://zoom.example/j/1', language: 'de', timezone: 'Europe/Berlin', capacity: 5, firstDate: `${day}T19:00` }, { cookie: f.cookie });
  assert.equal(on.status, 201, JSON.stringify(on.json));
  const live = await call('POST', '/api/fac/meetings', { title: 'В Казани', country: 'Россия', city: 'Казань', venue: 'Кафе', language: 'ru', timezone: 'Europe/Moscow', capacity: 5, firstDate: `${day}T18:00` }, { cookie: f.cookie });
  assert.equal(live.status, 201, JSON.stringify(live.json));
  assert.equal((await bellKinds({ visitor: VA })).length, 1, 'онлайн «любой язык» — получил');
  assert.equal((await bellKinds({ visitor: VB })).length, 0, 'онлайн fr — о de-встрече не уведомлён');
  const kb = await bellKinds({ cookie: kaz.cookie });
  assert.equal(kb.length, 1, 'Казань — получил'); assert.ok(/Казан/.test(kb[0].title));
  assert.equal((await bellKinds({ cookie: msk.cookie })).length, 0, 'Москва — о Казани не уведомлён');
  // повторная публикация не дублирует
  await call('PUT', `/api/fac/meetings/${live.json.id}`, { status: 'hidden' }, { cookie: f.cookie });
  await call('PUT', `/api/fac/meetings/${live.json.id}`, { status: 'published' }, { cookie: f.cookie });
  assert.equal((await bellKinds({ cookie: kaz.cookie })).length, 1, 'без дубля');
  // «Все» с городом: онлайн-встречи остаются в выдаче
  const allOnline = (await call('GET', '/api/meetings?mode=online')).json.dates;
  const liveKazan = (await call('GET', '/api/meetings?mode=live&city=' + encodeURIComponent('Казань'))).json.dates;
  assert.equal(allOnline.length, 1); assert.equal(liveKazan.length, 1);
  assert.equal((await call('GET', '/api/meetings?mode=live&city=' + encodeURIComponent('Москва'))).json.dates.length, 0);
});
