// «История рассмотрения» кабинета куратора (15.12.2026): опубликованные, возвращённые, отклонённые и снятые автором работы
// за 30 дней; у снятой — фактическая дата снятия; снятие автором — не решение куратора и в статистику решений не входит.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-rh-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');

let server; let base; let admin; let artist; let cur;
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
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString();
const day = (d) => d.slice(0, 10);
function work(status, events) {
  const sub = db.prepare("INSERT INTO submissions (artist_id, terms_version, terms_accepted_at) VALUES (?, '1', ?)").run(artist.user.id, iso(20)).lastInsertRowid;
  const id = db.prepare('INSERT INTO works (submission_id, artist_id, status, updated_at) VALUES (?, ?, ?, ?)').run(sub, artist.user.id, status, events[events.length - 1][2]).lastInsertRowid;
  db.prepare("INSERT INTO work_versions (work_id, n, image_full, image_thumb, width, height, created_at) VALUES (?, 1, 'x', 'x', 7, 12, ?)").run(id, iso(20));
  const dec = db.prepare('INSERT INTO decisions (work_id, version_n, actor_id, action, created_at) VALUES (?, 1, ?, ?, ?)');
  for (const [actor, action, at] of events) dec.run(id, actor.user.id, action, at);
  return id;
}
const recent = async () => (await call('GET', '/api/curation/queue', null, { cookie: cur.cookie })).json.recent;
const stats = async () => {
  const today = new Date().toISOString().slice(0, 10); const from = day(iso(29));
  return (await call('GET', `/api/admin/stats?${new URLSearchParams({ from, to: today, tz: 'UTC' })}`, null, { cookie: admin })).json;
};
const decisionsCount = (s) => s.sections.works.returned + s.sections.works.rejected;

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie;
  artist = await login('rh-artist@example.org', 'Автор Пример');
  cur = await login('rh-cur@example.org', 'Куратор Пример');
  await call('POST', `/api/admin/users/${cur.user.id}/roles`, { role: 'curator', grant: true }, { cookie: admin });
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

let w1; let w2;
test('две снятые работы и ноль решений: в истории обе, дата — фактическая дата снятия, решений в статистике 0', async () => {
  const before0 = decisionsCount(await stats());
  w1 = work('withdrawn', [[artist, 'submitted', iso(10)], [artist, 'withdraw', iso(4)]]);
  w2 = work('withdrawn', [[artist, 'submitted', iso(9)], [artist, 'withdraw', iso(2)]]);
  // updated_at отличается от даты снятия (например, правка записи позже) — история берёт дату снятия
  db.prepare('UPDATE works SET updated_at = ? WHERE id = ?').run(iso(1), w1);
  const r = await recent();
  const a = r.find((x) => x.id === w1); const b = r.find((x) => x.id === w2);
  assert.ok(a && b, 'обе снятые работы — в истории рассмотрения');
  assert.equal(a.status, 'withdrawn'); assert.equal(day(a.withdrawnAt), day(iso(4)), 'дата снятия — из записи автора, не updated_at');
  assert.equal(day(b.withdrawnAt), day(iso(2)));
  assert.equal(r.length, 2, 'счётчик вкладки = показанная история');
  assert.equal(decisionsCount(await stats()), before0, 'снятие автором не добавляет решений');
  assert.equal(decisionsCount(await stats()), 0);
});

test('смешанный список: опубликована, возвращена, отклонена, снята — все в истории; в статистике решений — только решения кураторов', async () => {
  work('published', [[artist, 'submitted', iso(8)], [cur, 'approve', iso(7)]]);
  work('needs_changes', [[artist, 'submitted', iso(8)], [cur, 'return', iso(6)]]);
  work('rejected', [[artist, 'submitted', iso(8)], [cur, 'reject', iso(5)]]);
  work('withdrawn', [[artist, 'submitted', iso(40)], [artist, 'withdraw', iso(35)]]); // вне 30 дней — не показывается
  const r = await recent();
  const st = r.map((x) => x.status).sort();
  assert.deepEqual(st, ['needs_changes', 'published', 'rejected', 'withdrawn', 'withdrawn'], `исходы: ${st}`);
  for (const x of r) if (x.status !== 'withdrawn') assert.equal(x.withdrawnAt, undefined, 'у решения нет даты снятия');
  const s = await stats();
  assert.equal(s.sections.works.returned, 1); assert.equal(s.sections.works.rejected, 1);
  assert.equal(decisionsCount(s), 2, 'два решения кураторов; снятия не считаются');
});

test('история — только кураторам: автор и гость получают отказ', async () => {
  assert.notEqual((await call('GET', '/api/curation/queue', null, { cookie: artist.cookie })).status, 200);
  assert.notEqual((await call('GET', '/api/curation/queue')).status, 200);
});
