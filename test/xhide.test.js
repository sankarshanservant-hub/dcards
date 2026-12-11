// 11.12.2026: «Удалить» в «Моих обменах» — только из своего списка; второй участник обмен видит. Отметка «отправлено».
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-xhide-'));
process.env.DATA_DIR = dataDir;
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');

let server; let base;
async function call(method, url, body, visitor) {
  const headers = {};
  if (method !== 'GET') headers.Origin = base;
  if (body) headers['Content-Type'] = 'application/json';
  if (visitor) headers['X-DC-Visitor'] = visitor;
  const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json };
}
const VA = 'visitor-hideaaaaaaaaaaaa'; const VB = 'visitor-hidebbbbbbbbbbbb'; const VC = 'visitor-hidecccccccccccc';
const ids = async (v) => (await call('GET', '/api/exchanges', null, v)).json.exchanges.map((x) => `${x.kind || 'x'}:${x.id}`);
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('отметка «отправлено»: до отправки — нет, после /sent — есть', async () => {
  const code = (await call('GET', '/api/cards')).json.cards[0].code;
  const x = await call('POST', '/api/exchanges', { code, text: 'Ответ', name: 'Аня', clientKey: 's1' }, VA);
  assert.equal((await call('GET', `/api/x/${x.json.secret}`, null, VA)).json.sent, false);
  await call('POST', `/api/x/${x.json.secret}/sent`, { via: 'copy' }, VA);
  assert.equal((await call('GET', `/api/x/${x.json.secret}`, null, VA)).json.sent, true);
});

test('удаление обмена: пропадает только у удалившего, чужой и неизвестный — not_found', async () => {
  const code = (await call('GET', '/api/cards')).json.cards[1].code;
  const x = await call('POST', '/api/exchanges', { code, text: 'Мой ответ', name: 'Аня', clientKey: 'h1' }, VA);
  const ans = await call('POST', `/api/x/${x.json.invite}/answer`, { text: 'Ответ друга', name: 'Борис', answerKey: 'hk1' }, VB);
  assert.ok(ans.status < 300);
  const id = `x:${x.json.id || (await call('GET', `/api/x/${x.json.secret}`, null, VA)).json.id}`;
  const before = await ids(VA);
  assert.ok((await ids(VB)).length >= 1);
  // посторонний не может скрыть ни по приглашению, ни по чужому секрету
  assert.equal((await call('POST', `/api/x/${x.json.invite}/hide`, {}, VC)).status, 404);
  assert.equal((await call('POST', `/api/x/${'z'.repeat(24)}/hide`, {}, VA)).status, 404);
  assert.equal((await call('POST', `/api/x/${x.json.secret}/hide`, {}, VA)).status, 200);
  const after = await ids(VA);
  assert.equal(after.length, before.length - 1, 'у Ани обмен пропал');
  assert.ok(!after.includes(id));
  const bList = (await call('GET', '/api/exchanges', null, VB)).json.exchanges;
  assert.ok(bList.some((e) => e.secret === ans.json.exchange.secret), 'у Бориса обмен остался');
  // сам обмен по ссылке открывается
  assert.equal((await call('GET', `/api/x/${x.json.secret}`, null, VA)).status, 200);
  // повтор — без ошибки
  assert.equal((await call('POST', `/api/x/${x.json.secret}/hide`, {}, VA)).status, 200);
});

test('удаление общего обмена: участник скрывает у себя, у создателя остаётся', async () => {
  const code = (await call('GET', '/api/cards')).json.cards[2].code;
  const g = await call('POST', '/api/exchanges', { code, text: 'Общий', name: 'Аня', multi: true, clientKey: 'g1' }, VA);
  assert.equal(g.status, 201);
  const a = await call('POST', `/api/x/${g.json.invite}/answer`, { text: 'Мой ответ', name: 'Борис', answerKey: 'ga1' }, VB);
  assert.ok(a.status < 300);
  const has = async (v) => (await call('GET', '/api/exchanges', null, v)).json.exchanges.some((e) => e.kind === 'group' && e.id === g.json.id);
  assert.ok(await has(VA)); assert.ok(await has(VB));
  assert.equal((await call('POST', `/api/x/${g.json.invite}/hide`, {}, VC)).status, 404, 'не участник — not_found');
  assert.equal((await call('POST', `/api/x/${a.json.exchange.secret}/hide`, {}, VB)).status, 200);
  assert.ok(!(await has(VB))); assert.ok(await has(VA));
});
