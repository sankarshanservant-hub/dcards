// «Удалить тестовый аккаунт» (12.12.2026): только администратор; нельзя себя, последнего администратора, запись пароля
// владельца, автора опубликованной карты; тестовая запись удаляется вместе с неопубликованной работой; чужое не трогается;
// повторное удаление — not_found. Своя папка данных, адреса — только example.org.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-deluser-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password-long-enough';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');
const config = require('../server/config');

let server; let base;
const criteriaRead = new Set();
async function readCriteria(cookie) {
  if (criteriaRead.has(cookie)) return; criteriaRead.add(cookie);
  const { sections } = await (await fetch(base + '/api/author/criteria')).json();
  for (const s of sections) await fetch(base + '/api/author/criteria/' + s.key, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: base }, body: JSON.stringify({ read: true }) });
}
async function call(method, url, body, { cookie, form, origin = base } = {}) {
  if (method === 'POST' && url === '/api/artist/works' && cookie) await readCriteria(cookie);
  const headers = {};
  if (origin) headers.Origin = origin;
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user };
}
const png = (c) => sharp({ create: { width: 1050, height: 1800, channels: 3, background: c } }).png().toBuffer();
async function submit(u, color) {
  const f = new FormData();
  f.append('termsAccepted', 'true'); f.append('termsVersion', config.termsVersion);
  f.append('images', new Blob([await png(color)], { type: 'image/png' }), 'a.png');
  const r = await call('POST', '/api/artist/works', null, { cookie: u.cookie, form: f });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.ids[0];
}
const preview = (who, id) => call('GET', `/api/admin/users/${id}/delete-preview`, null, { cookie: who.cookie });
const del = (who, id, confirmName, opts = {}) => call('POST', `/api/admin/users/${id}/delete`, { confirmName }, { cookie: who.cookie, ...opts });
const codes = (r) => (r.json.blockers || []).map((b) => b.code);

let owner; let curator; let tester; let other;
before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const o = await call('POST', '/api/auth/owner', { password: 'test-password-long-enough' }); owner = { cookie: o.cookie, user: o.json.user };
  curator = await login('curator@example.org', 'Куратор Тест');
  tester = await login('tester@example.org', 'Тестовая Запись');
  other = await login('other@example.org', 'Другой Человек');
  await call('POST', `/api/admin/users/${curator.user.id}/roles`, { role: 'curator', grant: true }, { cookie: owner.cookie });
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('только администратор; изменяющий запрос — со своего Origin; id — строго числом', async () => {
  assert.equal((await preview(other, tester.user.id)).status, 403);
  assert.equal((await del(other, tester.user.id, 'Тестовая Запись')).status, 403);
  assert.equal((await del(owner, tester.user.id, 'Тестовая Запись', { origin: 'https://evil.example.org' })).status, 403);
  assert.equal((await preview(owner, '1e1')).status, 404);
  assert.equal((await preview(owner, '0x2')).status, 404);
  assert.equal((await preview(owner, 999999)).status, 404);
  assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get(tester.user.id), 'запись на месте');
});

test('нельзя удалить себя, запись пароля владельца и последнего администратора', async () => {
  const self = await preview(owner, owner.user.id);
  assert.equal(self.status, 200);
  assert.ok(codes(self).includes('self') && codes(self).includes('owner_account'));
  assert.equal(self.json.facts.isOwner, true);
  assert.equal((await del(owner, owner.user.id, self.json.user.name)).json.error, 'blocked');

  // второй администратор удаляет запись пароля владельца — всё равно нельзя
  const admin2 = await login('admin2@example.org', 'Второй Админ');
  await call('POST', `/api/admin/users/${admin2.user.id}/roles`, { role: 'admin', grant: true }, { cookie: owner.cookie });
  const r = await del(admin2, owner.user.id, self.json.user.name);
  assert.equal(r.status, 400); assert.ok(codes(r).includes('owner_account'));

  // последний администратор: снимаем админа у владельца в базе (владельческий вход вернёт его при следующем входе)
  db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = 'admin'").run(owner.user.id);
  const last = await preview(admin2, admin2.user.id);
  assert.ok(codes(last).includes('last_admin') && codes(last).includes('self'));
  db.prepare("INSERT INTO user_roles (user_id, role) VALUES (?, 'admin')").run(owner.user.id);
  const notLast = await preview(owner, admin2.user.id);
  assert.ok(!codes(notLast).includes('last_admin'));
  assert.equal((await del(owner, admin2.user.id, 'Второй Админ')).json.ok, true);
});

test('нельзя удалить автора опубликованной карты', async () => {
  const author = await login('author@example.org', 'Автор Карт');
  const card = db.prepare("SELECT id FROM cards WHERE status = 'published' ORDER BY id LIMIT 1").get();
  db.prepare('UPDATE cards SET artist_id = ? WHERE id = ?').run(author.user.id, card.id);
  const p = await preview(owner, author.user.id);
  assert.ok(codes(p).includes('published_cards')); assert.equal(p.json.facts.publishedCards, 1);
  const r = await del(owner, author.user.id, 'Автор Карт');
  assert.equal(r.status, 400); assert.equal(r.json.error, 'blocked');
  assert.equal(db.prepare('SELECT artist_id FROM cards WHERE id = ?').get(card.id).artist_id, author.user.id, 'карта на месте');
  db.prepare('UPDATE cards SET artist_id = NULL WHERE id = ?').run(card.id);
});

test('тестовая запись удаляется вместе с неопубликованной работой; чужое остаётся; журнал; повтор — not_found', async () => {
  const workId = await submit(tester, '#a55');
  const otherWork = await submit(other, '#5a5');
  const inQueue = async (id) => (await call('GET', '/api/curation/queue', null, { cookie: curator.cookie })).json.queue.some((w) => w.id === id);
  assert.ok(await inQueue(workId), 'работа в очереди куратора');
  assert.ok((await call('GET', '/api/artist/works', null, { cookie: tester.cookie })).json.works.some((w) => w.id === workId));

  // обмен с другим человеком и сообщения: свои и чужие
  const card = db.prepare("SELECT id FROM cards WHERE status = 'published' ORDER BY id LIMIT 1").get();
  const ex = db.prepare("INSERT INTO exchanges (card_id, a_user_id, a_name, a_text, a_secret, a_door, invite_token, b_user_id, b_name, b_text) VALUES (?, ?, 'Т', 'вопрос', 'sa1', 'da1', 'it1', ?, 'Д', 'ответ другого')")
    .run(card.id, tester.user.id, other.user.id).lastInsertRowid;
  const mine = db.prepare("INSERT INTO chat_messages (room, user_id, text) VALUES ('general', ?, 'тест')").run(tester.user.id).lastInsertRowid;
  const theirs = db.prepare("INSERT INTO chat_messages (room, user_id, text, reply_to) VALUES ('general', ?, 'ответ на тест', ?)").run(other.user.id, mine).lastInsertRowid;

  // предпросмотр: работа, сообщение, обмен — те же цифры потом сверяются с фактическим удалением
  const p = await preview(owner, tester.user.id);
  assert.equal(p.status, 200);
  assert.deepEqual(p.json.blockers, []);
  assert.equal(p.json.facts.works.submitted, 1); assert.equal(p.json.facts.exchanges, 1); assert.equal(p.json.facts.messages, 1);
  assert.equal(p.json.facts.email, true); assert.equal(p.json.facts.portal, false);
  assert.ok(p.json.facts.sessions >= 1);
  assert.ok(db.prepare('SELECT 1 FROM works WHERE id = ?').get(workId), 'предпросмотр ничего не меняет');

  assert.equal((await del(owner, tester.user.id, 'Не то имя')).json.error, 'confirm_name');
  const r = await del(owner, tester.user.id, 'Тестовая Запись');
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.ok, true);
  // последствия из предпросмотра — те же, что фактически сделало удаление
  assert.deepEqual(r.json.removed, p.json.willChange);
  assert.equal(r.json.removed.works, 1); assert.equal(r.json.removed.messages, 1); assert.equal(r.json.removed.exchangesAUnlinked, 1);

  assert.ok(!db.prepare('SELECT 1 FROM users WHERE id = ?').get(tester.user.id));
  assert.ok(!db.prepare('SELECT 1 FROM works WHERE id = ?').get(workId));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM work_versions WHERE work_id = ?').get(workId).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM submissions WHERE artist_id = ?').get(tester.user.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(tester.user.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_roles WHERE user_id = ?').get(tester.user.id).n, 0);
  assert.ok(!(await inQueue(workId)), 'из очереди куратора пропала');
  assert.ok(await inQueue(otherWork), 'чужая работа в очереди');
  assert.equal((await call('GET', '/api/artist/works', null, { cookie: tester.cookie })).status, 401, 'сессия удалённой записи не действует');

  const x = db.prepare('SELECT * FROM exchanges WHERE id = ?').get(ex);
  assert.ok(x, 'обмен остался'); assert.equal(x.a_user_id, null); assert.equal(x.b_user_id, other.user.id); assert.equal(x.b_text, 'ответ другого');
  assert.ok(!db.prepare('SELECT 1 FROM chat_messages WHERE id = ?').get(mine));
  assert.equal(db.prepare('SELECT text FROM chat_messages WHERE id = ?').get(theirs).text, 'ответ на тест');
  assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get(other.user.id));

  const log = (await call('GET', '/api/admin/user-deletions', null, { cookie: owner.cookie })).json.deletions;
  assert.equal(log[0].userId, tester.user.id); assert.equal(log[0].name, 'Тестовая Запись'); assert.equal(log[0].hadEmail, true);
  assert.ok(!JSON.stringify(log).includes('tester@example.org'), 'адрес в журнал не пишется');

  const again = await del(owner, tester.user.id, 'Тестовая Запись');
  assert.equal(again.status, 404); assert.equal(again.json.error, 'not_found');
  assert.equal((await preview(owner, tester.user.id)).status, 404);
});

test('опубликованная работа и решения по чужим работам блокируют удаление', async () => {
  const cur2 = await login('curator2@example.org', 'Куратор Два');
  const author = await login('author2@example.org', 'Автор Два');
  const w = await submit(author, '#55a');
  db.prepare("INSERT INTO decisions (work_id, version_n, actor_id, action) VALUES (?, 1, ?, 'discuss')").run(w, cur2.user.id);
  const p = await preview(owner, cur2.user.id);
  assert.ok(codes(p).includes('refs'), JSON.stringify(p.json.blockers));
  assert.equal((await del(owner, cur2.user.id, 'Куратор Два')).json.error, 'blocked');
  db.prepare("UPDATE works SET status = 'published' WHERE id = ?").run(w);
  assert.ok(codes(await preview(owner, author.user.id)).includes('published_works'));
  assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get(cur2.user.id));
});

test('запись без email, не служебная, удаляется, если ничего не мешает; служебная — нет', async () => {
  const id = Number(db.prepare("INSERT INTO users (name) VALUES ('Без Почты')").run().lastInsertRowid);
  const list = (await call('GET', '/api/admin/users', null, { cookie: owner.cookie })).json.users;
  const row = list.find((x) => x.id === id); assert.ok(row); assert.equal(row.email || null, null); assert.equal(row.isOwner, false);
  assert.equal(list.find((x) => x.id === owner.user.id).isOwner, true, 'служебная запись помечена');
  const p = await preview(owner, id);
  assert.deepEqual(p.json.blockers, []); assert.equal(p.json.facts.email, false); assert.equal(p.json.facts.isOwner, false);
  const r = await del(owner, id, 'Без Почты');
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.ok(!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id));
  const log = (await call('GET', '/api/admin/user-deletions', null, { cookie: owner.cookie })).json.deletions;
  assert.equal(log[0].userId, id); assert.equal(log[0].hadEmail, false);

  // служебная запись владельца: сервер отказывает и предпросмотру-удалению, и прямому запросу
  const own = await del(owner, owner.user.id, (await preview(owner, owner.user.id)).json.user.name);
  assert.equal(own.status, 400); assert.ok(codes(own).includes('owner_account'));
  assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get(owner.user.id));
});

test('без роли администратора — отказ и в списке, и в удалении', async () => {
  const plain = await login('plain@example.org', 'Обычный Участник');
  const victim = Number(db.prepare("INSERT INTO users (name) VALUES ('Цель')").run().lastInsertRowid);
  assert.equal((await call('GET', '/api/admin/users', null, { cookie: plain.cookie })).status, 403);
  assert.equal((await del(plain, victim, 'Цель')).status, 403);
  assert.equal((await del(curator, victim, 'Цель')).status, 403, 'куратор — не администратор');
  assert.ok(db.prepare('SELECT 1 FROM users WHERE id = ?').get(victim));
});
