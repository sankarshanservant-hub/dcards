// Пульт встречи, нечётная группа (11.12.2026): по умолчанию фасилитатор участвует сам; «третьим» — фасилитатор свободен,
// лишний собеседник присоединяется к паре. Тексты для фасилитаторов (краткое руководство, «с приложением») разбираются на главы.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-odd-'));
process.env.DATA_DIR = dataDir;
const db = require('../server/db');
const live = require('../server/live');
const guideTexts = require('../server/guide-texts');
const community = require('../server/community');
after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

function session(slug) {
  const uid = Number(db.prepare("INSERT INTO users (email, name) VALUES (?, 'Ведущий')").run(`fac-${slug}@example.org`).lastInsertRowid);
  const cid = Number(db.prepare('INSERT INTO collections (slug, title) VALUES (?, ?)').run(slug, 'Подборка').lastInsertRowid);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  const { id } = live.start(cid, user);
  const s = () => db.prepare('SELECT * FROM live_sessions WHERE id = ?').get(id);
  live.setFacDevice(s(), 'fac-device-0000000001');
  for (const n of ['Анна', 'Борис', 'Вера']) assert.ok(live.join(slug, `dev-${n}-000000000001`, n).ok);
  return s;
}
const roles = (s) => db.prepare('SELECT m.is_facilitator AS fac, r.role FROM live_roles r JOIN live_members m ON m.id = r.member_id WHERE r.session_id = ? AND r.round = ?').all(s.id, s.round);

test('нечётная группа: по умолчанию фасилитатор участвует', () => {
  const s = session('odd-fac');
  assert.equal(live.panel(s()).oddMode, 'fac');
  assert.ok(live.startRound(s()).facIn);
  const r = roles(s());
  assert.equal(r.length, 4); assert.ok(r.some((x) => x.fac));
  assert.equal(r.filter((x) => x.role === 'holder').length, 2);
});

test('нечётная группа, «третьим»: фасилитатор не играет, собеседников на одного больше', () => {
  const s = session('odd-third');
  assert.deepEqual(live.setOddMode(s(), 'third'), { ok: true });
  assert.equal(live.panel(s()).oddMode, 'third');
  assert.ok(!live.startRound(s()).facIn);
  const r = roles(s());
  assert.equal(r.length, 3); assert.ok(!r.some((x) => x.fac));
  assert.equal(r.filter((x) => x.role === 'holder').length, 1);
  assert.equal(r.filter((x) => x.role === 'listener').length, 2);
  // во время раунда режим не меняется; неизвестный режим — отказ
  assert.equal(live.setOddMode(s(), 'fac').error, 'live_bad_state');
  assert.equal(live.setOddMode(s(), 'x').error, 'bad_request');
});

test('краткое руководство: главы 1–8 курса на обоих языках; «с приложением» — без открытых вопросов', () => {
  for (const lang of ['ru', 'en']) {
    const sh = guideTexts.load('short', lang);
    assert.equal(sh.lang, lang);
    for (let i = 1; i <= community.COURSE.length; i++) assert.ok(sh.chapters.find((c) => c.num === i && c.blocks.length), `short.${lang}: глава ${i}`);
    const table = sh.chapters.find((c) => c.num === 6).blocks.find((b) => b.t === 'table');
    assert.ok(table && table.rows.length >= 8);
    const wa = guideTexts.load('with-app', lang);
    assert.ok(wa.title && wa.chapters.length >= 4);
    const all = JSON.stringify(wa);
    assert.ok(!/Требует решения|\?\?/.test(all));
    assert.ok(/3–5/.test(all));
  }
  assert.equal(guideTexts.load('nope', 'ru'), null);
  assert.equal(guideTexts.load('short', 'zz').lang, 'ru');
});
