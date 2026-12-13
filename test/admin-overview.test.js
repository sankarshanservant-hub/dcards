// «Обзор» кабинета администратора (13.12.2026): «Выбор карт» считает той же выборкой, что «Карты и статистика»; тестовые и
// отменённые выборы не в счёт; все нули — пустой список; данные обзора — только администратору.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-ov-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
const app = require('../server/index.js');
const db = require('../server/db');

let server; let base; let admin; let member;
async function call(method, url, body, cookie) {
  const headers = {}; if (body) headers['Content-Type'] = 'application/json'; if (cookie) headers.Cookie = cookie;
  if (method !== 'GET') headers.Origin = base;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const t = await res.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: res.status, json: j, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie;
  const a = await call('POST', '/api/auth/request', { email: 'ov-member@example.org' });
  member = (await call('POST', '/api/auth/verify', { email: 'ov-member@example.org', code: a.json.demoCode, name: 'Участник' })).cookie;
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const ids = () => db.prepare("SELECT id, code FROM cards WHERE is_demo = 0 AND status = 'published' ORDER BY number LIMIT 5").all();

test('доступ: обзорные данные — только администратору', async () => {
  for (const url of ['/api/admin/top-cards', '/api/admin/overview', '/api/admin/attention', '/api/admin/exchange-stats?days=30']) {
    assert.equal((await call('GET', url)).status, 401, `гость: ${url}`);
    assert.equal((await call('GET', url, null, member)).status, 403, `участник: ${url}`);
    assert.equal((await call('GET', url, null, admin)).status, 200, `администратор: ${url}`);
  }
});

test('все нули — пустой рейтинг', async () => {
  const r = await call('GET', '/api/admin/top-cards', null, admin);
  assert.deepEqual(r.json.top, []); assert.equal(r.json.period, 'all_time');
});

test('рейтинг совпадает с таблицей «по числу выборов», тестовые и отменённые выборы — не в счёт', async () => {
  const c = ids(); assert.ok(c.length >= 5, 'есть карты галереи');
  const lib = db.prepare('INSERT INTO library_choices (card_id, visitor_id, counted, cancelled_at) VALUES (?, ?, ?, ?)');
  const add = (card, n, { counted = 1, cancelled = null } = {}) => { for (let i = 0; i < n; i++) lib.run(card.id, `v-${card.id}-${counted}-${cancelled ? 1 : 0}-${i}`, counted, cancelled); };
  add(c[0], 3); add(c[1], 1); add(c[2], 2); add(c[3], 2);
  add(c[4], 9, { counted: 0 }); // тестовые/не засчитанные
  add(c[1], 7, { cancelled: '2026-01-01T00:00:00Z' }); // отменённые
  const col = db.prepare("INSERT INTO collections (slug, title, is_test) VALUES ('ov-test', 'Тест', 1)").run().lastInsertRowid;
  const sel = db.prepare('INSERT INTO selections (collection_id, card_id, visitor_id, is_test) VALUES (?, ?, ?, 1)');
  for (let i = 0; i < 6; i++) sel.run(col, c[4].id, 'tv' + i); // выборы в тестовой подборке
  const top = (await call('GET', '/api/admin/top-cards', null, admin)).json.top;
  const table = (await call('GET', '/api/admin/cards', null, admin)).json.cards
    .filter((x) => x.selections > 0).sort((a, b) => b.selections - a.selections || a.number - b.number).slice(0, 3);
  assert.deepEqual(top.map((x) => [x.code, x.selections]), table.map((x) => [x.code, x.selections]), 'обзор = таблица');
  assert.deepEqual(top.map((x) => [x.code, x.selections]), [[c[0].code, 3], [c[2].code, 2], [c[3].code, 2]], 'порядок: выборы, затем номер');
  assert.ok(!top.some((x) => x.code === c[4].code), 'тестовые выборы не дают места в рейтинге');
});
