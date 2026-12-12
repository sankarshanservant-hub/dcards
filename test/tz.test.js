// Часовой пояс встречи (UX-аудит 12.12.2026, п.5): смещение GMT — на дату и время встречи, серия — по часам организатора.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'tz.js')).href);

test('Смещение пояса — на дату встречи: Лондон и Нью-Йорк летом и зимой, Бангкок без перевода часов', async () => {
  const { tzOffsetAtLocal } = await load();
  assert.equal(tzOffsetAtLocal('Europe/London', '2027-07-15T18:30'), 'GMT+1');
  assert.equal(tzOffsetAtLocal('America/New_York', '2027-07-15T18:30'), 'GMT-4');
  assert.equal(tzOffsetAtLocal('Europe/London', '2027-01-15T18:30'), 'GMT+0');
  assert.equal(tzOffsetAtLocal('America/New_York', '2027-01-15T18:30'), 'GMT-5');
  assert.equal(tzOffsetAtLocal('Asia/Bangkok', '2027-07-15T18:30'), 'GMT+7');
  assert.equal(tzOffsetAtLocal('Asia/Bangkok', '2027-01-15T18:30'), 'GMT+7');
  assert.equal(tzOffsetAtLocal('Europe/London', ''), '', 'без даты — без смещения');
});

test('Момент встречи: 15.07.2027 18:30 по Лондону и Нью-Йорку — 00:30 и 05:30 следующего дня в Бангкоке', async () => {
  const { zonedToDate } = await load();
  const bkk = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  assert.equal(zonedToDate('2027-07-15T18:30', 'Europe/London').toISOString(), '2027-07-15T17:30:00.000Z');
  assert.equal(bkk(zonedToDate('2027-07-15T18:30', 'Europe/London')), '16/07, 00:30');
  assert.equal(bkk(zonedToDate('2027-07-15T18:30', 'America/New_York')), '16/07, 05:30');
  assert.equal(zonedToDate('2027-01-15T18:30', 'America/New_York').toISOString(), '2027-01-15T23:30:00.000Z');
});

test('Еженедельная серия через перевод часов: то же местное время организатора, момент — по каждой дате', async () => {
  const { zonedToDate, addWeeksLocal, tzOffset } = await load();
  const tz = 'America/New_York'; const first = '2027-03-06T18:30'; // перевод часов в США — 14.03.2027
  const locals = [0, 1, 2].map((i) => addWeeksLocal(first, i));
  assert.deepEqual(locals, ['2027-03-06T18:30', '2027-03-13T18:30', '2027-03-20T18:30']);
  assert.deepEqual(locals.map((l) => zonedToDate(l, tz).toISOString()), ['2027-03-06T23:30:00.000Z', '2027-03-13T23:30:00.000Z', '2027-03-20T22:30:00.000Z']);
  assert.deepEqual(locals.map((l) => tzOffset(tz, zonedToDate(l, tz))), ['GMT-5', 'GMT-5', 'GMT-4']);
  // сервер считает так же
  process.env.DATA_DIR = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'dc-tz-'));
  const { zonedToUtc } = require('../server/meetings.js');
  for (const l of locals) assert.equal(zonedToUtc(l, tz), zonedToDate(l, tz).toISOString());
  assert.equal(zonedToUtc('2027-10-30T18:30', 'Europe/London'), '2027-10-30T17:30:00.000Z');
  assert.equal(zonedToUtc('2027-11-06T18:30', 'Europe/London'), '2027-11-06T18:30:00.000Z');
});
