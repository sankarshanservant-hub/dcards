// Вход по коду и журнал писем: код не попадает в журнал, писем на один адрес — не больше предела,
// сроки хранения журнала писем и записей на встречу без аккаунта.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-loginmail-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');
const mail = require('../server/mail');
const retention = require('../server/retention');

let server; let base;
async function call(method, url, body, { cookie, ip } = {}) {
  const headers = {}; if (body) headers['Content-Type'] = 'application/json'; if (cookie) headers.Cookie = cookie;
  if (ip) headers['X-Forwarded-For'] = ip;
  if (method !== 'GET') headers.Origin = base;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, retryAfter: res.headers.get('retry-after'), cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

const letters = (email) => db.prepare('SELECT * FROM outbox WHERE to_email = ? ORDER BY id').all(email);

test('код входа не попадает в журнал писем — ни в демо, ни при настоящей отправке', async () => {
  const email = 'nolog@example.org';
  const r = await call('POST', '/api/auth/request', { email });
  assert.equal(r.status, 200);
  const code = r.json.demoCode; assert.match(code, /^\d{6}$/);
  for (const row of letters(email)) for (const v of Object.values(row)) assert.ok(!String(v ?? '').includes(code), 'в журнале нет кода');
  assert.equal(letters(email).length, 1, 'отметка о письме осталась');

  // настоящая отправка: письмо уходит с кодом, в журнале — без него
  const sent = [];
  mail.setTransport({ sendMail: async (m) => { sent.push(m); } });
  try {
    const r2 = await call('POST', '/api/auth/request', { email: 'real@example.org', lang: 'en' });
    assert.equal(r2.status, 200); assert.equal(r2.json.sent, true); assert.equal(r2.json.demoCode, undefined);
    assert.equal(sent.length, 1);
    const m = /(\d{6})/.exec(sent[0].text); assert.ok(m, 'в самом письме код есть');
    for (const row of letters('real@example.org')) for (const v of Object.values(row)) assert.ok(!String(v ?? '').includes(m[1]), 'в журнале нет кода');
    assert.ok((await call('POST', '/api/auth/verify', { email: 'real@example.org', code: m[1] })).status === 200, 'код из письма работает');
  } finally { mail.setTransport(null); }
});

test('писем с кодом на один адрес — не больше 3 за 15 минут; прежний код остаётся действительным', async () => {
  const email = 'many@example.org'; const codes = [];
  for (let i = 0; i < 6; i++) {
    const r = await call('POST', '/api/auth/request', { email });
    if (i < 3) { assert.equal(r.status, 200, `запрос ${i + 1}`); codes.push(r.json.demoCode); } else {
      assert.equal(r.status, 429, `запрос ${i + 1} — сверх предела`);
      assert.equal(r.json.error, 'too_many_requests'); assert.ok(Number(r.retryAfter) > 0);
    }
  }
  assert.equal(letters(email).length, 3, 'писем не больше трёх');
  assert.equal((await call('POST', '/api/auth/verify', { email, code: codes[2] })).status, 200, 'последний выданный код действует');
  // предел не зависит от того, есть ли аккаунт: другой адрес отвечает так же
  assert.equal((await call('POST', '/api/auth/request', { email: 'other@example.org' })).status, 200);
  // окно прошло — снова можно; суточный предел — 10
  db.prepare('UPDATE login_codes SET created_at = ? WHERE email = ?').run(new Date(Date.now() - 16 * 60 * 1000).toISOString(), email);
  assert.equal((await call('POST', '/api/auth/request', { email })).status, 200);
  db.prepare('DELETE FROM login_codes WHERE email = ?').run(email);
  const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
  for (let i = 0; i < 10; i++) db.prepare('INSERT INTO login_codes (email, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)').run(email, 'x', hourAgo, hourAgo);
  assert.equal((await call('POST', '/api/auth/request', { email })).status, 429, 'десять писем за сутки — предел');
});

test('запрос кода ограничен и по адресу посетителя', async () => {
  const ip = '203.0.113.77'; let last;
  for (let i = 0; i < 41; i++) last = await call('POST', '/api/auth/request', { email: `ip${i}@example.org` }, { ip });
  assert.equal(last.status, 429);
  assert.equal((await call('POST', '/api/auth/request', { email: 'fresh@example.org' }, { ip: '203.0.113.78' })).status, 200, 'другой посетитель не задет');
});

test('сроки: журнал писем — 30 дней; запись на встречу без аккаунта — через 90 дней после даты стираются имя, почта, контакт', async () => {
  const ago = (d) => new Date(Date.now() - d * 24 * 3600e3).toISOString();
  db.prepare("INSERT INTO outbox (to_email, subject, body, status, created_at) VALUES ('old@example.org', 'Тема', 'Текст', 'sent', ?)").run(ago(31));
  db.prepare("INSERT INTO outbox (to_email, subject, body, status, created_at) VALUES ('new@example.org', 'Тема', 'Текст', 'sent', ?)").run(ago(29));

  const admin = (await call('POST', '/api/auth/owner', { password: 'test-password' })).cookie;
  const me = (await call('GET', '/api/me', null, { cookie: admin })).json;
  const uid = (me.user || me).id;
  const mid = Number(db.prepare(`INSERT INTO meetings (facilitator_id, title, country, city, language, timezone, capacity) VALUES (?, 'Старая встреча', 'Россия', 'Казань', 'ru', 'Europe/Moscow', 10)`).run(uid).lastInsertRowid);
  const date = (d) => Number(db.prepare('INSERT INTO meeting_dates (meeting_id, starts_at, local_time, capacity) VALUES (?, ?, ?, 10)').run(mid, ago(d), ago(d).slice(0, 16)).lastInsertRowid);
  const oldDate = date(91); const recentDate = date(89);
  const reg = (dateId, email, userId) => Number(db.prepare('INSERT INTO registrations (date_id, name, email, contact, token, user_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(dateId, 'Гость Имя', email, '+7 900', 'tok-' + Math.random().toString(36).slice(2), userId).lastInsertRowid);
  const gOld = reg(oldDate, 'guest-old@example.org', null);
  const uOld = reg(oldDate, 'user-old@example.org', uid);
  const gNew = reg(recentDate, 'guest-new@example.org', null);

  const r = retention.run();
  assert.equal(r.letters, 1); assert.equal(r.guests, 1);
  assert.equal(letters('old@example.org').length, 0); assert.equal(letters('new@example.org').length, 1);
  const row = (id) => db.prepare('SELECT name, email, contact, status FROM registrations WHERE id = ?').get(id);
  assert.deepEqual({ ...row(gOld) }, { name: '', email: '', contact: '', status: 'active' }, 'строка осталась, данные стёрты');
  assert.equal(row(uOld).email, 'user-old@example.org', 'запись человека с аккаунтом не тронута');
  assert.equal(row(gNew).email, 'guest-new@example.org', 'свежая запись гостя не тронута');
  assert.equal(retention.run().guests, 0, 'повторный запуск ничего не меняет');
});
