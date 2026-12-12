// «Начать встречу» (12.12.2026): из своей опубликованной встречи (живой или онлайн) и из подборки. Чужая встреча или подборка —
// not_found; запуск из подборки не создаёт публичную встречу; запись запуска (способ, встреча, формат) — в live_sessions.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-launch-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
const app = require('../server/index.js');
const db = require('../server/db');

let server; let base;
async function call(method, url, body, { cookie } = {}) {
  const headers = {};
  if (method !== 'GET') headers.Origin = base;
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function emailLogin(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user };
}
let owner; let fac; let fac2;
const day = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
const meetingBody = (extra) => ({ title: 'Встреча', country: 'Россия', city: 'Казань', venue: 'Кафе', language: 'ru', timezone: 'Europe/Moscow', capacity: 5, firstDate: `${day}T19:00`, ...extra });
async function collection(u, title) {
  const id = (await call('POST', '/api/collections', { title }, { cookie: u.cookie })).json.id;
  await call('PUT', `/api/collections/${id}/cards`, { codes: ['DC-0010', 'DC-0011'] }, { cookie: u.cookie });
  return id;
}
async function meetingDate(u, extra) {
  const r = await call('POST', '/api/fac/meetings', meetingBody(extra), { cookie: u.cookie });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { meetingId: r.json.id, dateId: db.prepare('SELECT id FROM meeting_dates WHERE meeting_id = ? ORDER BY starts_at LIMIT 1').get(r.json.id).id };
}
const row = (id) => db.prepare('SELECT launch_via, meeting_id, meeting_date_id, format, collection_id, created_at FROM live_sessions WHERE id = ?').get(id);
const end = (u, id) => call('POST', `/api/fac/live/${id}/end`, {}, { cookie: u.cookie });

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const o = await call('POST', '/api/auth/owner', { password: 'test-password' }); owner = { cookie: o.cookie };
  fac = await emailLogin('launch-f1@example.org', 'Фасилитатор'); fac2 = await emailLogin('launch-f2@example.org', 'Другой');
  for (const u of [fac, fac2]) await call('POST', `/api/admin/users/${u.user.id}/roles`, { role: 'facilitator', grant: true }, { cookie: owner.cookie });
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('из подборки: публичная встреча не создаётся, формат неизвестен (NULL)', async () => {
  const cid = await collection(fac, 'Своя');
  const before = db.prepare('SELECT COUNT(*) AS n FROM meetings').get().n;
  const r = await call('POST', '/api/fac/live', { collectionId: cid }, { cookie: fac.cookie });
  assert.equal(r.status, 201);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM meetings').get().n, before, 'встреч в разделе «Встречи» не прибавилось');
  const x = row(r.json.id);
  assert.equal(x.launch_via, 'from_collection'); assert.equal(x.meeting_id, null); assert.equal(x.format, null); assert.equal(x.collection_id, cid); assert.ok(x.created_at);
  const p = (await call('GET', `/api/fac/live/${r.json.id}`, null, { cookie: fac.cookie })).json;
  assert.equal(p.status, 'lobby', 'первый экран — «Сбор группы»'); assert.equal(p.meeting, null);
  await end(fac, r.json.id);
});

test('из своей встречи: живая и онлайн — способ, встреча, дата и формат записаны', async () => {
  const cid = await collection(fac, 'Для встречи');
  const liveM = await meetingDate(fac);
  const r1 = await call('POST', '/api/fac/live', { collectionId: cid, meetingDateId: liveM.dateId }, { cookie: fac.cookie });
  assert.equal(r1.status, 201, JSON.stringify(r1.json));
  assert.deepEqual({ ...row(r1.json.id), created_at: 0 }, { launch_via: 'from_meeting', meeting_id: liveM.meetingId, meeting_date_id: liveM.dateId, format: 'live', collection_id: cid, created_at: 0 });
  const p = (await call('GET', `/api/fac/live/${r1.json.id}`, null, { cookie: fac.cookie })).json;
  assert.equal(p.meeting.title, 'Встреча'); assert.equal(p.meeting.format, 'live');
  await end(fac, r1.json.id);
  const onM = await meetingDate(fac, { mode: 'online', platform: 'Zoom', joinInfo: 'https://zoom.example.org/j/1', title: 'Онлайн' });
  const r2 = await call('POST', '/api/fac/live', { collectionId: cid, meetingDateId: String(onM.dateId) }, { cookie: fac.cookie });
  assert.equal(r2.status, 201);
  assert.equal(row(r2.json.id).format, 'online'); assert.equal(row(r2.json.id).meeting_id, onM.meetingId);
  await end(fac, r2.json.id);
});

test('права: чужая встреча, чужая подборка, скрытая встреча, неверный id — not_found', async () => {
  const mine = await collection(fac, 'Моя');
  const theirs = await collection(fac2, 'Чужая');
  const myM = await meetingDate(fac);
  const theirM = await meetingDate(fac2);
  const n0 = db.prepare('SELECT COUNT(*) AS n FROM live_sessions').get().n;
  for (const [body, why] of [
    [{ collectionId: theirs }, 'чужая подборка'],
    [{ collectionId: theirs, meetingDateId: myM.dateId }, 'своя встреча, чужая подборка'],
    [{ collectionId: mine, meetingDateId: theirM.dateId }, 'чужая встреча'],
    [{ collectionId: mine, meetingDateId: 999999 }, 'нет такой встречи'],
    [{ collectionId: mine, meetingDateId: '12abc' }, 'id не по формату'],
    [{ collectionId: '0x10' }, 'id подборки не по формату'],
  ]) {
    const r = await call('POST', '/api/fac/live', body, { cookie: fac.cookie });
    assert.equal(r.status, 404, why); assert.equal(r.json.error, 'not_found', why);
  }
  // скрытая (снятая с публикации) встреча — тоже нет
  db.prepare("UPDATE meetings SET status = 'unpublished' WHERE id = ?").run(myM.meetingId);
  assert.equal((await call('POST', '/api/fac/live', { collectionId: mine, meetingDateId: myM.dateId }, { cookie: fac.cookie })).status, 404, 'скрытая встреча');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM live_sessions').get().n, n0, 'ни одна запись запуска не создана');
  // участник без роли фасилитатора — не начинает
  const guest = await emailLogin('launch-g@example.org', 'Гость');
  assert.equal((await call('POST', '/api/fac/live', { collectionId: mine }, { cookie: guest.cookie })).status, 403);
});

test('статистика администратора: запуски по способу и формату — из тех же записей (launch_via, format)', async () => {
  const today = new Date().toISOString().slice(0, 10);
  const all = db.prepare("SELECT launch_via, format FROM live_sessions WHERE date(created_at) = ?").all(today);
  const r = await call('GET', `/api/admin/stats?from=${today}&to=${today}&tz=UTC`, null, { cookie: owner.cookie });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const m = r.json.sections.meetings;
  const n = (f) => all.filter(f).length;
  assert.ok(all.length >= 3, 'в этом файле уже были запуски обоими способами');
  assert.equal(m.launches, all.length);
  assert.deepEqual(m.launchMethod.byKind, { from_meeting: n((x) => x.launch_via === 'from_meeting'), from_collection: n((x) => x.launch_via === 'from_collection'), unknown: 0 });
  assert.ok(m.launchMethod.byKind.from_meeting > 0 && m.launchMethod.byKind.from_collection > 0, 'есть оба способа');
  assert.equal(m.launchFormat.byKind.unknown, n((x) => x.format == null), 'из подборки формат неизвестен');
});
