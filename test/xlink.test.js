// 12.12.2026: личную ссылку отправителя переслали вместо приглашения — получатель попадает на форму ответа.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-xlink-'));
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
const VA = 'visitor-linkaaaaaaaaaaaa'; const VB = 'visitor-linkbbbbbbbbbbbb'; const VC = 'visitor-linkcccccccccccc';
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('обмен один на один: личная ссылка А в чужом браузере — к приглашению; ответить можно', async () => {
  const code = (await call('GET', '/api/cards')).json.cards[0].code;
  const x = (await call('POST', '/api/exchanges', { code, text: 'Мой ответ А', name: 'Аня', clientKey: 'l1' }, VA)).json;
  assert.equal((await call('GET', `/api/x/${x.secret}`, null, VA)).json.role, 'a', 'сам А — свой экран');
  const fw = (await call('GET', `/api/x/${x.secret}`, null, VB)).json;
  assert.deepEqual(fw, { redirect: x.invite }); assert.ok(!JSON.stringify(fw).includes('Мой ответ А'));
  assert.equal((await call('GET', `/api/x/${fw.redirect}`, null, VB)).json.role, 'invitee');
  const ans = await call('POST', `/api/x/${fw.redirect}/answer`, { text: 'Ответ Б', name: 'Борис', answerKey: 'lb' }, VB);
  assert.equal(ans.status, 201); assert.equal(ans.json.exchange.otherText, 'Мой ответ А');
  // после ответа третий по той же личной ссылке видит «приглашение использовано», без ответов
  const r3 = (await call('GET', `/api/x/${(await call('GET', `/api/x/${x.secret}`, null, VC)).json.redirect}`, null, VC)).json;
  assert.equal(r3.role, 'stranger'); assert.ok(!JSON.stringify(r3).includes('Ответ'));
  assert.equal((await call('GET', `/api/x/${x.secret}`, null, VA)).json.otherText, 'Ответ Б', 'А по-прежнему видит обмен');
});

test('«Нескольким людям»: личная ссылка создателя в чужом браузере — к приглашению', async () => {
  const code = (await call('GET', '/api/cards')).json.cards[1].code;
  const g = (await call('POST', '/api/exchanges', { code, text: 'Ответ создателя', name: 'Аня', clientKey: 'l2', multi: true }, VA)).json;
  assert.ok(g.group);
  assert.equal((await call('GET', `/api/x/${g.secret}`, null, VA)).json.role, 'owner');
  const fw = (await call('GET', `/api/x/${g.secret}`, null, VB)).json;
  assert.deepEqual(fw, { redirect: g.invite });
  const v = (await call('GET', `/api/x/${fw.redirect}`, null, VB)).json;
  assert.equal(v.role, 'invitee'); assert.ok(!JSON.stringify(v).includes('Ответ создателя'));
});
