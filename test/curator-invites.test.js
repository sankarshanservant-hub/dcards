// Приглашение кураторов по email (11.12.2026): принять можно только аккаунтом с этим адресом, роль добавляется к имеющимся,
// повторная отправка заменяет ссылку, отмена и срок делают её недействительной, снятие роли закрывает доступ.
// Чаты кураторов и фасилитаторов — без списка людей с доступом и без демо-аккаунтов в упоминаниях.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-cinv-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');
const limits = require('../server/limits');

let server; let base; let admin;
async function call(method, url, body, { cookie } = {}) {
  const headers = {};
  if (method !== 'GET') headers.Origin = base;
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const a = await call('POST', '/api/auth/request', { email });
  const v = await call('POST', '/api/auth/verify', { email, code: a.json.demoCode, name });
  return { cookie: v.cookie, user: v.json.user };
}
const tokenOf = (r) => { assert.ok(r.json.demoLink, JSON.stringify(r.json)); const m = /\/invite\/curator#t=([A-Za-z0-9_-]+)$/.exec(r.json.demoLink); assert.ok(m, r.json.demoLink); return m[1]; };
const invite = async (email) => { limits.reset(); const r = await call('POST', '/api/admin/curator-invites', { email }, { cookie: admin }); assert.equal(r.status, 201, JSON.stringify(r.json)); return r; };
const accept = (token, who) => call('POST', '/api/curator-invite/accept', { token }, { cookie: who.cookie });
const roles = async (who) => (await call('GET', '/api/me', null, { cookie: who.cookie })).json.user.roles;

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie;
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('новый человек: чужой аккаунт не принимает, адресат принимает и становится куратором', async () => {
  const r = await invite('new-curator@example.org');
  const token = tokenOf(r);
  assert.ok(r.json.demoLink.startsWith(base + '/invite/curator#t='));
  // в базе — только хэш
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM curator_invites WHERE token_hash = ?').get(token).n, 0);
  const info = await call('POST', '/api/curator-invite/info', { token });
  assert.equal(info.json.status, 'pending'); assert.ok(!info.json.email.includes('new-curator'));
  const other = await login('someone-else@example.org', 'Другой');
  const w = await accept(token, other);
  assert.equal(w.json.error, 'invite_wrong_account');
  assert.ok(!(await roles(other)).includes('curator'));
  const me = await login('new-curator@example.org', 'Новый куратор');
  const ok = await accept(token, me);
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.ok((await roles(me)).includes('curator'));
  assert.equal((await call('GET', '/api/curation/queue', null, { cookie: me.cookie })).status, 200);
  // принятое приглашение одноразовое: другим аккаунтом — недействительно
  assert.equal((await accept(token, other)).json.error, 'invite_invalid');
  const list = (await call('GET', '/api/admin/curator-invites', null, { cookie: admin })).json;
  assert.equal(list.invites.find((x) => x.email === 'new-curator@example.org').status, 'accepted');
  assert.ok(list.curators.some((c) => c.email === 'new-curator@example.org'));
  // снятие роли закрывает доступ сразу
  const rv = await call('POST', `/api/admin/users/${me.user.id}/roles`, { role: 'curator', grant: false }, { cookie: admin });
  assert.equal(rv.status, 200);
  assert.equal((await call('GET', '/api/curation/queue', null, { cookie: me.cookie })).status, 403);
});

test('существующий фасилитатор: кураторство добавляется к ролям', async () => {
  const fac = await login('fac-and-cur@example.org', 'Фасилитатор');
  await call('POST', `/api/admin/users/${fac.user.id}/roles`, { role: 'facilitator', grant: true }, { cookie: admin });
  const token = tokenOf(await invite('fac-and-cur@example.org'));
  assert.equal((await accept(token, fac)).status, 200);
  const rs = await roles(fac);
  assert.ok(rs.includes('curator') && rs.includes('facilitator'));
  // уже куратор — повторно пригласить нельзя
  limits.reset();
  assert.equal((await call('POST', '/api/admin/curator-invites', { email: 'fac-and-cur@example.org' }, { cookie: admin })).json.error, 'already_curator');
});

test('повторная отправка заменяет ссылку; отмена и срок — недействительно', async () => {
  const first = tokenOf(await invite('resend@example.org'));
  const id = (await call('GET', '/api/admin/curator-invites', null, { cookie: admin })).json.invites.find((x) => x.email === 'resend@example.org').id;
  limits.reset();
  const again = await call('POST', `/api/admin/curator-invites/${id}/resend`, null, { cookie: admin });
  const second = tokenOf(again);
  assert.notEqual(first, second);
  const who = await login('resend@example.org', 'Повтор');
  assert.equal((await accept(first, who)).json.error, 'invite_invalid');
  // срок истёк
  db.prepare('UPDATE curator_invites SET expires_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', id);
  assert.equal((await accept(second, who)).json.error, 'invite_expired');
  assert.equal((await call('POST', '/api/curator-invite/info', { token: second })).json.status, 'expired');
  // отмена
  limits.reset();
  const third = tokenOf(await call('POST', `/api/admin/curator-invites/${id}/resend`, null, { cookie: admin }));
  assert.equal((await call('POST', `/api/admin/curator-invites/${id}/cancel`, null, { cookie: admin })).status, 200);
  assert.equal((await accept(third, who)).json.error, 'invite_invalid');
  assert.ok(!(await roles(who)).includes('curator'));
  const st = (await call('GET', '/api/admin/curator-invites', null, { cookie: admin })).json.invites.find((x) => x.id === id).status;
  assert.equal(st, 'cancelled');
});

test('ограничения: частота отправки, неверный email, мусорный токен, без входа', async () => {
  limits.reset();
  assert.equal((await call('POST', '/api/admin/curator-invites', { email: 'rate@example.org' }, { cookie: admin })).status, 201);
  assert.equal((await call('POST', '/api/admin/curator-invites', { email: 'rate@example.org' }, { cookie: admin })).status, 429);
  limits.reset();
  assert.equal((await call('POST', '/api/admin/curator-invites', { email: 'not-an-email' }, { cookie: admin })).json.error, 'bad_email');
  assert.equal((await call('POST', '/api/curator-invite/info', { token: 'x' })).json.error, 'invite_invalid');
  assert.equal((await call('POST', '/api/curator-invite/accept', { token: 'a'.repeat(43) })).status, 401);
  // не администратор — нет доступа
  const p = await login('plain@example.org', 'Участник');
  assert.equal((await call('POST', '/api/admin/curator-invites', { email: 'x@example.org' }, { cookie: p.cookie })).status, 403);
});

test('чат кураторов: без списка людей с доступом, демо-аккаунты не в упоминаниях', async () => {
  // демо-куратор, оставшийся в базе с прежних времён
  await call('POST', '/api/demo/login', { as: 'curator' });
  const cur = await login('chat-cur@example.org', 'Куратор');
  await call('POST', `/api/admin/users/${cur.user.id}/roles`, { role: 'curator', grant: true }, { cookie: admin });
  const r = await call('GET', '/api/chats/curators', null, { cookie: cur.cookie });
  assert.equal(r.status, 200);
  assert.equal(r.json.members, undefined);
  assert.ok(!JSON.stringify(r.json.people).includes('демо'));
});
