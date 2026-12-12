// Отзывы о проекте и о прошедших встречах (12.12.2026): гость оставляет оба вида; отзыв о встрече видят её фасилитатор
// и администратор, другой фасилитатор — нет; будущая, чужая по формату или несуществующая дата — not_found; лимиты.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-sfb-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');
const limits = require('../server/limits');

let server; let base; let admin; let fac1; let fac2; let pastDate; let futureDate;
async function call(method, url, body, { cookie, visitor, origin } = {}) {
  const headers = {}; if (body) headers['Content-Type'] = 'application/json'; if (cookie) headers.Cookie = cookie; if (visitor) headers['X-DC-Visitor'] = visitor;
  if (method !== 'GET') headers.Origin = origin || base;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, text, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const a = await call('POST', '/api/auth/request', { email });
  const v = await call('POST', '/api/auth/verify', { email, code: a.json.demoCode, name });
  return { cookie: v.cookie, user: v.json.user };
}
const day = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie;
  fac1 = await login('fac1@example.org', 'Фасилитатор один');
  fac2 = await login('fac2@example.org', 'Фасилитатор два');
  for (const f of [fac1, fac2]) await call('POST', `/api/admin/users/${f.user.id}/roles`, { role: 'facilitator', grant: true }, { cookie: admin });
  const mk = async (title) => {
    const r = await call('POST', '/api/fac/meetings', { mode: 'online', title, platform: 'Zoom', joinInfo: 'https://zoom.example/j/1', language: 'ru', timezone: 'Europe/Moscow', capacity: 5, firstDate: `${day}T19:00` }, { cookie: fac1.cookie });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return db.prepare('SELECT d.id FROM meeting_dates d JOIN meetings m ON m.id = d.meeting_id WHERE m.title = ?').get(title).id;
  };
  pastDate = await mk('Прошедшая встреча');
  futureDate = await mk('Будущая встреча');
  db.prepare('UPDATE meeting_dates SET starts_at = ? WHERE id = ?').run(new Date(Date.now() - 2 * 3600e3).toISOString(), pastDate);
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('гость оставляет отзыв о проекте и о прошедшей встрече', async () => {
  limits.reset();
  const info = await call('GET', `/api/site-feedback/meeting/${pastDate}`);
  assert.equal(info.status, 200); assert.equal(info.json.title, 'Прошедшая встреча');
  const p = await call('POST', '/api/site-feedback', { text: 'Хороший проект', name: 'Аня' }, { visitor: 'v'.repeat(20) });
  assert.equal(p.status, 201, JSON.stringify(p.json));
  const m = await call('POST', '/api/site-feedback', { dateId: pastDate, text: 'Было тепло', name: '' }, { visitor: 'v'.repeat(20) });
  assert.equal(m.status, 201, JSON.stringify(m.json));
  const qr = await call('GET', `/api/site-feedback/meeting/${pastDate}/qr.svg`);
  assert.equal(qr.status, 200); assert.match(qr.text, /<svg/);
  // пустой текст и слишком длинный
  assert.equal((await call('POST', '/api/site-feedback', { text: '   ' })).json.error, 'site_feedback_empty');
  assert.equal((await call('POST', '/api/site-feedback', { text: 'x'.repeat(4001) })).json.error, 'site_feedback_long');
  // чужой Origin — отказ
  assert.ok((await call('POST', '/api/site-feedback', { text: 'с чужого сайта' }, { origin: 'https://evil.example.org' })).status >= 400);
});

test('видят фасилитатор встречи и администратор; другой фасилитатор и гость — нет', async () => {
  const own = await call('GET', `/api/fac/dates/${pastDate}/feedback`, null, { cookie: fac1.cookie });
  assert.equal(own.status, 200); assert.equal(own.json.items.length, 1); assert.equal(own.json.items[0].text, 'Было тепло');
  const other = await call('GET', `/api/fac/dates/${pastDate}/feedback`, null, { cookie: fac2.cookie });
  assert.equal(other.status, 404); assert.equal(other.json.error, 'not_found');
  assert.ok((await call('GET', `/api/fac/dates/${pastDate}/feedback`)).status >= 401, 'гостю — нет');
  assert.ok((await call('GET', '/api/admin/site-feedback?kind=project', null, { cookie: fac1.cookie })).status >= 401, 'фасилитатору раздел администратора закрыт');
  const ap = await call('GET', '/api/admin/site-feedback?kind=project', null, { cookie: admin });
  assert.equal(ap.status, 200); assert.equal(ap.json.items.length, 1); assert.equal(ap.json.items[0].name, 'Аня');
  const am = await call('GET', '/api/admin/site-feedback?kind=meeting', null, { cookie: admin });
  assert.equal(am.json.items.length, 1); assert.equal(am.json.items[0].meetingTitle, 'Прошедшая встреча');
  assert.deepEqual(am.json.counts, { project: 1, meeting: 1 });
  const adm = await call('GET', `/api/fac/dates/${pastDate}/feedback`, null, { cookie: admin });
  assert.equal(adm.status, 200);
  // колокольчик фасилитатора
  const bell = (await call('GET', '/api/bell', null, { cookie: fac1.cookie })).json.items;
  assert.ok(bell.some((n) => n.kind === 'meeting_feedback' && n.url === `/m/${pastDate}`));
});

test('будущая, несуществующая и неверная по формату дата — not_found', async () => {
  limits.reset();
  for (const id of [futureDate, 999999, '12abc', '0x10', -3, 1.5, 0]) {
    const r = await call('POST', '/api/site-feedback', { dateId: id, text: 'текст' });
    assert.equal(r.status, 404, `dateId ${id}: ${r.status}`); assert.equal(r.json.error, 'not_found');
  }
  assert.equal((await call('GET', `/api/site-feedback/meeting/${futureDate}`)).status, 404);
  assert.equal((await call('GET', '/api/site-feedback/meeting/12abc')).status, 404);
  assert.equal((await call('GET', `/api/site-feedback/meeting/${futureDate}/qr.svg`)).status, 404);
  assert.equal((await call('GET', `/api/fac/dates/${futureDate}/feedback`, null, { cookie: fac2.cookie })).status, 404);
  // в базе ничего лишнего
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM site_feedback').get().n, 2);
});

test('лимиты: с одного адреса не больше 5 отзывов об одной дате в сутки и 10 в час', async () => {
  limits.reset();
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await call('POST', '/api/site-feedback', { dateId: pastDate, text: 'ещё ' + i })).status);
  assert.deepEqual(codes, [201, 201, 201, 201, 201, 429, 429]);
  const more = [];
  for (let i = 0; i < 7; i++) more.push((await call('POST', '/api/site-feedback', { text: 'о проекте ' + i })).status);
  assert.deepEqual(more, [201, 201, 201, 201, 201, 429, 429]); // 5 об одной дате + 5 о проекте = 10 в час
  limits.reset();
});

test('«Отзывы»: публичны только отзывы с разрешением участника и после публикации администратором', async () => {
  limits.reset();
  const priv = await call('POST', '/api/site-feedback', { text: 'Только для администратора', name: 'Тайный' }, { visitor: 'p'.repeat(20) });
  const pub = await call('POST', '/api/site-feedback', { text: 'Можно показать всем', name: 'Открытая', publicOk: true }, { visitor: 'p'.repeat(20) });
  const noName = await call('POST', '/api/site-feedback', { text: 'Без имени, но можно', publicOk: true }, { visitor: 'p'.repeat(20) });
  const strOk = await call('POST', '/api/site-feedback', { text: 'publicOk строкой', publicOk: 'true' }, { visitor: 'p'.repeat(20) });
  // отзыв о встрече разрешения не получает (публичный раздел — о проекте)
  const meet = await call('POST', '/api/site-feedback', { dateId: pastDate, text: 'О встрече', publicOk: true }, { visitor: 'p'.repeat(20) });
  for (const r of [priv, pub, noName, strOk, meet]) assert.equal(r.status, 201, JSON.stringify(r.json));
  // до публикации публичный список пуст, администратор видит все и признак разрешения
  assert.deepEqual((await call('GET', '/api/site-feedback/public')).json.items, []);
  const ap = (await call('GET', '/api/admin/site-feedback?kind=project', null, { cookie: admin })).json.items;
  const by = (id) => ap.find((x) => x.id === id);
  assert.equal(by(priv.json.id).publicOk, false); assert.equal(by(pub.json.id).publicOk, true); assert.equal(by(strOk.json.id).publicOk, false);
  assert.equal(by(pub.json.id).publishedAt, null);
  const am = (await call('GET', '/api/admin/site-feedback?kind=meeting', null, { cookie: admin })).json.items;
  assert.equal(am.find((x) => x.id === meet.json.id).publicOk, false);
  // публикация: без разрешения — нельзя; не администратору — нельзя; о встрече — not_found; формат id — строго
  assert.equal((await call('POST', `/api/admin/site-feedback/${priv.json.id}/publish`, { on: true }, { cookie: admin })).json.error, 'site_feedback_private');
  assert.ok((await call('POST', `/api/admin/site-feedback/${pub.json.id}/publish`, { on: true }, { cookie: fac1.cookie })).status >= 401);
  assert.ok((await call('POST', `/api/admin/site-feedback/${pub.json.id}/publish`, { on: true })).status >= 401);
  assert.equal((await call('POST', `/api/admin/site-feedback/${meet.json.id}/publish`, { on: true }, { cookie: admin })).status, 404);
  assert.equal((await call('POST', '/api/admin/site-feedback/12abc/publish', { on: true }, { cookie: admin })).status, 404);
  // старый отзыв (до разрешения) — публикация недоступна
  const old = db.prepare('SELECT id FROM site_feedback WHERE kind = ? AND text = ?').get('project', 'Хороший проект').id;
  assert.equal((await call('POST', `/api/admin/site-feedback/${old}/publish`, { on: true }, { cookie: admin })).json.error, 'site_feedback_private');
  // публикуем два разрешённых
  for (const id of [pub.json.id, noName.json.id]) {
    const r = await call('POST', `/api/admin/site-feedback/${id}/publish`, { on: true }, { cookie: admin });
    assert.equal(r.status, 200, JSON.stringify(r.json)); assert.ok(r.json.publishedAt);
  }
  const list = (await call('GET', '/api/site-feedback/public')).json.items;
  assert.deepEqual(list.map((x) => x.text).sort(), ['Без имени, но можно', 'Можно показать всем']);
  assert.equal(list.find((x) => x.text === 'Можно показать всем').name, 'Открытая');
  assert.equal(list.find((x) => x.text === 'Без имени, но можно').name, '');
  assert.deepEqual(Object.keys(list[0]).sort(), ['id', 'name', 'publishedAt', 'text'], 'наружу — только нужные поля');
  assert.ok(by(pub.json.id) && (await call('GET', '/api/admin/site-feedback?kind=project', null, { cookie: admin })).json.items.find((x) => x.id === pub.json.id).publishedAt);
  // снять с публикации
  await call('POST', `/api/admin/site-feedback/${noName.json.id}/publish`, { on: false }, { cookie: admin });
  assert.deepEqual((await call('GET', '/api/site-feedback/public')).json.items.map((x) => x.text), ['Можно показать всем']);
  limits.reset();
});
