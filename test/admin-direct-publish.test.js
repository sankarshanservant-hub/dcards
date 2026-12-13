// Прямая публикация иллюстрации администратором (13.12.2026): карта сразу в галерее (гость видит), без записи в очереди работ
// и «Требует внимания»; повтор с тем же ключом — одна карта; не-админ — отказ; неподходящий файл — ошибка; автор из аккаунта.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-dp-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
const app = require('../server/index.js');
const db = require('../server/db');

let server; let base; let admin; let member; let artist;
async function call(method, url, body, cookie) {
  const headers = {}; if (body) headers['Content-Type'] = 'application/json'; if (cookie) headers.Cookie = cookie;
  if (method !== 'GET') headers.Origin = base;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: res.status, json: j, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const a = await call('POST', '/api/auth/request', { email });
  const v = await call('POST', '/api/auth/verify', { email, code: a.json.demoCode, name });
  return { cookie: v.cookie, user: v.json.user };
}
const png = (w, h, color = '#c84') => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
async function publish(cookie, buf, fields, name = 'card.png') {
  const form = new FormData();
  if (buf) form.append('image', new Blob([buf], { type: 'image/png' }), name);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const res = await fetch(base + '/api/admin/cards/direct', { method: 'POST', headers: { Origin: base, ...(cookie ? { Cookie: cookie } : {}) }, body: form });
  const t = await res.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: res.status, json: j };
}
const count = (sql, ...a) => db.prepare(sql).get(...a).n;

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie;
  member = await login('dp-member@example.org', 'Участник');
  artist = await login('dp-artist@example.org', 'Аня Художница');
  await call('POST', `/api/admin/users/${artist.user.id}/roles`, { role: 'artist', grant: true }, admin);
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('администратор публикует: карта в галерее у гостя, без очереди работ и «внимания»', async () => {
  const works0 = count('SELECT COUNT(*) AS n FROM works');
  const att0 = (await call('GET', '/api/admin/attention', null, admin)).json;
  const r = await publish(admin, await png(700, 1200), { clientKey: 'dp-key-0001', author: 'Мария Иванова', printPermission: 'allowed' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const code = r.json.cardCode; assert.match(code, /^DC-\d{4,}$/);
  const g = await call('GET', '/api/cards');
  const card = g.json.cards.find((c) => c.code === code);
  assert.ok(card, 'гость видит карту в галерее');
  const one = await call('GET', '/api/cards/' + code);
  assert.equal(one.status, 200); assert.equal((one.json.card || one.json).author, 'Мария Иванова', 'подпись на странице карты');
  assert.equal(db.prepare('SELECT print_permission AS p FROM cards WHERE code = ?').get(code).p, 'allowed');
  assert.equal(count('SELECT COUNT(*) AS n FROM works'), works0, 'записи в works нет');
  assert.deepEqual((await call('GET', '/api/admin/attention', null, admin)).json, att0, '«Требует внимания» не изменилось');
  assert.equal(count("SELECT COUNT(*) AS n FROM collection_changes WHERE code = ? AND kind = 'added'", code), 1, 'фасилитаторы увидят в «Изменениях в коллекции»');
});

test('повтор с тем же ключом — та же карта, второй нет; одновременные повторы — тоже одна', async () => {
  const buf = await png(700, 1200, '#48c');
  const n0 = count('SELECT COUNT(*) AS n FROM cards');
  const [a, b] = await Promise.all([1, 2].map(() => publish(admin, buf, { clientKey: 'dp-key-0002', author: 'Повтор' })));
  assert.equal(a.json.cardCode, b.json.cardCode);
  const c = await publish(admin, buf, { clientKey: 'dp-key-0002', author: 'Повтор' });
  assert.equal(c.status, 200); assert.equal(c.json.cardCode, a.json.cardCode); assert.equal(c.json.repeated, true);
  assert.equal(count('SELECT COUNT(*) AS n FROM cards'), n0 + 1);
});

test('автор из аккаунта: подпись — имя аккаунта, карта связана с автором', async () => {
  const list = (await call('GET', '/api/admin/cards/artists', null, admin)).json.artists;
  assert.ok(list.some((a) => a.id === artist.user.id));
  const r = await publish(admin, await png(350, 600), { clientKey: 'dp-key-0003', artistId: String(artist.user.id), author: 'чужое имя' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const row = db.prepare('SELECT author, artist_id FROM cards WHERE code = ?').get(r.json.cardCode);
  assert.equal(row.author, 'Аня Художница'); assert.equal(row.artist_id, artist.user.id);
  assert.equal((await publish(admin, await png(350, 600), { clientKey: 'dp-key-0004', artistId: String(member.user.id) })).json.error, 'artist_not_found', 'не автор — нельзя');
});

test('не-админ — отказ; гость — отказ; без автора, не тот файл и не те пропорции — ошибки, карта не создаётся', async () => {
  const buf = await png(700, 1200);
  const n0 = count('SELECT COUNT(*) AS n FROM cards');
  assert.equal((await publish(member.cookie, buf, { clientKey: 'dp-key-0005', author: 'X' })).status, 403);
  assert.equal((await publish(artist.cookie, buf, { clientKey: 'dp-key-0006', author: 'X' })).status, 403);
  assert.equal((await publish(null, buf, { clientKey: 'dp-key-0007', author: 'X' })).status, 401);
  assert.equal((await publish(admin, buf, { clientKey: 'dp-key-0008', author: '' })).json.error, 'author_required');
  assert.equal((await publish(admin, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), { clientKey: 'dp-key-0009', author: 'X' }, 'x.png')).json.error, 'image_type');
  assert.equal((await publish(admin, await png(1200, 700), { clientKey: 'dp-key-0010', author: 'X' })).json.error, 'image_ratio');
  assert.equal((await publish(admin, buf, { clientKey: 'короткий', author: 'X' })).json.error, 'bad_request');
  assert.equal((await publish(admin, null, { clientKey: 'dp-key-0011', author: 'X' })).json.error, 'no_images');
  assert.equal(count('SELECT COUNT(*) AS n FROM cards'), n0);
});
