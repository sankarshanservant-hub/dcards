// Предварительная заявка на печатную колоду (13.12.2026): общая страница — гость с email и участник любой роли; повтор той же
// отправки — одна запись; старые заявки (прежний формат, из кабинета фасилитатора) переносятся и видны в обоих списках;
// список и запись — только администратору и назначенному ответственному (роль print); роль — только подтверждённому аккаунту.
// База создаётся заранее в прежнем формате (user_id NOT NULL, роли без print), чтобы проверить перенос. Адреса — example.org.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-print-'));
{ // прежний формат: заявка фасилитатора и роль куратора
  const old = new DatabaseSync(path.join(dataDir, 'dcards.sqlite'));
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL, public_name TEXT NOT NULL DEFAULT '',
      is_demo INTEGER NOT NULL DEFAULT 0, demo_key TEXT UNIQUE, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), last_login_at TEXT);
    CREATE TABLE user_roles (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('artist','curator','facilitator','admin')),
      granted_by INTEGER, granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), PRIMARY KEY (user_id, role));
    CREATE TABLE print_requests (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done')), is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), count INTEGER, country TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '',
      comment TEXT NOT NULL DEFAULT '', updated_at TEXT);
    INSERT INTO users (id, email, name, last_login_at) VALUES (1, 'old-fac@example.org', 'Прежний фасилитатор', '2026-11-30T10:00:00Z');
    INSERT INTO user_roles (user_id, role) VALUES (1, 'facilitator');
    INSERT INTO print_requests (user_id, count, country, city, comment) VALUES (1, 3, 'Россия', 'Казань', 'старая заявка');`);
  old.close();
}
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
let admin; let member; let curA; let curB;
const V1 = 'guest-browser-0000000001';
const grant = (u, role, g = true) => call('POST', `/api/admin/users/${u.user.id}/roles`, { role, grant: g }, { cookie: admin });

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password-long-enough' })).cookie;
  member = await login('pr-member@example.org', 'Участник');
  curA = await login('pr-cur-a@example.org', 'Куратор А');
  curB = await login('pr-cur-b@example.org', 'Куратор Б');
  for (const c of [curA, curB]) await grant(c, 'curator');
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('перенос: прежняя заявка и роль сохранились, гостевая строка допустима', () => {
  const row = db.prepare('SELECT * FROM print_requests WHERE user_id = 1').get();
  assert.equal(row.comment, 'старая заявка'); assert.equal(row.count, 3);
  assert.deepEqual(db.prepare('SELECT role FROM user_roles WHERE user_id = 1').all().map((r) => r.role), ['facilitator']);
  assert.doesNotMatch(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'print_requests'").get().sql, /user_id\s+INTEGER\s+NOT NULL/i);
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'user_roles'").get().sql, /'print'/);
});

test('гость: без email — ошибка; с email — заявка; повтор того же ключа — та же запись', async () => {
  limits.reset();
  const body = { count: 2, country: 'Таиланд', city: 'Чиангмай', comment: 'для клуба', key: 'guest-key-0001' };
  let r = await call('POST', '/api/print-request', body, { visitor: V1 });
  assert.equal(r.status, 400); assert.equal(r.json.error, 'email_required');
  r = await call('POST', '/api/print-request', { ...body, email: 'не почта' }, { visitor: V1 });
  assert.equal(r.json.error, 'bad_email');
  const n0 = db.prepare('SELECT COUNT(*) AS n FROM print_requests').get().n;
  const [a, b] = await Promise.all([1, 2].map(() => call('POST', '/api/print-request', { ...body, email: 'guest1@example.org' }, { visitor: V1 })));
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  assert.equal(a.json.request.id, b.json.request.id, 'двойное нажатие — одна запись');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM print_requests').get().n, n0 + 1);
  const g = db.prepare('SELECT * FROM print_requests WHERE id = ?').get(a.json.request.id);
  assert.equal(g.user_id, null); assert.equal(g.contact_email, 'guest1@example.org');
  // свой браузер видит свою заявку, чужой — нет
  assert.equal((await call('GET', '/api/print-request', null, { visitor: V1 })).json.request.id, g.id);
  assert.equal((await call('GET', '/api/print-request', null, { visitor: 'other-browser-00000000002' })).json.request, null);
  // тот же ключ из другого браузера не отдаёт чужую заявку
  const x = await call('POST', '/api/print-request', { ...body, email: 'guest2@example.org' }, { visitor: 'other-browser-00000000002' });
  assert.equal(x.status, 400); assert.equal(x.json.error, 'bad_key');
});

test('участник: заявка без email в форме, повторная отправка исправляет ту же', async () => {
  limits.reset();
  const r1 = await call('POST', '/api/print-request', { count: 1, country: 'Россия', city: 'Москва', key: 'member-key-0001' }, { cookie: member.cookie });
  assert.equal(r1.status, 201); assert.ok(r1.json.created);
  const r2 = await call('POST', '/api/print-request', { count: 5, country: 'Россия', city: 'Москва', key: 'member-key-0002' }, { cookie: member.cookie });
  assert.ok(r2.json.updated); assert.equal(r2.json.request.id, r1.json.request.id); assert.equal(r2.json.request.count, 5);
  const me = (await call('GET', '/api/print-request', null, { cookie: member.cookie })).json;
  assert.equal(me.request.count, 5); assert.equal(me.contact.email, 'pr-member@example.org');
});

test('доступ к списку и записи: до назначения — только администратор', async () => {
  const list = await call('GET', '/api/print-requests', null, { cookie: admin });
  assert.equal(list.status, 200);
  const old = list.json.requests.find((x) => x.comment === 'старая заявка');
  assert.ok(old, 'старая заявка в списке администратора'); assert.equal(old.email, 'old-fac@example.org');
  const guest = list.json.requests.find((x) => x.guest);
  assert.equal(guest.email, 'guest1@example.org');
  for (const [who, c] of [['куратор А', curA.cookie], ['куратор Б', curB.cookie], ['участник', member.cookie]]) {
    assert.equal((await call('GET', '/api/print-requests', null, { cookie: c })).status, 403, who);
    assert.equal((await call('GET', `/api/print-requests/${old.id}`, null, { cookie: c })).status, 403, who);
  }
  assert.equal((await call('GET', '/api/print-requests')).status, 401, 'гость');
  assert.equal((await call('GET', `/api/print-requests/${old.id}`)).status, 401, 'гость — запись');
  assert.equal((await call('GET', '/api/admin/print-requests', null, { cookie: curA.cookie })).status, 403);
});

test('назначенный ответственный (print) видит тот же список и запись; другой куратор — нет; отметить — только администратор', async () => {
  assert.equal((await grant(curA, 'print')).status, 200);
  const a = (await call('GET', '/api/print-requests', null, { cookie: admin })).json.requests;
  const p = await call('GET', '/api/print-requests', null, { cookie: curA.cookie });
  assert.equal(p.status, 200); assert.equal(p.json.canMark, false);
  assert.deepEqual(p.json.requests.map((x) => x.id), a.map((x) => x.id), 'оба кабинета читают одни и те же заявки');
  const one = await call('GET', `/api/print-requests/${a[0].id}`, null, { cookie: curA.cookie });
  assert.equal(one.status, 200); assert.equal(one.json.request.id, a[0].id);
  for (const bad of ['999999', '12abc', '0x10']) assert.equal((await call('GET', `/api/print-requests/${bad}`, null, { cookie: curA.cookie })).status, 404, bad);
  assert.equal((await call('GET', '/api/print-requests', null, { cookie: curB.cookie })).status, 403, 'другой куратор');
  assert.equal((await call('POST', `/api/admin/print-requests/${a[0].id}/done`, {}, { cookie: curA.cookie })).status, 403, 'ответственный не меняет статус');
  // снять роль — доступа снова нет
  await grant(curA, 'print', false);
  assert.equal((await call('GET', '/api/print-requests', null, { cookie: curA.cookie })).status, 403);
});

test('роль print — только подтверждённому аккаунту', async () => {
  const id = Number(db.prepare("INSERT INTO users (email, name) VALUES ('never-logged@example.org', 'Не входил')").run().lastInsertRowid);
  const r = await call('POST', `/api/admin/users/${id}/roles`, { role: 'print', grant: true }, { cookie: admin });
  assert.equal(r.status, 400); assert.equal(r.json.error, 'print_needs_confirmed');
  const noMail = Number(db.prepare("INSERT INTO users (name, last_login_at) VALUES ('Без почты', '2026-12-01T00:00:00Z')").run().lastInsertRowid);
  assert.equal((await call('POST', `/api/admin/users/${noMail}/roles`, { role: 'print', grant: true }, { cookie: admin })).json.error, 'print_needs_confirmed');
  assert.equal((await call('POST', `/api/admin/users/${id}/roles`, { role: 'print', grant: true }, { cookie: member.cookie })).status, 403, 'выдаёт только администратор');
});

test('гость: лимит частоты по адресу', async () => {
  limits.reset();
  let last;
  for (let i = 0; i < 12; i++) last = await call('POST', '/api/print-request', { count: 1, country: 'A', city: 'B', email: `g${i}@example.org`, key: `limit-key-${String(i).padStart(4, '0')}` }, { visitor: `limit-browser-${String(i).padStart(10, '0')}` });
  assert.equal(last.status, 429);
});
