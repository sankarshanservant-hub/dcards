// Печатные колоды: заявка (только вошедший, одна действующая в тираже, повтор — одна запись), перенос старых заявок в тираж
// (в том числе «обработанной»), общий итог тиража одинаков для всех, список и запись — администратору и ответственным (роль
// print). Тиражи (16.12.2026): запрос подтверждения с предпросмотром, подтверждение, цена по подтверждённому тиражу, снижение
// без нового согласия и защита от повышения, «Написать подтвердившим», «Колоды готовы к печати» с перепроверкой, новый тираж.
// База создаётся заранее в прежнем формате (user_id NOT NULL, статусы new/done, роли без print), чтобы проверить перенос.
// Адреса — example.org.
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
    INSERT INTO print_requests (user_id, count, country, city, comment) VALUES (1, 3, 'Россия', 'Казань', 'старая заявка');
    INSERT INTO users (id, email, name, last_login_at) VALUES (2, 'old-done@example.org', 'Прежний заявитель', '2026-12-01T10:00:00Z');`);
  old.close();
}
// Счётчик 0/2 (проверка 14.12.2026): одна заявка на 2 колоды со статусом «обработана» (done). Прежний общий итог считал только
// status = 'new' (до 15.12.2026), затем status IN ('new','quoted','confirmed') — «обработанная» заявка выпадала из итога на любом
// входе. Воспроизводим на копии базы до переноса: оба прежних запроса дают 0.
const OLD_TOTAL_1213 = "SELECT COALESCE(SUM(count), 0) AS n FROM print_requests WHERE status = 'new' AND is_demo = 0";
const OLD_TOTAL_1215 = "SELECT COALESCE(SUM(count), 0) AS n FROM print_requests WHERE status IN ('new','quoted','confirmed') AND is_demo = 0";
let oldTotals;
{
  const copy = path.join(dataDir, 'copy.sqlite'); fs.copyFileSync(path.join(dataDir, 'dcards.sqlite'), copy);
  const c = new DatabaseSync(copy);
  c.exec("DELETE FROM print_requests; INSERT INTO print_requests (user_id, count, country, city, status) VALUES (2, 2, 'Россия', 'Москва', 'done');");
  oldTotals = [c.prepare(OLD_TOTAL_1213).get().n, c.prepare(OLD_TOTAL_1215).get().n];
  c.close(); fs.rmSync(copy);
  // та же «обработанная» заявка — в рабочей тестовой базе до переноса
  const o = new DatabaseSync(path.join(dataDir, 'dcards.sqlite'));
  o.exec("INSERT INTO print_requests (user_id, count, country, city, comment, status) VALUES (2, 2, 'Россия', 'Москва', 'обработанная', 'done');");
  o.close();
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

test('причина 0/2: прежний итог не считал «обработанную» заявку; теперь она в итоге тиража', async () => {
  assert.deepEqual(oldTotals, [0, 0], 'прежние запросы итога на «обработанной» заявке на 2 колоды дают 0');
  const done = db.prepare('SELECT * FROM print_requests WHERE user_id = 2').get();
  assert.equal(done.status, 'new'); assert.equal(done.legacy_status, 'done'); assert.equal(done.count, 2); assert.equal(done.comment, 'обработанная');
  assert.equal(done.run_id, db.prepare('SELECT id FROM print_runs ORDER BY id DESC LIMIT 1').get().id);
  const t = (await call('GET', '/api/print-request/total')).json;
  assert.equal(t.decks, 3 + 2, 'старая заявка 3 + «обработанная» 2');
  // from на итог не влияет: один и тот же ответ, без кэша
  const res = await fetch(base + '/api/print-request/total'); assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('перенос: прежняя заявка и роль сохранились, гостевая строка допустима', () => {
  const row = db.prepare('SELECT * FROM print_requests WHERE user_id = 1').get();
  assert.equal(row.comment, 'старая заявка'); assert.equal(row.count, 3); assert.ok(row.run_id);
  assert.deepEqual(db.prepare('SELECT role FROM user_roles WHERE user_id = 1').all().map((r) => r.role), ['facilitator']);
  assert.doesNotMatch(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'print_requests'").get().sql, /user_id\s+INTEGER\s+NOT NULL/i);
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'print_requests'").get().sql, /'lapsed'/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM print_runs').get().n, 1);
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
  db.prepare("INSERT INTO print_requests (user_id, count, country, city, contact_email, visitor, run_id) VALUES (NULL, 2, 'Таиланд', 'Чиангмай', 'guest1@example.org', ?, 1)").run(V1);
});

test('участник: заявка без email в форме, повторная отправка исправляет ту же', async () => {
  limits.reset();
  const r1 = await call('POST', '/api/print-request', { count: 1, country: 'Россия', city: 'Москва', key: 'member-key-0001' }, { cookie: member.cookie });
  assert.equal(r1.status, 201); assert.ok(r1.json.created);
  const r2 = await call('POST', '/api/print-request', { count: 5, country: 'Россия', city: 'Москва', key: 'member-key-0002' }, { cookie: member.cookie });
  assert.ok(r2.json.updated); assert.equal(r2.json.request.id, r1.json.request.id); assert.equal(r2.json.request.count, 5);
  const me = (await call('GET', '/api/print-request', null, { cookie: member.cookie })).json;
  assert.equal(me.request.count, 5); assert.equal(me.request.agreedPrice, null); assert.equal(me.run.status, 'collecting');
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
  for (const [m, url] of [['GET', '/api/admin/print-runs/1/ask-preview'], ['POST', '/api/admin/print-runs/1/ask'], ['POST', '/api/admin/print-runs/1/launch'], ['POST', '/api/admin/print-runs/new'], ['POST', '/api/admin/print-runs/1/message']]) {
    assert.equal((await call(m, url, m === 'POST' ? {} : null, { cookie: curA.cookie })).status, 403, `ответственный: ${url}`);
  }
  assert.ok(p.json.summary && p.json.run, 'ответственный видит сводку тиража');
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

test('старые маршруты расчёта по заявке убраны; «Требует внимания» без заявок на колоды', async () => {
  const id = db.prepare('SELECT id FROM print_requests ORDER BY id LIMIT 1').get().id;
  for (const s of ['done', 'quote', 'publish']) assert.equal((await call('POST', `/api/admin/print-requests/${id}/${s}`, {}, { cookie: admin })).status, 404, s);
  const att = (await call('GET', '/api/admin/attention', null, { cookie: admin })).json;
  assert.equal(att.decks, undefined);
});

test('вошедший: лимит частоты отправок', async () => {
  limits.reset();
  let last;
  for (let i = 0; i < 32; i++) last = await call('POST', '/api/print-request', { count: 1 + (i % 3), country: 'A', city: 'B', key: `limit-key-${String(i).padStart(4, '0')}` }, { cookie: member.cookie });
  assert.equal(last.status, 429);
});
