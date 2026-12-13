// Объявления проекта (13.12.2026): публикует только администратор; заголовок обязателен; повтор с тем же ключом — одна запись
// и одно уведомление на человека; получатели — зарегистрированные на момент публикации; лента не отмечает прочитанным;
// открытие записи отмечает и запись, и колокольчик; чужой/несуществующий id — not_found; текст хранится как есть.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-ann-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
const app = require('../server/index.js');
const db = require('../server/db');

let server; let base; let admin; let alice; let bob;
async function call(method, url, body, { cookie } = {}) {
  const headers = {}; if (body) headers['Content-Type'] = 'application/json'; if (cookie) headers.Cookie = cookie;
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
const bellOf = async (u) => (await call('GET', '/api/bell', null, { cookie: u.cookie })).json;
const annBell = async (u) => (await bellOf(u)).items.filter((n) => n.kind === 'announcement');

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = { cookie: (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie };
  alice = await login('ann-alice@example.org', 'Алиса');
  bob = await login('ann-bob@example.org', 'Борис');
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('публикует только администратор; заголовок обязателен; гость не читает ленту', async () => {
  assert.equal((await call('POST', '/api/admin/announcements', { title: 'Нет' }, { cookie: alice.cookie })).status, 403);
  assert.equal((await call('POST', '/api/admin/announcements', { title: 'Нет' })).status, 401);
  const e = await call('POST', '/api/admin/announcements', { title: '   ', body: 'текст' }, { cookie: admin.cookie });
  assert.equal(e.status, 400); assert.equal(e.json.error, 'title_required');
  assert.equal((await call('POST', '/api/admin/announcements', { title: 'x'.repeat(201) }, { cookie: admin.cookie })).json.error, 'title_too_long');
  assert.equal((await call('GET', '/api/announcements')).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM announcements').get().n, 0);
});

let shortId; let longId;
test('короткое (только заголовок) и длинное; повтор с тем же ключом — одна запись и одно уведомление', async () => {
  const r1 = await call('POST', '/api/admin/announcements', { title: 'Встреча в субботу', key: 'k-short-000001' }, { cookie: admin.cookie });
  assert.equal(r1.status, 201); shortId = r1.json.announcement.id;
  const again = await call('POST', '/api/admin/announcements', { title: 'Встреча в субботу', key: 'k-short-000001' }, { cookie: admin.cookie });
  assert.equal(again.json.announcement.id, shortId); assert.equal(again.json.repeated, true);
  // одновременные повторы — тоже одна запись
  await Promise.all([1, 2, 3].map(() => call('POST', '/api/admin/announcements', { title: 'Встреча в субботу', key: 'k-short-000001' }, { cookie: admin.cookie })));
  const body = 'Первый абзац.\nВторая строка.\n\nВторой абзац <b>не разметка</b> & <script>x</script>';
  const r2 = await call('POST', '/api/admin/announcements', { title: 'Новая колода', body, key: 'k-long-0000001' }, { cookie: admin.cookie });
  longId = r2.json.announcement.id;
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM announcements').get().n, 2);
  // текст хранится как есть (вывод экранирует клиент)
  assert.equal((await call('GET', `/api/announcements/${longId}`, null, { cookie: alice.cookie })).json.announcement.body, body);
  for (const u of [alice, bob]) {
    const b = await annBell(u);
    assert.equal(b.length, 2, 'по одному уведомлению на объявление');
    assert.deepEqual(b.map((n) => n.url).sort(), [`/team/general/announcements/${longId}`, `/team/general/announcements/${shortId}`].sort());
    assert.ok(b.every((n) => !n.read));
  }
  assert.equal(r1.json.announcement.recipients, db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_demo = 0').get().n - 0);
});

test('пользователь, зарегистрированный после публикации, уведомления не получает, но запись видит', async () => {
  const carl = await login('ann-carl@example.org', 'Карл');
  assert.equal((await annBell(carl)).length, 0);
  const l = (await call('GET', '/api/announcements', null, { cookie: carl.cookie })).json;
  assert.equal(l.items.length, 2); assert.equal(l.unread, 0);
});

test('лента: от новых к старым и ничего не отмечает; открытие записи отмечает и запись, и колокольчик', async () => {
  const l1 = (await call('GET', '/api/announcements', null, { cookie: alice.cookie })).json;
  assert.deepEqual(l1.items.map((a) => a.id), [longId, shortId]);
  assert.equal(l1.unread, 2);
  const l2 = (await call('GET', '/api/announcements', null, { cookie: alice.cookie })).json;
  assert.equal(l2.unread, 2, 'открытие ленты ничего не отметило');
  assert.equal((await bellOf(alice)).unread >= 2, true);
  // открыть более раннюю запись — отмечается только она
  assert.equal((await call('POST', `/api/announcements/${shortId}/read`, {}, { cookie: alice.cookie })).status, 200);
  const l3 = (await call('GET', '/api/announcements', null, { cookie: alice.cookie })).json;
  assert.equal(l3.unread, 1); assert.equal(l3.items.find((a) => a.id === shortId).read, true);
  const b = await annBell(alice);
  assert.equal(b.find((n) => n.url.endsWith('/' + shortId)).read, true);
  assert.equal(b.find((n) => n.url.endsWith('/' + longId)).read, false);
  // чтение из колокольчика (как кнопка колокольчика) — запись в ленте тоже прочитана
  const nl = b.find((n) => n.url.endsWith('/' + longId));
  await call('POST', '/api/bell/read', { ids: [nl.id] }, { cookie: alice.cookie });
  assert.equal((await call('GET', '/api/announcements', null, { cookie: alice.cookie })).json.unread, 0);
  // у Бориса всё по-прежнему не прочитано
  assert.equal((await call('GET', '/api/announcements', null, { cookie: bob.cookie })).json.unread, 2);
});

test('несуществующий или неверный id — not_found', async () => {
  for (const id of ['999999', '12abc', '0x10', '0']) {
    const r = await call('GET', `/api/announcements/${id}`, null, { cookie: bob.cookie });
    assert.equal(r.status, 404, id); assert.equal(r.json.error, 'not_found');
    assert.equal((await call('POST', `/api/announcements/${id}/read`, {}, { cookie: bob.cookie })).status, 404, id);
  }
});

test('список администратора — те же записи с числом получателей', async () => {
  const a = (await call('GET', '/api/admin/announcements', null, { cookie: admin.cookie })).json.items;
  assert.deepEqual(a.map((x) => x.id), [longId, shortId]);
  assert.ok(a.every((x) => x.recipients >= 2));
  assert.equal((await call('GET', '/api/admin/announcements', null, { cookie: alice.cookie })).status, 403);
});
