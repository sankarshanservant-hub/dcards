// «Сохранённое», сердечко и личные подборки (задание владельца 15.12.2026, промпт 2): «Избранное» хранится отдельно и не считается
// объединением подборок; новое добавление в свою подборку ставит сердечко; снятие сердечка — «только из избранного» или «из избранного
// и подборок» (подборки остаются); подборки для встреч, открытки, образы и чужое не трогаются. Своя папка данных, адреса — example.org.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-saved-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password-long-enough';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');

let server; let base;
async function call(method, url, body, { cookie, origin } = {}) {
  const headers = { Origin: origin || base };
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user };
}
const state = async (u) => (await call('GET', '/api/me/personal', null, { cookie: u.cookie })).json;
const favOf = (s) => s.collections.find((c) => c.favorites).codes;
const colOf = (s, id) => (s.collections.find((c) => c.id === id) || { codes: null }).codes;
const put = (u, id, code, on = true) => call('POST', `/api/me/collections/${id}/cards`, { code, on }, { cookie: u.cookie });

before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('Семь шагов проверки на одной карте: сердечко и подборки независимы', async () => {
  const u = await login('saved-a@example.org', 'Сохраняющий');
  const cards = (await call('GET', '/api/cards')).json.cards.filter((c) => !c.isDemo);
  const code = cards[0].code;
  const A = (await call('POST', '/api/me/collections', { title: 'А' }, { cookie: u.cookie })).json.id;
  const B = (await call('POST', '/api/me/collections', { title: 'Б' }, { cookie: u.cookie })).json.id;

  // 1. сердечко + две подборки
  let r = await put(u, 'favorites', code); assert.equal(r.json.favorite, true);
  await put(u, A, code); await put(u, B, code);
  let s = await state(u);
  assert.deepEqual([favOf(s).includes(code), colOf(s, A).includes(code), colOf(s, B).includes(code)], [true, true, true]);
  // 2. «Отмена» — ничего не отправляется; состояние то же
  // 3. «Убрать только из избранного»: сердце пустое, карта в А и Б — и после повторного чтения
  r = await put(u, 'favorites', code, false); assert.equal(r.json.favorite, false);
  for (let i = 0; i < 2; i++) { s = await state(u); assert.equal(favOf(s).includes(code), false, 'чтение не возвращает сердечко'); }
  assert.ok(colOf(s, A).includes(code) && colOf(s, B).includes(code));
  // повторное сохранение того же (карта уже в А) и переименование — сердечко не возвращается
  r = await put(u, A, code); assert.equal(r.json.favorite, false, 'повтор без нового добавления сердечко не ставит');
  await call('PATCH', `/api/me/collections/${A}`, { title: 'А2' }, { cookie: u.cookie });
  s = await state(u); assert.equal(favOf(s).includes(code), false, 'переименование сердечко не возвращает');
  // перенос гостя с той же подборкой — тоже нет
  await call('POST', '/api/me/merge', { collections: [{ title: 'Б', codes: [code] }] }, { cookie: u.cookie });
  s = await state(u); assert.equal(favOf(s).includes(code), false, 'синхронизация сердечко не возвращает');
  // 4. удалить из А — остаётся в Б без сердечка
  r = await put(u, A, code, false); assert.equal(r.json.favorite, false);
  s = await state(u); assert.equal(colOf(s, A).includes(code), false); assert.ok(colOf(s, B).includes(code)); assert.equal(favOf(s).includes(code), false);
  // 5. снова в А — сердечко ставится; удалить подборку А — карта в Б и в избранном
  r = await put(u, A, code); assert.equal(r.json.favorite, true, 'новое добавление ставит сердечко');
  r = await put(u, A, code); assert.equal(r.json.favorite, true);
  s = await state(u); assert.equal(favOf(s).filter((x) => x === code).length, 1, 'без дублей');
  assert.equal((await call('DELETE', `/api/me/collections/${A}`, null, { cookie: u.cookie })).status, 200);
  s = await state(u); assert.equal(colOf(s, A), null); assert.ok(colOf(s, B).includes(code)); assert.ok(favOf(s).includes(code));
  // повторная установка сердечка не меняет состав подборок
  await put(u, 'favorites', code, false); await put(u, 'favorites', code, true);
  s = await state(u); assert.ok(colOf(s, B).includes(code));
  // 6. «Убрать из избранного и подборок» — карта исчезает из Б и избранного, подборка Б остаётся
  r = await call('POST', '/api/me/favorites/remove-all', { code }, { cookie: u.cookie });
  assert.equal(r.status, 200); assert.equal(r.json.favorite, false);
  s = await state(u); assert.equal(favOf(s).includes(code), false); assert.deepEqual(colOf(s, B), [], 'подборка осталась пустой');
});

test('7. Подборка для встреч, открытки, образы и чужие данные не меняются', async () => {
  const owner = await call('POST', '/api/auth/owner', { password: process.env.ADMIN_PASSWORD });
  const fac = { cookie: owner.cookie };
  const other = await login('saved-other@example.org', 'Другой');
  const cards = (await call('GET', '/api/cards')).json.cards.filter((c) => !c.isDemo);
  const [k1, k2, k3] = [cards[1].code, cards[2].code, cards[3].code];
  // подборка для встреч владельца: k2 и k3
  const fid = (await call('POST', '/api/collections', { title: 'Встреча' }, fac)).json.id;
  assert.equal((await call('PUT', `/api/collections/${fid}/cards`, { codes: [k2, k3] }, fac)).status, 200);
  // у владельца — личная подборка с k3, сердечко на k1, открытка и образ с k3
  const P = (await call('POST', '/api/me/collections', { title: 'Личная' }, fac)).json.id;
  await put(fac, P, k3);
  await put(fac, 'favorites', k1);
  await call('PUT', '/api/me/postcards/p1', { code: k3, design: { text: 'Привет' } }, fac);
  await call('PUT', '/api/me/images/i1', { code: k3, words: ['свет', 'путь'], text: 'Образ' }, fac);
  // у другого — те же карты
  await put(other, 'favorites', k3); const OP = (await call('POST', '/api/me/collections', { title: 'Его' }, { cookie: other.cookie })).json.id; await put(other, OP, k3);

  // карта без подборок: снятие — сразу, ничего больше
  await call('POST', '/api/me/favorites/remove-all', { code: k1 }, fac);
  // карта только в подборке для встреч (k2): у личного её нет — снятие ничего не трогает
  await call('POST', '/api/me/favorites/remove-all', { code: k2 }, fac);
  // карта и в личной подборке, и в подборке для встреч (k3)
  await call('POST', '/api/me/favorites/remove-all', { code: k3 }, fac);
  const s = await state(fac);
  assert.equal(favOf(s).length, 0); assert.deepEqual(colOf(s, P), []);
  assert.equal(s.postcards.length, 1); assert.equal(s.images.length, 1);
  const d = (await call('GET', `/api/collections/${fid}`, null, fac)).json;
  const facCodes = (d.cards || d.codes || []).map((x) => (typeof x === 'string' ? x : x.code));
  assert.deepEqual(facCodes.sort(), [k2, k3].sort(), 'подборка для встреч не изменилась');
  const o = await state(other);
  assert.ok(favOf(o).includes(k3) && colOf(o, OP).includes(k3), 'чужие данные не тронуты');
  // чужую подборку менять нельзя
  assert.equal((await put(fac, OP, k1)).status, 404);
});

test('Снятие — только вошедшим и со своего сайта; несуществующая карта — not_found', async () => {
  assert.equal((await call('POST', '/api/me/favorites/remove-all', { code: 'DC-0001' })).status, 401);
  const u = await login('saved-b@example.org', 'Б');
  assert.equal((await call('POST', '/api/me/favorites/remove-all', { code: 'DC-9999' }, { cookie: u.cookie })).status, 404);
  assert.equal((await call('POST', '/api/me/favorites/remove-all', { code: 'DC-0001' }, { cookie: u.cookie, origin: 'https://evil.example.org' })).status, 403);
});
