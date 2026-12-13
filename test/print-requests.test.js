// Предварительная заявка на печатную колоду: общая страница; с 15.12.2026 отправить может только вошедший (гость — 401),
// одна действующая заявка на человека; повтор той же отправки — одна запись; старые заявки (прежний формат, из кабинета
// фасилитатора, и гостевые) переносятся и видны администратору; список и запись — только администратору и ответственным
// (роль print, назначение по email подтверждённого аккаунта, отзыв); расчёт, публикация с одним уведомлением, подтверждение
// заказа владельцем заявки (повтор и одновременные запросы — одно подтверждение).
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
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'print_requests'").get().sql, /'quoted','confirmed'/);
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'user_roles'").get().sql, /'print'/);
});

test('гость не может оставить заявку: 401 need_login, записи нет; старая гостевая заявка остаётся', async () => {
  limits.reset();
  const n0 = db.prepare('SELECT COUNT(*) AS n FROM print_requests').get().n;
  const body = { count: 2, country: 'Таиланд', city: 'Чиангмай', comment: 'для клуба', email: 'guest1@example.org', key: 'guest-key-0001' };
  const r = await call('POST', '/api/print-request', body, { visitor: V1 });
  assert.equal(r.status, 401); assert.equal(r.json.error, 'need_login');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM print_requests').get().n, n0);
  assert.equal((await call('GET', '/api/print-request', null, { visitor: V1 })).json.request, null);
  // гостевая заявка, оставленная до 15.12.2026, — в базе как была (её увидит администратор)
  db.prepare("INSERT INTO print_requests (user_id, count, country, city, contact_email, visitor) VALUES (NULL, 2, 'Таиланд', 'Чиангмай', 'guest1@example.org', ?)").run(V1);
});

test('участник: заявка без email в форме, повторная отправка исправляет ту же', async () => {
  limits.reset();
  const r1 = await call('POST', '/api/print-request', { count: 1, country: 'Россия', city: 'Москва', key: 'member-key-0001' }, { cookie: member.cookie });
  assert.equal(r1.status, 201); assert.ok(r1.json.created);
  const r2 = await call('POST', '/api/print-request', { count: 5, country: 'Россия', city: 'Москва', key: 'member-key-0002' }, { cookie: member.cookie });
  assert.ok(r2.json.updated); assert.equal(r2.json.request.id, r1.json.request.id); assert.equal(r2.json.request.count, 5);
  const me = (await call('GET', '/api/print-request', null, { cookie: member.cookie })).json;
  assert.equal(me.request.count, 5); assert.equal(me.request.quote, null);
  // двойное нажатие с одним ключом — одна запись
  const n0 = db.prepare('SELECT COUNT(*) AS n FROM print_requests WHERE user_id = ?').get(member.user.id).n;
  const [a, b] = await Promise.all([1, 2].map(() => call('POST', '/api/print-request', { count: 5, country: 'Россия', city: 'Москва', key: 'member-key-0003' }, { cookie: member.cookie })));
  assert.equal(a.json.request.id, b.json.request.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM print_requests WHERE user_id = ?').get(member.user.id).n, n0);
  assert.equal(n0, 1, 'у человека одна заявка');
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
  const add = await call('POST', '/api/admin/print-staff', { email: 'PR-Cur-A@example.org ' }, { cookie: admin });
  assert.equal(add.status, 200); assert.deepEqual(add.json.people.map((x) => x.email), ['pr-cur-a@example.org']);
  const a = (await call('GET', '/api/print-requests', null, { cookie: admin })).json.requests;
  const p = await call('GET', '/api/print-requests', null, { cookie: curA.cookie });
  assert.equal(p.status, 200); assert.equal(p.json.canMark, false);
  assert.deepEqual(p.json.requests.map((x) => x.id), a.map((x) => x.id), 'оба кабинета читают одни и те же заявки');
  const one = await call('GET', `/api/print-requests/${a[0].id}`, null, { cookie: curA.cookie });
  assert.equal(one.status, 200); assert.equal(one.json.request.id, a[0].id);
  for (const bad of ['999999', '12abc', '0x10']) assert.equal((await call('GET', `/api/print-requests/${bad}`, null, { cookie: curA.cookie })).status, 404, bad);
  assert.equal((await call('GET', '/api/print-requests', null, { cookie: curB.cookie })).status, 403, 'другой куратор');
  assert.equal((await call('POST', `/api/admin/print-requests/${a[0].id}/done`, {}, { cookie: curA.cookie })).status, 403, 'ответственный не меняет статус');
  // ответственный видит контакт заявителя: имя и email аккаунта
  const m = p.json.requests.find((x) => x.userId === member.user.id);
  assert.equal(m.email, 'pr-member@example.org'); assert.equal(m.name, 'Участник');
  // отозвать — доступа снова нет, и к записи по прямому адресу тоже
  const rv = await call('POST', `/api/admin/print-staff/${curA.user.id}/revoke`, {}, { cookie: admin });
  assert.equal(rv.status, 200); assert.deepEqual(rv.json.people, []);
  assert.equal((await call('GET', '/api/print-requests', null, { cookie: curA.cookie })).status, 403);
  assert.equal((await call('GET', `/api/print-requests/${a[0].id}`, null, { cookie: curA.cookie })).status, 403, 'прямой адрес записи');
  assert.ok(db.prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role = 'curator'").get(curA.user.id), 'роль куратора осталась');
});

test('роль print — только подтверждённому аккаунту', async () => {
  const id = Number(db.prepare("INSERT INTO users (email, name) VALUES ('never-logged@example.org', 'Не входил')").run().lastInsertRowid);
  const r = await call('POST', `/api/admin/users/${id}/roles`, { role: 'print', grant: true }, { cookie: admin });
  assert.equal(r.status, 400); assert.equal(r.json.error, 'print_needs_confirmed');
  const noMail = Number(db.prepare("INSERT INTO users (name, last_login_at) VALUES ('Без почты', '2026-12-01T00:00:00Z')").run().lastInsertRowid);
  assert.equal((await call('POST', `/api/admin/users/${noMail}/roles`, { role: 'print', grant: true }, { cookie: admin })).json.error, 'print_needs_confirmed');
  assert.equal((await call('POST', `/api/admin/users/${id}/roles`, { role: 'print', grant: true }, { cookie: member.cookie })).status, 403, 'выдаёт только администратор');
});

test('ответственные: только подтверждённый аккаунт, только администратор; куратору роль не даёт права', async () => {
  db.prepare("INSERT INTO users (email, name) VALUES ('never-in@example.org', 'Не входил')").run();
  for (const email of ['never-in@example.org', 'nobody@example.org', 'не почта', '']) {
    const r = await call('POST', '/api/admin/print-staff', { email }, { cookie: admin });
    assert.equal(r.status, 400, email); assert.equal(r.json.error, 'print_needs_confirmed', email);
  }
  assert.equal((await call('POST', '/api/admin/print-staff', { email: 'pr-cur-b@example.org' }, { cookie: curB.cookie })).status, 403, 'куратор не назначает');
  assert.equal((await call('GET', '/api/admin/print-staff', null, { cookie: curB.cookie })).status, 403);
  assert.equal((await call('POST', '/api/admin/print-staff/999999/revoke', {}, { cookie: admin })).status, 404);
  assert.deepEqual((await call('GET', '/api/admin/print-staff', null, { cookie: admin })).json.people, []);
});

// Расчёт и подтверждение (15.12.2026)
let buyerA; let buyerB; let reqA; let reqB;
const bellOf = (uid) => db.prepare("SELECT * FROM notifications WHERE user_id = ? AND kind = 'print_decks' ORDER BY id").all(uid);
test('расчёт: черновик не виден заявителю; опубликовать — только после сохранения; одно уведомление', async () => {
  limits.reset();
  buyerA = await login('pr-buyer-a@example.org', 'Покупатель А');
  buyerB = await login('pr-buyer-b@example.org', 'Покупатель Б');
  reqA = (await call('POST', '/api/print-request', { count: 2, country: 'Россия', city: 'Москва', key: 'buyer-a-key-01' }, { cookie: buyerA.cookie })).json.request;
  reqB = (await call('POST', '/api/print-request', { count: 2, country: 'Таиланд', city: 'Чиангмай', key: 'buyer-b-key-01' }, { cookie: buyerB.cookie })).json.request;
  assert.equal((await call('POST', `/api/admin/print-requests/${reqA.id}/publish`, {}, { cookie: admin })).json.error, 'print_quote_unsaved');
  for (const bad of [{ pricePerDeck: 0, delivery: 10 }, { pricePerDeck: 'abc', delivery: 10 }, { pricePerDeck: 1200, delivery: -1 }, { pricePerDeck: 1.5, delivery: 1 }]) {
    assert.equal((await call('POST', `/api/admin/print-requests/${reqA.id}/quote`, bad, { cookie: admin })).status, 400, JSON.stringify(bad));
  }
  const sa = await call('POST', `/api/admin/print-requests/${reqA.id}/quote`, { pricePerDeck: 1200, delivery: 400 }, { cookie: admin });
  assert.equal(sa.status, 200); assert.deepEqual(sa.json.request.draft, { pricePerDeck: 1200, delivery: 400, total: 2800 });
  await call('POST', `/api/admin/print-requests/${reqB.id}/quote`, { pricePerDeck: 1200, delivery: 900 }, { cookie: admin });
  // черновик заявителю не виден
  assert.equal((await call('GET', '/api/print-request', null, { cookie: buyerA.cookie })).json.request.quote, null);
  // куратор и ответственный не считают и не публикуют
  assert.equal((await call('POST', `/api/admin/print-requests/${reqA.id}/quote`, { pricePerDeck: 1, delivery: 0 }, { cookie: curB.cookie })).status, 403);
  assert.equal((await call('POST', `/api/admin/print-requests/${reqA.id}/publish`, {}, { cookie: curB.cookie })).status, 403);
  // /total ничего не шлёт и суммы не трогает
  await call('GET', '/api/print-request/total');
  assert.equal(bellOf(buyerA.user.id).length, 0);
  for (const r of [reqA, reqB]) {
    const p1 = await call('POST', `/api/admin/print-requests/${r.id}/publish`, {}, { cookie: admin });
    assert.equal(p1.status, 200); assert.equal(p1.json.published, true); assert.equal(p1.json.request.status, 'quoted');
    const p2 = await call('POST', `/api/admin/print-requests/${r.id}/publish`, {}, { cookie: admin });
    assert.equal(p2.json.published, false, 'тот же расчёт ещё раз — без новой версии');
  }
  const bA = bellOf(buyerA.user.id);
  assert.equal(bA.length, 1, 'одно уведомление');
  assert.equal(bA[0].title, 'Колоды готовы к печати. Подтвердите ваш заказ');
  assert.equal(bA[0].url, '/print-request?from=bell#order');
  assert.equal(bellOf(buyerB.user.id).length, 1);
  const qa = (await call('GET', '/api/print-request', null, { cookie: buyerA.cookie })).json.request;
  const qb = (await call('GET', '/api/print-request', null, { cookie: buyerB.cookie })).json.request;
  assert.equal(qa.status, 'quoted'); assert.deepEqual([qa.quote.pricePerDeck, qa.quote.delivery, qa.quote.total], [1200, 400, 2800]);
  assert.deepEqual([qb.quote.pricePerDeck, qb.quote.delivery, qb.quote.total], [1200, 900, 3300]);
  assert.notEqual(qa.quote.total, qb.quote.total, 'разная доставка — разный итог');
  // пока готовится заказ — новую заявку не создать
  assert.equal((await call('POST', '/api/print-request', { count: 9, country: 'Россия', city: 'Москва', key: 'buyer-a-key-02' }, { cookie: buyerA.cookie })).json.error, 'print_request_locked');
  // ответственный за печать видит суммы и статус, но не меняет
  await call('POST', '/api/admin/print-staff', { email: 'pr-cur-a@example.org' }, { cookie: admin });
  const st = (await call('GET', `/api/print-requests/${reqA.id}`, null, { cookie: curA.cookie })).json.request;
  assert.equal(st.status, 'quoted'); assert.equal(st.quote.total, 2800);
  assert.equal((await call('POST', `/api/admin/print-requests/${reqA.id}/quote`, { pricePerDeck: 1, delivery: 0 }, { cookie: curA.cookie })).status, 403);
  await call('POST', `/api/admin/print-staff/${curA.user.id}/revoke`, {}, { cookie: admin });
});

test('новая версия расчёта — новое уведомление; подтверждение старой версии не проходит', async () => {
  await call('POST', `/api/admin/print-requests/${reqB.id}/quote`, { pricePerDeck: 1000, delivery: 900 }, { cookie: admin });
  const before = (await call('GET', '/api/print-request', null, { cookie: buyerB.cookie })).json.request;
  assert.equal(before.quote.total, 3300, 'до публикации заявитель видит прежний расчёт');
  await call('POST', `/api/admin/print-requests/${reqB.id}/publish`, {}, { cookie: admin });
  assert.equal(bellOf(buyerB.user.id).length, 2);
  const old = await call('POST', `/api/print-request/${reqB.id}/confirm`, { version: before.quote.version }, { cookie: buyerB.cookie });
  assert.equal(old.status, 400); assert.equal(old.json.error, 'print_quote_changed');
  const now = (await call('GET', '/api/print-request', null, { cookie: buyerB.cookie })).json.request;
  assert.equal(now.quote.total, 2900);
  const ok = await call('POST', `/api/print-request/${reqB.id}/confirm`, { version: now.quote.version }, { cookie: buyerB.cookie });
  assert.equal(ok.status, 200); assert.equal(ok.json.request.status, 'confirmed'); assert.equal(ok.json.request.confirmedTotal, 2900);
});

test('подтверждение: чужой — not_found; повтор и одновременные запросы — одно подтверждение; после — расчёт не меняется', async () => {
  // чужой не подтверждает и не видит
  for (const c of [buyerB.cookie, member.cookie]) {
    const r = await call('POST', `/api/print-request/${reqA.id}/confirm`, { version: 1 }, { cookie: c });
    assert.equal(r.status, 404); assert.equal(r.json.error, 'not_found');
  }
  assert.equal((await call('GET', `/api/print-requests/${reqA.id}`, null, { cookie: buyerB.cookie })).status, 403);
  assert.equal((await call('POST', `/api/print-request/${reqA.id}/confirm`, { version: 1 })).status, 401, 'гость');
  for (const bad of ['12abc', '0x10', '0']) assert.equal((await call('POST', `/api/print-request/${bad}/confirm`, {}, { cookie: buyerA.cookie })).status, 404, bad);
  const v = (await call('GET', '/api/print-request', null, { cookie: buyerA.cookie })).json.request.quote.version;
  const rs = await Promise.all(Array.from({ length: 20 }, () => call('POST', `/api/print-request/${reqA.id}/confirm`, { version: v }, { cookie: buyerA.cookie })));
  assert.ok(rs.every((r) => r.status === 200 && r.json.request.status === 'confirmed' && r.json.request.confirmedTotal === 2800));
  assert.equal(rs.filter((r) => r.json.confirmed).length, 1, 'подтверждение записано один раз');
  const row = db.prepare('SELECT * FROM print_requests WHERE id = ?').get(reqA.id);
  assert.equal(row.status, 'confirmed'); assert.equal(row.confirmed_total, 2800);
  const again = await call('POST', `/api/print-request/${reqA.id}/confirm`, { version: v }, { cookie: buyerA.cookie });
  assert.equal(again.json.request.confirmedAt, row.confirmed_at, 'повтор отвечает тем же');
  assert.equal((await call('POST', `/api/admin/print-requests/${reqA.id}/quote`, { pricePerDeck: 1, delivery: 0 }, { cookie: admin })).json.error, 'print_quote_locked');
  assert.equal((await call('POST', `/api/admin/print-requests/${reqA.id}/publish`, {}, { cookie: admin })).json.error, 'print_quote_locked');
  // в списке администратора — статус и суммы; старая гостевая заявка — с email
  const list = (await call('GET', '/api/print-requests', null, { cookie: admin })).json.requests;
  const la = list.find((x) => x.id === reqA.id);
  assert.equal(la.status, 'confirmed'); assert.equal(la.confirmedTotal, 2800); assert.equal(la.draft.delivery, 400);
  assert.ok(list.some((x) => x.guest && x.email === 'guest1@example.org'));
  // «новая» (без расчёта) подтвердить нельзя
  const mreq = (await call('GET', '/api/print-request', null, { cookie: member.cookie })).json.request;
  assert.equal((await call('POST', `/api/print-request/${mreq.id}/confirm`, {}, { cookie: member.cookie })).json.error, 'print_not_quoted');
  // шкала тиража считает и подтверждённые
  assert.ok((await call('GET', '/api/print-request/total')).json.decks >= 2 + 2 + 5);
});

test('вошедший: лимит частоты отправок', async () => {
  limits.reset();
  let last;
  for (let i = 0; i < 32; i++) last = await call('POST', '/api/print-request', { count: 1 + (i % 3), country: 'A', city: 'B', key: `limit-key-${String(i).padStart(4, '0')}` }, { cookie: member.cookie });
  assert.equal(last.status, 429);
});
