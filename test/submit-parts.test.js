// Отправка работ по одному файлу (11.12.2026): повтор и одновременный повтор части не создают вторую работу,
// частичная отправка нескольких работ — одна подача, одна галочка согласия, запись согласия на каждую работу.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-parts-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');
const config = require('../server/config');

let server; let base;
async function call(method, url, body, { cookie, form } = {}) {
  const headers = {};
  if (method !== 'GET') headers.Origin = base;
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  const cookie = r2.cookie;
  const { sections } = (await call('GET', '/api/author/criteria')).json;
  for (const s of sections) await call('PUT', '/api/author/criteria/' + s.key, { read: true }, { cookie });
  return { cookie, user: r2.json.user };
}
const png = (color) => sharp({ create: { width: 1050, height: 1800, channels: 3, background: color } }).png().toBuffer();
async function part(cookie, fields, buf, name = 'a.png') {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  f.append('images', new Blob([buf], { type: 'image/png' }), name);
  return call('POST', '/api/artist/works', null, { cookie, form: f });
}
const filesIn = (d) => { try { return fs.readdirSync(path.join(config.mediaDir, 'works', d)).length; } catch { return 0; } };

before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('по одному файлу: прежние условия — повтор части, одновременный повтор, без лишних файлов', async () => {
  const a = await login('parts-a@example.org', 'Автор А');
  const legacy = { termsAccepted: 'true', termsVersion: config.termsVersion, clientKey: 'batch1' };
  const b0 = await png('#a44'); const b1 = await png('#4a4');
  const r0 = await part(a.cookie, { ...legacy, part: '0' }, b0);
  assert.equal(r0.status, 201); assert.equal(r0.json.ids.length, 1);
  // ответ потерялся — повтор той же части
  const again = await part(a.cookie, { ...legacy, part: '0' }, b0);
  assert.deepEqual(again.json.ids, r0.json.ids); assert.ok(again.json.repeated);
  // одновременные повторы второй части — одна работа
  const before1 = filesIn('full');
  const rs = await Promise.all([1, 2, 3].map(() => part(a.cookie, { ...legacy, part: '1' }, b1)));
  const ids = new Set(rs.map((r) => r.json.ids[0]));
  assert.equal(ids.size, 1, 'одна работа на часть'); rs.forEach((r) => assert.equal(r.status, 201));
  assert.equal(filesIn('full') - before1, 1, 'лишние файлы не остаются');
  const sub = db.prepare('SELECT id FROM submissions WHERE client_key = ?').get('batch1');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM works WHERE submission_id = ?').get(sub.id).n, 2, 'обе части — в одной подаче');
  // чужой ключ того же значения у другого автора — своя подача
  const b = await login('parts-b@example.org', 'Автор Б');
  const rb = await part(b.cookie, { ...legacy, part: '0' }, b0);
  assert.equal(rb.status, 201); assert.notDeepEqual(rb.json.ids, r0.json.ids);
  // номер части — только число, часть — только с ключом и одним файлом
  assert.equal((await part(a.cookie, { ...legacy, part: '1x' }, b0)).json.error, 'bad_request');
  assert.equal((await part(a.cookie, { termsAccepted: 'true', termsVersion: config.termsVersion, part: '0' }, b0)).json.error, 'bad_request');
});

test('по одному файлу: новая редакция условий — одна галочка на подачу, запись согласия на каждую работу', async () => {
  const owner = await call('POST', '/api/auth/owner', { password: 'test-password' });
  assert.equal((await call('POST', '/api/admin/terms/publish', { lang: 'ru', confirm: true }, { cookie: owner.cookie })).status, 200);
  const ed = (await call('GET', '/api/terms/authors')).json.edition;
  const a = await login('parts-c@example.org', 'Автор В');
  const c = (await call('POST', '/api/artist/consent', { editionId: ed.id }, { cookie: a.cookie })).json.consentId;
  const f = { consentId: String(c), clientKey: 'batch2' };
  const r0 = await part(a.cookie, { ...f, part: '0' }, await png('#44a'));
  assert.equal(r0.status, 201);
  // частичный успех: вторая часть не прошла проверку — первая остаётся, повтор второй с верным файлом добавляет работу в ту же подачу
  const badPart = await part(a.cookie, { ...f, part: '1' }, await sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#999' } }).png().toBuffer());
  assert.equal(badPart.json.error, 'image_ratio');
  const r1 = await part(a.cookie, { ...f, part: '1' }, await png('#4aa'));
  assert.equal(r1.status, 201, JSON.stringify(r1.json));
  const rows = db.prepare('SELECT * FROM terms_consents WHERE user_id = ? AND used_at IS NOT NULL ORDER BY id').all(a.user.id);
  assert.equal(rows.length, 2, 'запись согласия на каждую работу');
  assert.deepEqual(rows.map((r) => r.work_id), [r0.json.ids[0], r1.json.ids[0]]);
  assert.equal(rows[0].submission_id, rows[1].submission_id);
  // новая подача тем же согласием — нельзя
  assert.equal((await part(a.cookie, { consentId: String(c), clientKey: 'batch3', part: '0' }, await png('#a4a'))).json.error, 'terms_required');
});
