// После входа (решение владельца 22.12.2026): черновик истории и «Глаз-алмаз», начатые без входа, — в аккаунте и на других
// устройствах; побеждает более поздняя правка черновика; чужого никто не видит.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-after-login-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password-long-enough';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const eagle = require('../server/eagle');
const db = require('../server/db');

let server; let base;
async function call(method, url, body, { cookie, origin } = {}) {
  const headers = { Origin: origin || base };
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name: 'Имя' });
  return { cookie: r2.cookie, id: r2.json.user.id };
}
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('черновик истории: один на человека, побеждает поздняя правка, пустой — отметка «опубликован»', async () => {
  const a = await login('draft-a@example.org'); const b = await login('draft-b@example.org');
  const put = (who, body, o = {}) => call('PUT', '/api/me/story-draft', body, { cookie: who.cookie, ...o });
  const get = async (who) => (await call('GET', '/api/me/story-draft', null, { cookie: who.cookie })).json.draft;
  const t = Date.now() - 60000;
  assert.equal(await get(a), null);
  assert.equal((await put(a, { code: 'DC-0001', text: 'Первая', clientId: 'c1', at: t })).status, 200);
  assert.equal((await put(a, { code: 'DC-0002', text: 'Старая копия', clientId: 'c0', at: t - 5 })).json.draft.text, 'Первая', 'в ответ — более свежий');
  assert.deepEqual(await get(a), { code: 'DC-0001', text: 'Первая', clientId: 'c1', creation: false, at: t });
  assert.equal(await get(b), null, 'чужой черновик не виден');
  await put(a, { at: t + 10 });
  assert.equal((await put(a, { text: 'Первая', at: t })).json.draft.text, '', 'опубликованный не возвращается со второго устройства');
  // время из будущего не запирает черновик, длина и поля — в пределах
  const r = (await put(a, { code: '<b>', text: 'я'.repeat(9000), clientId: '../x', at: Date.now() + 1e10 })).json.draft;
  assert.ok(r.at <= Date.now()); assert.equal(r.text.length, 6000); assert.equal(r.code, null); assert.equal(r.clientId, 'x');
  assert.equal((await put(a, { text: 'x' })).status, 400);
  assert.equal((await call('PUT', '/api/me/story-draft', { text: 'x', at: 1 })).status, 401);
  assert.equal((await put(a, { text: 'x', at: Date.now() }, { origin: 'https://evil.example.org' })).status, 403);
});

test('«Глаз-алмаз»: ответ и задание гостя после входа видны с другого устройства', async () => {
  const u = await login('eagle@example.org'); const me = { id: u.id };
  const visitor = 'v'.repeat(32); const token = 'T'.repeat(30); const mine = 'M'.repeat(30);
  const ins = db.prepare("INSERT INTO eagle_x (secret, code, qid, qver, question, answer, from_name, from_answer, from_visitor) VALUES (?, 'DC-0001', 'q', 'v', 'Сколько?', 'Три', 'Друг', 'Два', ?)");
  ins.run(token, 'other'); ins.run(mine, visitor);
  assert.ok(eagle.reply(token, null, visitor, { name: 'Я', answer: 'Три' }).ok);
  assert.equal(eagle.view(token, me, 'phone').phase, 'look'); assert.equal(eagle.view(mine, me, 'phone').mine, false);
  assert.equal(eagle.claim(visitor, u.id), 2);
  assert.equal(eagle.view(token, me, 'phone').phase, 'result', 'ответ виден на другом устройстве');
  assert.equal(eagle.view(mine, me, 'phone').mine, true);
  assert.ok(eagle.reply(token, me, 'phone', { name: 'Я', answer: 'Пять' }).repeated, 'второй ответ не записывается');
  assert.equal(eagle.view(token, null, 'stranger').phase, 'look');
  assert.equal(eagle.claim('', u.id), 0);
});
