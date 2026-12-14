// Страница заявки на печатные колоды (13.12.2026): сумма колод в предварительных заявках — публично, только число, без демо и
// обработанных; кабинет фасилитатора: «моя идущая встреча» — только своя, после завершения — пусто. Адреса — example.org.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-prfac-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password-long-enough';
const app = require('../server/index.js');
const db = require('../server/db');
const limits = require('../server/limits');

let server; let base;
async function call(method, url, body, { cookie, visitor } = {}) {
  const headers = {};
  if (method !== 'GET') headers.Origin = base;
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  if (visitor) headers['X-DC-Visitor'] = visitor;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user };
}
let admin; let member; let fac1; let fac2;

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password-long-enough' })).cookie;
  member = await login('prf-member@example.org', 'Участник');
  fac1 = await login('prf-fac1@example.org', 'Фасилитатор');
  fac2 = await login('prf-fac2@example.org', 'Другой');
  for (const u of [fac1, fac2]) await call('POST', `/api/admin/users/${u.user.id}/roles`, { role: 'facilitator', grant: true }, { cookie: admin });
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('сумма колод: публично, только числа; демо и заявки вне тиража не считаются', async () => {
  limits.reset();
  const t0 = (await call('GET', '/api/print-request/total')).json; assert.equal(t0.decks, 0); assert.equal(t0.requests, 0);
  const run = t0.run.id;
  assert.equal((await call('POST', '/api/print-request', { count: 30, country: 'Россия', city: 'Казань', key: 'k-member-0000000001' }, { cookie: member.cookie })).status, 201);
  // гость заявку не отправляет (15.12.2026); заявка, оставленная гостем раньше, считается
  assert.equal((await call('POST', '/api/print-request', { count: 12, country: 'Таиланд', city: 'Чиангмай', email: 'prf-guest@example.org', key: 'k-guest-00000000001' }, { visitor: 'prf-guest-visitor-000001' })).status, 401);
  db.prepare("INSERT INTO print_requests (user_id, count, country, city, contact_email, run_id) VALUES (NULL, 12, 'Таиланд', 'Чиангмай', 'prf-guest@example.org', ?)").run(run);
  // демо и заявка вне выпущенного тиража (lapsed) — не в счёт (16.12.2026: «обработана» больше не исключает заявку)
  db.prepare("INSERT INTO print_requests (user_id, count, country, city, is_demo, run_id) VALUES (?, 500, 'X', 'Y', 1, ?)").run(member.user.id, run);
  db.prepare("INSERT INTO print_requests (user_id, count, country, city, status, run_id) VALUES (?, 700, 'X', 'Y', 'lapsed', ?)").run(fac2.user.id, run);
  const t = await call('GET', '/api/print-request/total');
  assert.equal(t.status, 200);
  assert.deepEqual(t.json, { run: { id: run, status: 'collecting', price: null, finalPrice: null }, decks: 42, requests: 2, confirmedDecks: 0 }, 'только числа — без людей, городов и комментариев');
  assert.ok(!JSON.stringify(t.json).includes('example.org'));
});

test('идущая встреча в кабинете — только своя, после завершения пусто', async () => {
  const col = (await call('POST', '/api/collections', { title: 'Для пульта' }, { cookie: fac1.cookie })).json.id;
  await call('PUT', `/api/collections/${col}/cards`, { codes: ['DC-0010', 'DC-0011'] }, { cookie: fac1.cookie });
  assert.equal((await call('GET', '/api/fac/live/active', null, { cookie: fac1.cookie })).json.session, null);
  const s = await call('POST', '/api/fac/live', { collectionId: col }, { cookie: fac1.cookie });
  assert.equal(s.status, 201);
  const a = (await call('GET', '/api/fac/live/active', null, { cookie: fac1.cookie })).json.session;
  assert.equal(a.id, s.json.id); assert.equal(a.title, 'Для пульта'); assert.ok(a.startedAt);
  assert.equal((await call('GET', '/api/fac/live/active', null, { cookie: fac2.cookie })).json.session, null, 'чужая идущая встреча не видна');
  assert.equal((await call('GET', '/api/fac/live/active', null, { cookie: admin })).json.session, null, 'и администратору как фасилитатору — только своя');
  assert.equal((await call('GET', '/api/fac/live/active', null, { cookie: member.cookie })).status, 403);
  assert.equal((await call('GET', '/api/fac/live/active')).status, 401);
  await call('POST', `/api/fac/live/${s.json.id}/end`, {}, { cookie: fac1.cookie });
  assert.equal((await call('GET', '/api/fac/live/active', null, { cookie: fac1.cookie })).json.session, null);
});
