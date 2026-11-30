// «?» — вопрос, идея или ошибка (server/feedback.js): пересылка в общую сводку, метка, адрес страницы, ограничение частоты.
const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.SITE_AUTH_URL = process.env.SITE_AUTH_URL || 'http://127.0.0.1:9/api/seva';
const feedback = require('../server/feedback');

const ctx = { who: 'Майя', ip: '10.0.0.1', origin: 'https://dialogue.cards', ua: 'test' };

test('пустое сообщение не уходит', async () => {
  feedback._reset();
  let sent = 0;
  const r = await feedback.submit({ text: '   ' }, ctx, async () => { sent++; return { ok: true }; });
  assert.equal(r.error, 'text_required'); assert.equal(sent, 0);
});

test('метка приложения и вида, имя, адрес только своего входа', async () => {
  feedback._reset();
  let body;
  const r = await feedback.submit({ kind: 'idea', text: 'Хочу тёмную тему', contact: '@maya', url: 'https://evil.example/x' }, ctx, async (b) => { body = b; return { ok: true }; });
  assert.deepEqual(r, { ok: true });
  assert.equal(body.action, 'bug_report');
  assert.equal(body.text, '[Идея · приложение «Dialogue Cards»] Хочу тёмную тему');
  assert.equal(body.name, 'Майя'); assert.equal(body.contact, '@maya');
  assert.equal(body.url, 'https://dialogue.cards/'); // чужой адрес заменён адресом входа
  const r2 = await feedback.submit({ kind: '??', text: 'x', url: 'https://dialogue.cards/team/1' }, { ...ctx, ip: '10.0.0.2', who: '' }, async (b) => { body = b; return { ok: true }; });
  assert.ok(r2.ok); assert.ok(body.text.startsWith('[Ошибка · ')); assert.equal(body.url, 'https://dialogue.cards/team/1'); assert.equal(body.name, 'гость');
});

test('не больше 5 сообщений за 10 минут с одного адреса', async () => {
  feedback._reset();
  const ok = async () => ({ ok: true });
  for (let i = 0; i < 5; i++) assert.ok((await feedback.submit({ text: 'm' + i }, ctx, ok)).ok);
  const r = await feedback.submit({ text: 'ещё' }, ctx, ok);
  assert.equal(r.error, 'rate_limited'); assert.equal(r.status, 429);
  assert.ok((await feedback.submit({ text: 'другой адрес' }, { ...ctx, ip: '10.0.0.9' }, ok)).ok);
});

test('сайт не ответил — ошибка, а не «отправлено»', async () => {
  feedback._reset();
  const r = await feedback.submit({ text: 'x' }, ctx, async () => { throw new Error('down'); });
  assert.equal(r.error, 'feedback_unreachable');
  const r2 = await feedback.submit({ text: 'y' }, { ...ctx, ip: '10.0.0.3' }, async () => ({ error: 'rate_limited' }));
  assert.equal(r2.error, 'rate_limited');
});
