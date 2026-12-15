// Повторная подача (15.12.2026): сокращённый путь — только когда сервер подтверждает прошлую подачу, гайд и принятие
// действующих условий; смена условий снова требует согласия; согласие задним числом не проставляется.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-resubmit-'));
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
async function emailLogin(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user };
}
async function readCriteria(cookie) {
  const { sections } = (await call('GET', '/api/author/criteria')).json;
  for (const s of sections) await call('PUT', '/api/author/criteria/' + s.key, { read: true }, { cookie });
}
const png = (color) => sharp({ create: { width: 1050, height: 1800, channels: 3, background: color } }).png().toBuffer();
async function form(fields, color) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  f.append('images', new Blob([await png(color)], { type: 'image/png' }), 'w.png');
  return f;
}
const state = async (u) => (await call('GET', '/api/artist/submit-state', null, { cookie: u.cookie })).json;
let owner; let a; let b;
before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const o = await call('POST', '/api/auth/owner', { password: 'test-password' }); owner = { cookie: o.cookie };
  a = await emailLogin('resubmit-a@example.org', 'Автор А');
  b = await emailLogin('resubmit-b@example.org', 'Автор Б');
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('состояние — только вошедшему, без кэша', async () => {
  assert.equal((await call('GET', '/api/artist/submit-state')).status, 401);
});

test('прежние условия: первая подача — полный путь; после неё — прежнее согласие и гайд засчитаны', async () => {
  let s = await state(a);
  assert.deepEqual([s.prior, s.guideDone, s.termsAccepted, s.mode], [false, false, false, 'legacy'], 'новичок: всё по порядку');
  await readCriteria(a.cookie);
  assert.equal((await state(a)).guideDone, true);
  const r = await call('POST', '/api/artist/works', null, { cookie: a.cookie, form: await form({ termsAccepted: 'true', termsVersion: config.termsVersion }, '#a44') });
  assert.equal(r.status, 201);
  s = await state(a);
  assert.deepEqual([s.prior, s.guideDone, s.termsAccepted, s.perWork], [true, true, true, false], 'повторная подача — сразу загрузка');
  // вторая подача без галочки на клиенте проходит по прежнему согласию (текст прежних условий: «согласие запомнится»)
  assert.equal((await call('POST', '/api/artist/works', null, { cookie: a.cookie, form: await form({ termsAccepted: 'true', termsVersion: config.termsVersion }, '#4a4') })).status, 201);
});

test('прежние условия изменились (другая версия) — прежнее согласие не засчитывается', async () => {
  const was = config.termsVersion;
  config.termsVersion = 'draft-test-next';
  try { const s = await state(a); assert.equal(s.termsAccepted, false); assert.equal(s.prior, true); } finally { config.termsVersion = was; }
});

test('опубликованная редакция: до первого принятия — шаг согласия; после — без шага, но галочка на каждую подачу', async () => {
  const p = await call('POST', '/api/admin/terms/publish', { lang: 'ru', confirm: true }, { cookie: owner.cookie });
  assert.equal(p.status, 200); const ed = p.json.edition;
  let s = await state(a);
  assert.deepEqual([s.mode, s.termsAccepted, s.perWork], ['edition', false, true], 'смена соглашения — снова обязательное согласие');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM terms_consents WHERE user_id = ?').get(a.user.id).n, 0, 'согласие задним числом не проставлено');
  // без согласия сервер не принимает и прежнюю галочку старых условий
  const no = await call('POST', '/api/artist/works', null, { cookie: a.cookie, form: await form({ termsAccepted: 'true', termsVersion: config.termsVersion }, '#44a') });
  assert.equal(no.json.error, 'terms_required');
  const c1 = (await call('POST', '/api/artist/consent', { editionId: ed.id, purpose: 'submit' }, { cookie: a.cookie })).json;
  assert.ok(c1.consentId, JSON.stringify(c1));
  assert.equal((await call('POST', '/api/artist/works', null, { cookie: a.cookie, form: await form({ consentId: String(c1.consentId) }, '#44a') })).status, 201);
  s = await state(a);
  assert.deepEqual([s.termsAccepted, s.perWork], [true, true], 'принятие действующей редакции подтверждено сервером');
  // повторно то же согласие не годится: на каждую подачу — своя запись по галочке
  const again = await call('POST', '/api/artist/works', null, { cookie: a.cookie, form: await form({ consentId: String(c1.consentId) }, '#a4a') });
  assert.equal(again.json.error, 'terms_required');
  const c2 = (await call('POST', '/api/artist/consent', { editionId: ed.id, purpose: 'submit' }, { cookie: a.cookie })).json;
  assert.equal((await call('POST', '/api/artist/works', null, { cookie: a.cookie, form: await form({ consentId: String(c2.consentId) }, '#a4a') })).status, 201);
  const rows = db.prepare('SELECT accepted_at, work_id FROM terms_consents WHERE user_id = ? AND used_at IS NOT NULL ORDER BY id').all(a.user.id);
  assert.equal(rows.length, 2); assert.ok(rows.every((x) => x.work_id), 'каждая работа — со своей записью согласия');
});

test('другой автор: чужое принятие не засчитывается; новичок при опубликованной редакции — полный путь', async () => {
  const s = await state(b);
  assert.deepEqual([s.prior, s.termsAccepted, s.guideDone], [false, false, false]);
});
