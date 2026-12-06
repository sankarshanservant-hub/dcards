// Онлайн «Что видишь ты?»: «Пропустить» (05.12.2026) — без пустого ответа, учитывается при раскрытии, повтор не удваивает.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-pass-'));
process.env.DATA_DIR = dataDir;
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');

let server; let base;
async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const dev = (n) => `device-${n}-pppppppppppppppp`;
const act = (code, d, action, extra = {}) => call('POST', `/api/group/${code}/act`, { deviceId: d, action, ...extra });
const st = async (code, d) => (await call('GET', `/api/group/${code}/state?device=${d}`)).json;
async function room() {
  const r = (await call('POST', '/api/group', { format: 'see', deviceId: dev('h'), name: 'Хозяйка' })).json;
  await call('POST', `/api/group/${r.code}/join`, { deviceId: dev('b'), name: 'Борис' });
  await act(r.code, dev('h'), 'start');
  return r.code;
}
before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('оба отвечают — раскрытие, пропусков нет', async () => {
  const code = await room();
  await act(code, dev('h'), 'write', { text: 'Лес' }); await act(code, dev('b'), 'write', { text: 'Море' });
  const s = await st(code, dev('b'));
  assert.equal(s.phase, 'open'); assert.equal(s.answers.length, 2); assert.equal(s.passCount, 0);
});

test('один отвечает, второй пропускает: ранний пропуск не раскрывает, раскрытие без пустой карточки', async () => {
  const code = await room();
  await act(code, dev('b'), 'pass');
  let s = await st(code, dev('b'));
  assert.equal(s.phase, 'write'); assert.equal(s.myPassed, true); assert.equal(s.answers, undefined, 'чужие ответы не раскрыты');
  assert.equal(s.ready.length, 1); assert.equal(s.passCount, 1);
  await act(code, dev('b'), 'pass'); // двойное нажатие
  assert.equal((await st(code, dev('h'))).ready.length, 1, 'повтор не учитывается дважды');
  await act(code, dev('h'), 'write', { text: 'Дорога' });
  s = await st(code, dev('h'));
  assert.equal(s.phase, 'open'); assert.deepEqual(s.answers.map((a) => a.text), ['Дорога']);
  assert.equal((await act(code, dev('h'), 'again')).status, 200, 'можно перейти к следующей карте');
  const n = await st(code, dev('b'));
  assert.equal(n.phase, 'write'); assert.equal(n.myPassed, false, 'пропуск не переносится на следующую карту');
});

test('оба пропускают — раунд завершён без ответов; ответ после пропуска снимает пропуск', async () => {
  let code = await room();
  await act(code, dev('h'), 'pass'); await act(code, dev('b'), 'pass');
  const s = await st(code, dev('h'));
  assert.equal(s.phase, 'open'); assert.deepEqual(s.answers, []);
  assert.equal((await act(code, dev('h'), 'again')).status, 200);
  code = await room();
  await act(code, dev('b'), 'pass'); await act(code, dev('b'), 'write', { text: 'Всё-таки свет' });
  const b = await st(code, dev('b'));
  assert.equal(b.myPassed, false); assert.equal(b.myText, 'Всё-таки свет'); assert.equal(b.ready.length, 1);
  assert.equal((await act(code, dev('b'), 'pass')).json.error, 'live_bad_state', 'после ответа — «Изменить», а не пропуск');
});

test('«Пропустить» есть только в «Что видишь ты?»', async () => {
  const r = (await call('POST', '/api/group', { format: 'bridge', deviceId: dev('x'), name: 'Икс' })).json;
  await act(r.code, dev('x'), 'start');
  assert.equal((await act(r.code, dev('x'), 'pass')).json.error, 'live_bad_state');
});
