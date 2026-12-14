// Тиражи печатных колод (задание 14.12.2026, docs/changes/2026-12-16.md): общий итог одинаков для всех и считает каждую
// действующую заявку один раз; личное — только владельцу; запрос подтверждения с предпросмотром; подтверждение и цена по
// подтверждённому тиражу (границы 29/30, 49/50, 99/100, больше 100); снижение без нового согласия; повышение — только с новым
// согласием; «Написать подтвердившим»; «Колоды готовы к печати» с перепроверкой; новый тираж с нуля; повторы и одновременные
// запросы не дублируют заявки, подтверждения и уведомления. Чистая база в отдельной папке; адреса — example.org.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-runs-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password-long-enough';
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
let n = 0;
async function person(name) {
  limits.reset();
  n += 1; const email = `run-${n}@example.org`;
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user, name };
}
let keyN = 0; const key = () => `run-key-${String(++keyN).padStart(6, '0')}`;
const apply = (p, count, extra = {}) => { limits.reset(); return call('POST', '/api/print-request', { count, country: 'Россия', city: 'Москва', key: key(), ...extra }, { cookie: p.cookie }); };
const mine = (p, q = '') => call('GET', '/api/print-request' + q, null, { cookie: p.cookie });
const totalAs = (cookie) => call('GET', '/api/print-request/total', null, { cookie });
const bells = (uid) => db.prepare("SELECT * FROM notifications WHERE user_id = ? AND kind = 'print_decks' ORDER BY id").all(uid);
const runId = () => db.prepare('SELECT id FROM print_runs ORDER BY id DESC LIMIT 1').get().id;
const preview = async () => (await call('GET', `/api/admin/print-runs/${runId()}/launch-preview`, null, { cookie: admin })).json;
const confirmAs = (p, id, price) => call('POST', `/api/print-request/${id}/confirm`, { price }, { cookie: p.cookie });

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = (await call('POST', '/api/auth/owner', { password: 'test-password-long-enough' })).cookie;
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

let A; let B; let C; let D; let reqA; let reqB;
test('итог одинаков для гостя, А, Б и администратора; личный блок — только у А', async () => {
  A = await person('Заявитель А'); B = await person('Заявитель Б');
  const t0 = (await totalAs()).json; assert.equal(t0.decks, 0); assert.equal(t0.run.status, 'collecting');
  const r = await apply(A, 2); assert.equal(r.status, 201); reqA = r.json.request;
  for (const c of [undefined, A.cookie, B.cookie, admin]) assert.equal((await totalAs(c)).json.decks, 2);
  assert.equal((await mine(A)).json.request.count, 2);
  assert.equal((await mine(B)).json.request, null);
  assert.equal((await call('GET', '/api/print-request')).json.request, null, 'гость');
  const list = (await call('GET', '/api/print-requests', null, { cookie: admin })).json;
  assert.equal(list.requests.length, 1); assert.equal(list.summary.applicants, 1); assert.equal(list.summary.decks, 2);
  const rb = await apply(B, 3); reqB = rb.json.request;
  for (const c of [undefined, A.cookie, B.cookie, admin]) assert.equal((await totalAs(c)).json.decks, 5);
  const l2 = (await call('GET', '/api/print-requests', null, { cookie: admin })).json;
  assert.equal(l2.summary.applicants, 2); assert.equal(l2.requests.length, 2);
  // чужое: Б не видит и не подтверждает заявку А; ответ без email других людей
  assert.equal((await confirmAs(B, reqA.id, 1400)).status, 404);
  assert.equal((await call('GET', `/api/print-requests/${reqA.id}`, null, { cookie: B.cookie })).status, 403);
  assert.doesNotMatch(JSON.stringify((await totalAs(B.cookie)).json), /example\.org/);
});

test('запрос подтверждения: предпросмотр ничего не отправляет; отправка — одно уведомление каждому подавшему; повтор — без дублей', async () => {
  const pv = (await call('GET', `/api/admin/print-runs/${runId()}/ask-preview`, null, { cookie: admin })).json;
  assert.equal(pv.price, 1400); assert.equal(pv.requiredDecks, 30); assert.equal(pv.decks, 5); assert.equal(pv.recipients, 2);
  assert.equal(bells(A.user.id).length, 0, 'предпросмотр (и отмена) — без уведомлений');
  assert.equal((await call('GET', `/api/admin/print-runs/${runId()}/ask-preview?price=1300`, null, { cookie: admin })).json.error, 'print_price_invalid');
  assert.equal((await call('GET', `/api/admin/print-runs/${runId()}/ask-preview?price=1200`, null, { cookie: admin })).json.requiredDecks, 50);
  assert.equal((await call('POST', `/api/admin/print-runs/${runId()}/ask`, { price: 1400 }, { cookie: A.cookie })).status, 403);
  const [s1, s2] = await Promise.all([1, 2].map(() => call('POST', `/api/admin/print-runs/${runId()}/ask`, { price: 1400 }, { cookie: admin })));
  assert.equal(s1.status, 200); assert.equal(s2.status, 200); assert.equal(s1.json.sent + s2.json.sent, 2);
  for (const p of [A, B]) {
    const b = bells(p.user.id); assert.equal(b.length, 1);
    assert.equal(b[0].title, 'Цена за колоду — 1 400 ₽. Подтвердите ваш заказ');
    assert.equal(b[0].url, `/print-request?run=${runId()}&from=bell#order`);
  }
  assert.equal((await call('POST', `/api/admin/print-runs/${runId()}/ask`, { price: 1400 }, { cookie: admin })).json.sent, 0, 'повтор');
  assert.equal((await totalAs()).json.run.price, 1400);
});

test('подтверждение: своё, по видимой цене; 20 одновременных — одно; сумма — количество × цена', async () => {
  assert.equal((await confirmAs(A, reqA.id, 1200)).json.error, 'print_price_changed');
  const rs = await Promise.all(Array.from({ length: 20 }, () => confirmAs(A, reqA.id, 1400)));
  assert.ok(rs.every((r) => r.status === 200)); assert.equal(rs.filter((r) => r.json.confirmed).length, 1);
  const me = (await mine(A)).json.request;
  assert.equal(me.status, 'confirmed'); assert.equal(me.agreedPrice, 1400); assert.equal(me.agreedTotal, 2800); assert.equal(me.currentTotal, 2800);
  const t = (await totalAs()).json; assert.equal(t.decks, 5); assert.equal(t.confirmedDecks, 2, 'итог заявок и подтверждённые — разные числа');
  const pv = await preview(); assert.equal(pv.available, false);
  assert.equal((await call('POST', `/api/admin/print-runs/${runId()}/launch`, { token: pv.token }, { cookie: admin })).json.error, 'print_launch_unavailable');
});

let others = [];
test('40 в заявках, 25 подтверждено — запуск недоступен; пополнение тем же тиражом; границы 29/30, 49/50, 99/100, >100', async () => {
  C = await person('Новый В'); D = await person('Заявитель Г');
  // новый участник: заявка сразу с подтверждением (одно нажатие — одна запись)
  const k = key();
  const [c1, c2] = await Promise.all([1, 2].map(() => { limits.reset(); return call('POST', '/api/print-request', { count: 23, country: 'Россия', city: 'Казань', key: k, confirm: true, price: 1400 }, { cookie: C.cookie }); }));
  assert.equal(c1.json.request.id, c2.json.request.id); assert.equal(c1.json.request.status, 'confirmed');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM print_requests WHERE user_id = ?').get(C.user.id).n, 1);
  await apply(D, 12);
  let t = (await totalAs()).json; assert.equal(t.decks, 40); assert.equal(t.confirmedDecks, 25);
  assert.equal((await preview()).available, false, '25 подтверждённых — запуск недоступен');
  // ранее подавший заявку Б подтверждает: 28
  assert.equal((await confirmAs(B, reqB.id, 1400)).json.confirmed, true);
  const step = async (count) => { const p = await person(`Подтверждает ${count}`); others.push(p); const r = await apply(p, count, { confirm: true, price: 1400 }); assert.equal(r.json.request.status, 'confirmed'); return preview(); };
  let pv = await step(1); assert.equal(pv.available, false, '29');
  pv = await step(1); assert.equal(pv.available, true, '30'); assert.equal(pv.price, 1400); assert.equal(pv.decks, 30);
  assert.equal((await mine(A)).json.request.currentTotal, 2800);
  pv = await step(19); assert.equal(pv.price, 1400, '49');
  pv = await step(1); assert.equal(pv.price, 1200, '50');
  // снижение для ранней заявки без нового подтверждения: 2 колоды — 2 400 ₽, согласие (максимум) — 2 800 ₽
  let me = (await mine(A)).json.request; assert.equal(me.currentTotal, 2400); assert.equal(me.agreedTotal, 2800); assert.equal(me.agreedPrice, 1400);
  pv = await step(49); assert.equal(pv.price, 1200, '99');
  pv = await step(1); assert.equal(pv.price, 1000, '100');
  me = (await mine(A)).json.request; assert.equal(me.currentTotal, 2000);
  pv = await step(5); assert.equal(pv.price, 1000, '>100'); assert.equal(pv.decks, 105);
  t = (await totalAs()).json; assert.equal(t.decks, 105 + 12, 'шкала: все действующие заявки, подтверждённые — один раз'); assert.equal(t.confirmedDecks, 105);
  assert.equal(t.run.status, 'confirming', 'рубеж сам сбор не закрывает');
});

test('«Написать подтвердившим»: только подтвердившим, повтор с тем же ключом — без дублей', async () => {
  const pv = (await call('GET', `/api/admin/print-runs/${runId()}/message-preview`, null, { cookie: admin })).json;
  assert.equal(pv.recipients, 3 + others.length);
  const body = { text: 'Уточняем сроки — напишем на этой неделе.', key: 'msg-key-000001' };
  const r1 = await call('POST', `/api/admin/print-runs/${runId()}/message`, body, { cookie: admin });
  const r2 = await call('POST', `/api/admin/print-runs/${runId()}/message`, body, { cookie: admin });
  assert.equal(r1.json.sent, pv.recipients); assert.equal(r2.json.sent, 0);
  assert.equal(bells(D.user.id).filter((b) => b.body === body.text).length, 0, 'неподтвердивший не получает');
  assert.equal(bells(A.user.id).filter((b) => b.body === body.text).length, 1);
  assert.equal((await call('POST', `/api/admin/print-runs/${runId()}/message`, { text: '', key: 'msg-key-000002' }, { cookie: admin })).json.error, 'print_message_empty');
});

let run1;
test('«Колоды готовы к печати»: перепроверка после предпросмотра, фиксация, одно уведомление; неподтверждённые — вне тиража', async () => {
  run1 = runId();
  const pv = await preview();
  const late = await person('Поздний'); others.push(late);
  await apply(late, 1, { confirm: true, price: 1400 }); // состав изменился после предпросмотра
  const r = await call('POST', `/api/admin/print-runs/${run1}/launch`, { token: pv.token }, { cookie: admin });
  assert.equal(r.status, 409); assert.equal(r.json.error, 'print_launch_changed'); assert.equal(r.json.preview.decks, 106);
  assert.equal((await totalAs()).json.run.status, 'confirming', 'не закрыт');
  const [l1, l2] = await Promise.all([1, 2].map(() => call('POST', `/api/admin/print-runs/${run1}/launch`, { token: r.json.preview.token }, { cookie: admin })));
  assert.equal(l1.status, 200); assert.equal(l2.status, 200);
  assert.equal(l1.json.sent + l2.json.sent, 3 + others.length, 'одно уведомление каждому');
  const launchBell = (p) => bells(p.user.id).filter((b) => b.dedupe === `print:launch:${run1}`);
  assert.equal(launchBell(A)[0].title, 'Колоды готовы к печати. Цена снизилась до 1 000 ₽ за колоду');
  assert.equal(launchBell(D).length, 0);
  const me = (await mine(A, `?run=${run1}`)).json.request; assert.equal(me.finalPrice, 1000); assert.equal(me.finalTotal, 2000); assert.equal(me.status, 'confirmed');
  const d = (await mine(D, `?run=${run1}`)).json.request; assert.equal(d.status, 'lapsed');
  const dc = await confirmAs(D, d.id, 1400); assert.equal(dc.json.error, 'print_run_closed');
  assert.equal((await apply(B, 4)).json.error, 'print_run_closed', 'приём закрыт');
  assert.equal((await call('POST', `/api/admin/print-runs/${run1}/launch`, { token: 'x' }, { cookie: admin })).json.already, true);
  const s = (await call('GET', '/api/print-requests', null, { cookie: admin })).json;
  assert.equal(s.run.finalPrice, 1000); assert.equal(s.run.finalDecks, 106);
  assert.equal(s.requests.find((x) => x.userId === D.user.id).state, 'lapsed');
});

let P;
test('новый тираж с нуля; прошлый — в прежнем контексте; повышение цены — только с новым согласием', async () => {
  const o1 = await call('POST', '/api/admin/print-runs/new', {}, { cookie: admin });
  const o2 = await call('POST', '/api/admin/print-runs/new', {}, { cookie: admin });
  assert.equal(o1.json.created, true); assert.equal(o2.json.created, false); assert.equal(o1.json.run.id, o2.json.run.id);
  assert.equal((await totalAs()).json.decks, 0); assert.equal((await totalAs()).json.run.id, o1.json.run.id);
  assert.equal((await mine(A)).json.request, null, 'людей в новый тираж не переносим');
  assert.equal((await mine(A, `?run=${run1}`)).json.request.finalTotal, 2000, 'прошлый тираж по старой ссылке');
  P = await person('Подтверждает 30');
  await apply(P, 30);
  // обещано 1 200 ₽: закрытие на 30 колод по 1 400 ₽ невозможно без нового согласия
  const ask12 = (await call('GET', `/api/admin/print-runs/${runId()}/ask-preview?price=1200`, null, { cookie: admin })).json;
  assert.equal(ask12.requiredDecks, 50);
  await call('POST', `/api/admin/print-runs/${runId()}/ask`, { price: 1200 }, { cookie: admin });
  const pr = (await mine(P)).json.request;
  assert.equal((await confirmAs(P, pr.id, 1200)).json.confirmed, true);
  assert.equal((await preview()).available, false, '30 колод по 1 200 ₽ — нет тиража ни по 1 200, ни по 1 400 без согласия');
  // повышение до 1 400 ₽: предпросмотр показывает, сколько людей должны согласиться заново
  const up = (await call('GET', `/api/admin/print-runs/${runId()}/ask-preview?price=1400`, null, { cookie: admin })).json;
  assert.equal(up.reconsent, 1); assert.equal(up.recipients, 1);
  await call('POST', `/api/admin/print-runs/${runId()}/ask`, { price: 1400 }, { cookie: admin });
  let me = (await mine(P)).json.request; assert.equal(me.needsConsent, true); assert.equal(me.agreedPrice, 1200);
  assert.equal((await preview()).available, false, 'до нового согласия по повышенной цене не считается');
  assert.equal((await confirmAs(P, pr.id, 1400)).json.confirmed, true);
  me = (await mine(P)).json.request; assert.equal(me.needsConsent, false); assert.equal(me.agreedPrice, 1400);
  const pv = await preview(); assert.equal(pv.available, true); assert.equal(pv.price, 1400);
  await call('POST', `/api/admin/print-runs/${runId()}/launch`, { token: pv.token }, { cookie: admin });
  const lb = bells(P.user.id).filter((b) => b.dedupe === `print:launch:${runId()}`);
  assert.equal(lb.length, 1); assert.equal(lb[0].title, 'Колоды готовы к печати. Цена — 1 400 ₽ за колоду', 'цена та же — без слов о снижении');
});

test('одновременные «подтвердить» и «закрыть тираж» — согласованный итог', async () => {
  await call('POST', '/api/admin/print-runs/new', {}, { cookie: admin });
  const big = await person('Тридцать'); const R = await person('Последний');
  await apply(big, 30); await apply(R, 5);
  await call('POST', `/api/admin/print-runs/${runId()}/ask`, { price: 1400 }, { cookie: admin });
  await confirmAs(big, (await mine(big)).json.request.id, 1400);
  const rr = (await mine(R)).json.request; const pv = await preview(); assert.equal(pv.decks, 30);
  const [c, l] = await Promise.all([confirmAs(R, rr.id, 1400), call('POST', `/api/admin/print-runs/${runId()}/launch`, { token: pv.token }, { cookie: admin })]);
  const run = db.prepare('SELECT * FROM print_runs WHERE id = ?').get(runId());
  const row = db.prepare('SELECT * FROM print_requests WHERE id = ?').get(rr.id);
  if (l.status === 200) {
    assert.equal(run.status, 'closed'); assert.equal(run.final_decks, 30); assert.equal(c.json.error, 'print_run_closed'); assert.equal(row.status, 'lapsed');
  } else {
    assert.equal(l.json.error, 'print_launch_changed'); assert.equal(run.status, 'confirming'); assert.equal(c.json.confirmed, true); assert.equal(row.status, 'confirmed');
  }
  const sum = db.prepare("SELECT COALESCE(SUM(count),0) AS n FROM print_requests WHERE run_id = ? AND final_price IS NOT NULL").get(run.id).n;
  if (run.status === 'closed') assert.equal(sum, run.final_decks, 'состав совпадает с зафиксированным итогом');
});
