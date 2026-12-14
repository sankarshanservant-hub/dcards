// «Статистика» кабинета администратора (12.12.2026): только администратору; итоги периода по известным датам; граница дня —
// по часовому поясу; сумма по дням = итог; публикация — по published_at; повтор не даёт дубля; отменённая отправка не в счёт;
// «Требует внимания» не зависит от периода; «нет данных» ≠ 0.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-stats-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');
const limits = require('../server/limits');

let server; let base; let admin; let member; let fac; let cur;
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
const stats = (q, cookie = admin) => call('GET', `/api/admin/stats?${new URLSearchParams(q)}`, null, { cookie });
const MSK = { from: '2026-03-10', to: '2026-03-12', tz: 'Europe/Moscow' };
const sum = (a) => a.reduce((s, x) => s + x, 0);

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie;
  member = await login('member@example.org', 'Участник');
  fac = await login('fac@example.org', 'Фасилитатор');
  cur = await login('cur@example.org', 'Куратор');
  await call('POST', `/api/admin/users/${fac.user.id}/roles`, { role: 'facilitator', grant: true }, { cookie: admin });
  await call('POST', `/api/admin/users/${cur.user.id}/roles`, { role: 'curator', grant: true }, { cookie: admin });

  // Данные с известными датами (UTC; Москва = UTC+3)
  const u = db.prepare("INSERT INTO users (email, name, created_at) VALUES (?, ?, ?)");
  u.run('d1@example.org', 'Д1', '2026-03-10T20:30:00.000Z'); // 23:30 10 марта по Москве → 10 марта
  u.run('d2@example.org', 'Д2', '2026-03-10T21:30:00.000Z'); // 00:30 11 марта по Москве → 11 марта
  u.run('d3@example.org', 'Д3', '2026-03-12T20:59:00.000Z'); // 23:59 12 марта → входит (последний день целиком)
  u.run('d4@example.org', 'Д4', '2026-03-12T21:00:00.000Z'); // 00:00 13 марта → не входит
  const m = db.prepare('INSERT INTO chat_messages (room, user_id, text, created_at) VALUES (?, ?, ?, ?)');
  m.run('general', member.user.id, 'привет', '2026-03-10T10:00:00.000Z');
  m.run('general', member.user.id, 'ещё', '2026-03-11T10:00:00.000Z');
  m.run(`dm-${member.user.id}`, member.user.id, 'администрации', '2026-03-11T11:00:00.000Z');
  m.run('general', fac.user.id, 'вне периода', '2026-03-20T10:00:00.000Z');
  const card = db.prepare("SELECT id FROM cards WHERE status = 'published' LIMIT 1").get().id;
  db.prepare('INSERT INTO comments (card_id, user_id, text, created_at) VALUES (?, ?, ?, ?)').run(card, fac.user.id, 'обсуждение', '2026-03-12T09:00:00.000Z');
  // работа: подача 10-го, возврат куратором 11-го; карта опубликована 12-го
  const sub = db.prepare("INSERT INTO submissions (artist_id, terms_version, terms_accepted_at) VALUES (?, '1', '2026-03-10T00:00:00Z')").run(member.user.id).lastInsertRowid;
  const work = db.prepare("INSERT INTO works (submission_id, artist_id, status) VALUES (?, ?, 'published')").run(sub, member.user.id).lastInsertRowid;
  const dec = db.prepare('INSERT INTO decisions (work_id, version_n, actor_id, action, created_at) VALUES (?, 1, ?, ?, ?)');
  dec.run(work, member.user.id, 'submitted', '2026-03-10T08:00:00.000Z');
  dec.run(work, cur.user.id, 'return', '2026-03-11T08:00:00.000Z');
  db.prepare("INSERT INTO cards (code, number, image_full, image_thumb, width, height, source, published_at, artist_id) VALUES ('DC-9901', 9901, 'x', 'x', 10, 10, 'work', '2026-03-12T08:00:00.000Z', ?)").run(member.user.id);
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('только администратор: гость, участник, фасилитатор и куратор получают отказ', async () => {
  const g = await stats(MSK, null); assert.notEqual(g.status, 200);
  for (const who of [member, fac, cur]) { const r = await stats(MSK, who.cookie); assert.notEqual(r.status, 200, 'роль без права администратора'); assert.equal(r.json.stats, undefined); }
  assert.equal((await stats(MSK)).status, 200);
});

test('итоги периода, граница дня по поясу, сумма графика = итог', async () => {
  const r = (await stats(MSK)).json;
  assert.deepEqual(r.days, ['2026-03-10', '2026-03-11', '2026-03-12']);
  const nu = r.headline.newUsers;
  assert.equal(nu.total, 3);
  assert.deepEqual(nu.byDay, [1, 1, 1], '23:30 по Москве — свой день, 00:30 — следующий');
  for (const k of ['newUsers', 'messages', 'worksSubmitted', 'cardsPublished', 'launches']) assert.equal(sum(r.headline[k].byDay), r.headline[k].total, k);
  assert.equal(r.headline.messages.total, 4);
  assert.equal(r.sections.talk.chat, 2); assert.equal(r.sections.talk.dm, 1); assert.equal(r.sections.talk.comments, 1); assert.equal(r.sections.talk.senders, 2);
  assert.equal(r.headline.worksSubmitted.total, 1); assert.equal(r.sections.works.returned, 1);
  assert.equal(r.headline.active.total, 2, 'участник и фасилитатор; возврат куратора — не действие участника');
  assert.ok(r.activeIncludes.length >= 5);
  // тот же момент в другом поясе — другой день
  const utc = (await stats({ from: '2026-03-10', to: '2026-03-10', tz: 'UTC' })).json;
  assert.equal(utc.headline.newUsers.total, 2, 'в UTC оба первых — 10 марта');
});

test('публикация — по published_at: одобрение и правка не добавляют', async () => {
  const before0 = (await stats(MSK)).json.headline.cardsPublished;
  assert.equal(before0.total, 1); assert.deepEqual(before0.byDay, [0, 0, 1]);
  const work = db.prepare('SELECT id FROM works LIMIT 1').get().id;
  db.prepare("INSERT INTO decisions (work_id, version_n, actor_id, action, created_at) VALUES (?, 1, ?, 'recommend', '2026-03-12T10:00:00.000Z')").run(work, cur.user.id);
  db.prepare("UPDATE cards SET author = 'Новое имя' WHERE code = 'DC-9901'").run();
  assert.equal((await stats(MSK)).json.headline.cardsPublished.total, 1);
  assert.equal((await stats({ ...MSK, tz: 'Bad/Zone' })).status, 400);
  assert.equal((await stats({ ...MSK, from: '2026-03-13' })).status, 400);
});

test('повтор не даёт дубля; отменённая отправка не увеличивает «отправлено»; «нет данных» ≠ 0', async () => {
  limits.reset();
  const today = new Date().toISOString().slice(0, 10); const T = { from: today, to: today, tz: 'UTC' };
  const V = 'visitor-statsaaaaaaaaaaa';
  const code = (await call('GET', '/api/cards')).json.cards[0].code;
  const x = (await call('POST', '/api/exchanges', { code, text: 'Мой ответ', name: 'Аня', clientKey: 's1' }, { visitor: V })).json;
  // меню «Поделиться» отменено — /sent не вызывается
  assert.equal((await stats(T)).json.sections.games.questionsSent, 0);
  await call('POST', `/api/x/${x.secret}/sent`, { via: 'tg' }, { visitor: V });
  await call('POST', `/api/x/${x.secret}/sent`, { via: 'copy' }, { visitor: V });
  assert.equal((await stats(T)).json.sections.games.questionsSent, 1, 'повторная отправка того же — без дубля');
  // одиночная игра: та же вкладка — один раз
  for (let i = 0; i < 3; i++) assert.equal((await call('POST', '/api/stats/solo', { game: 'eagle', play: 'play-12345678' }, { visitor: V })).status, 200);
  assert.equal((await call('POST', '/api/stats/solo', { game: 'nope', play: 'play-12345678' }, { visitor: V })).status, 400);
  const g = (await stats(T)).json.sections.games;
  assert.equal(g.soloStarted, 1); assert.equal(g.groupStarted, 0, 'учёт идёт — реальный ноль');
  // до начала учёта — «нет данных», а не 0
  const old = (await stats(MSK)).json.sections.games;
  assert.equal(old.soloStarted, null); assert.equal(old.groupStarted, null); assert.ok(old.since);
  // разбивка запусков, если в базе нет нужного столбца, — тоже «нет данных»
  const lf = (await stats(MSK)).json.sections.meetings.launchFormat;
  const cols = db.prepare('PRAGMA table_info(live_sessions)').all().map((c) => c.name);
  if (!cols.includes('format')) assert.equal(lf.total, null); else assert.equal(typeof lf.total, 'number');
});

test('игра компанией: начало и завершение — по одному разу', async () => {
  limits.reset();
  const today = new Date().toISOString().slice(0, 10); const T = { from: today, to: today, tz: 'UTC' };
  const D = 'device-statsaaaaaaaaaaaa';
  const room = (await call('POST', '/api/group', { format: 'one', deviceId: D, name: 'Хозяин' }, { visitor: D })).json;
  assert.ok(room.code, JSON.stringify(room));
  await call('POST', `/api/group/${room.code}/act`, { action: 'start', deviceId: D }, { visitor: D });
  await call('POST', `/api/group/${room.code}/act`, { action: 'next_card', deviceId: D }, { visitor: D });
  await call('POST', `/api/group/${room.code}/act`, { action: 'end', deviceId: D }, { visitor: D });
  const g = (await stats(T)).json.sections.games;
  assert.equal(g.groupStarted, 1); assert.equal(g.groupFinished, 1);
});

test('«Требует внимания» не зависит от периода', async () => {
  db.prepare("INSERT INTO print_requests (user_id, status, created_at) VALUES (?, 'new', '2025-01-01T00:00:00Z')").run(member.user.id);
  const a = (await stats(MSK)).json.attention; const b = (await stats({ from: '2020-01-01', to: '2020-01-01', tz: 'UTC' })).json.attention;
  // заявки на печатные колоды ручной обработки не ждут (16.12.2026): в «Требует внимания» их нет
  assert.deepEqual(a, b); assert.equal(a.print, undefined); assert.equal(a.feedbackUnseen, null);
});
