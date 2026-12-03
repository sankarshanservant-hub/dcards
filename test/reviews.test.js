// Справочник причин и повторная проверка решений (03.12.2026): права, дубли, одновременные голоса, версия под голосами,
// обращение к администратору, публикация только администратором. Своя папка данных.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-rv-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password-long-enough';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');
const config = require('../server/config');

let server; let base; let origin;
// Перед первой подачей автор отмечает все разделы «Кратких критериев» (03.12.2026).
const criteriaRead = new Set();
async function readCriteria(cookie) {
  if (criteriaRead.has(cookie)) return; criteriaRead.add(cookie);
  const { sections } = await (await fetch(base + '/api/author/criteria')).json();
  for (const s of sections) await fetch(base + '/api/author/criteria/' + s.key, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin }, body: JSON.stringify({ read: true }) });
}
async function call(method, url, body, { cookie, form } = {}) {
  if (method === 'POST' && url === '/api/artist/works' && cookie) await readCriteria(cookie);
  const headers = { Origin: origin };
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* */ }
  return { status: res.status, json, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user };
}
const png = (c) => sharp({ create: { width: 1050, height: 1800, channels: 3, background: c } }).png().toBuffer();
async function form(fields, files = []) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  for (const [field, buf, name] of files) f.append(field, new Blob([buf], { type: 'image/png' }), name);
  return f;
}
let owner; let artist; let c1; let c2; let c3; let c4;
const submit = async (color) => (await call('POST', '/api/artist/works', null, { cookie: artist.cookie, form: await form({ termsAccepted: 'true', termsVersion: config.termsVersion }, [['images', await png(color), 'a.png']]) })).json.ids[0];
const decide = (u, id, body) => call('POST', `/api/curation/works/${id}/decide`, body, { cookie: u.cookie });
const detail = (u, id) => call('GET', `/api/works/${id}`, null, { cookie: u.cookie });
before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`; origin = base;
  owner = await (async () => { const o = await call('POST', '/api/auth/owner', { password: 'test-password-long-enough' }); return { cookie: o.cookie, user: o.json.user }; })();
  artist = await login('artist@example.org', 'Автор');
  c1 = await login('c1@example.org', 'Куратор 1'); c2 = await login('c2@example.org', 'Куратор 2');
  c3 = await login('c3@example.org', 'Куратор 3'); c4 = await login('c4@example.org', 'Куратор 4');
  for (const u of [c1, c2, c3, c4, artist]) await call('POST', `/api/admin/users/${u.user.id}/roles`, { role: 'curator', grant: true }, { cookie: owner.cookie });
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('справочник: 26 причин с номерами, пояснениями и якорями гайда; открыт всем', async () => {
  const r = (await call('GET', '/api/reasons')).json.reasons;
  assert.equal(r.length, 26); assert.deepEqual(r.map((x) => x.n), Array.from({ length: 26 }, (_, i) => i + 1));
  assert.equal(r[8].title, 'Скрытая деталь не добавляет смысла'); assert.equal(r[8].guide[0].anchor, 'g-2-2-hidden');
  assert.deepEqual(r[1].guide.map((g) => g.anchor), ['g-2-3', 'g-2-9']);
  assert.ok(r[1].similarity && r[2].similarity && r[12].visual);
});

test('решение с причинами: источник сходства (только http/https), автор видит причины и подробности; голосов не видит', async () => {
  const id = await submit('#a33');
  assert.equal((await decide(c1, id, { action: 'reject', reasons: [2], details: { sourceUrl: 'javascript:alert(1)' } })).json.error, 'bad_source_url');
  const up = await call('POST', `/api/works/${id}/files`, null, { cookie: c1.cookie, form: await form({}, [['images', await png('#3a3'), 's.png']]) });
  assert.equal(up.status, 201);
  assert.equal((await call('POST', `/api/works/${id}/files`, null, { cookie: c2.cookie, form: await form({}, [['images', await png('#3a3'), 's.png']]) })).status, 201);
  // чужой файл (загружен другим куратором) к решению не прикрепляется
  const r = await decide(c1, id, { action: 'reject', reasons: [2, 13], details: { sourceUrl: 'https://example.org/work', sourceFileId: up.json.files[0].id, visualNote: 'Пятна по краю' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const a = (await detail(artist, id)).json;
  assert.equal(a.status, 'rejected'); assert.ok(!a.votes, 'автору — без голосов');
  assert.deepEqual(a.lastResult.criteria.map((x) => x.number), [2, 13]);
  assert.equal(a.lastResult.details.sourceUrl, 'https://example.org/work'); assert.equal(a.lastResult.details.visualNote, 'Пятна по краю');
  assert.equal(a.lastResult.details.sourceFiles.length, 1);
  assert.equal((await call('GET', a.lastResult.details.sourceFiles[0].thumb, null, { cookie: artist.cookie })).status, 200, 'автор видит источник сходства');
  assert.equal(a.author.canRequest, true, 'после отказа можно попросить пересмотр');
  // изображение отклонённой работы хранится, пока возможен пересмотр
  assert.ok(!db.prepare('SELECT purged_at FROM work_versions WHERE work_id = ?').get(id).purged_at);
});

test('пересмотр: только после отказа или повторного возврата; один запрос при повторных нажатиях', async () => {
  const id = await submit('#33a');
  await decide(c1, id, { action: 'return', reasons: [4] });
  assert.equal((await detail(artist, id)).json.author.canRequest, false, 'первый возврат — без пересмотра');
  assert.equal((await call('POST', `/api/artist/works/${id}/review-request`, { text: 'Не согласен' }, { cookie: artist.cookie })).json.error, 'review_not_available');
  // ответ на возврат с исходниками и новая версия
  const up = await call('POST', `/api/works/${id}/files`, null, { cookie: artist.cookie, form: await form({}, [['images', await png('#999'), 'src.png']]) });
  assert.equal((await call('POST', `/api/artist/works/${id}/reply`, { text: 'Исходники прикладываю', fileIds: [up.json.files[0].id] }, { cookie: artist.cookie })).status, 200);
  const v2 = await call('POST', `/api/artist/works/${id}/versions`, null, { cookie: artist.cookie, form: await form({ note: 'поправил' }, [['image', await png('#44a'), 'b.png']]) });
  assert.equal(v2.status, 200, JSON.stringify(v2.json));
  await decide(c1, id, { action: 'return', reasons: [4, 7] });
  assert.equal((await detail(artist, id)).json.author.canRequest, true, 'повторный возврат — можно');
  const rs = await Promise.all(Array.from({ length: 5 }, () => call('POST', `/api/artist/works/${id}/review-request`, { text: 'Прошу пересмотреть' }, { cookie: artist.cookie })));
  assert.ok(rs.every((x) => x.status === 201 || x.status === 200), JSON.stringify(rs.map((x) => x.json)));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reviews WHERE work_id = ?').get(id).n, 1, 'один запрос');
  assert.equal((await detail(artist, id)).json.status, 'review');
  // в общей очереди кураторов — с пометкой
  const q = (await call('GET', '/api/curation/queue', null, { cookie: c2.cookie })).json.reviews;
  assert.ok(q.some((x) => x.work.id === id));
  // новая версия во время пересмотра не принимается
  assert.equal((await call('POST', `/api/artist/works/${id}/versions`, null, { cookie: artist.cookie, form: await form({}, [['image', await png('#4a4'), 'c.png']]) })).json.error, 'review_open');
});

test('голосование: исходный куратор и автор не голосуют, чужие — да; одновременные голоса завершают один раз', async () => {
  const id = await submit('#a3a');
  await decide(c1, id, { action: 'reject', reasons: [1] });
  const rq = await call('POST', `/api/artist/works/${id}/review-request`, { text: 'Тема не острая' }, { cookie: artist.cookie });
  const rid = rq.json.id;
  const vote = (u, body) => call('POST', `/api/curation/reviews/${rid}/vote`, body, { cookie: u.cookie });
  assert.equal((await vote(c1, { vote: 'accept' })).json.error, 'original_curator');
  assert.equal((await vote(artist, { vote: 'accept' })).json.error, 'own_work', 'автор не голосует за свою работу, даже будучи куратором');
  const plain = await login('plain@example.org', 'Участник');
  assert.equal((await vote(plain, { vote: 'accept' })).status, 403);
  assert.equal((await vote(c2, { vote: 'return' })).json.error, 'criteria_required');
  const st = (await detail(c2, id)).json.review;
  assert.equal(st.canVote, true); assert.equal(st.eligible, 3, 'кураторы 2, 3, 4');
  // автоматическое завершение выключено по умолчанию — голоса копятся, итог за администратором
  assert.equal((await vote(c2, { vote: 'accept', comment: 'хорошая' })).status, 200);
  assert.equal((await vote(c2, { vote: 'return', reasons: [7] })).status, 200, 'голос можно изменить');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM review_votes WHERE review_id = ?').get(rid).n, 1, 'один действующий голос куратора');
  assert.equal(db.prepare('SELECT status FROM reviews WHERE id = ?').get(rid).status, 'open');
  assert.equal((await vote(c2, { vote: 'accept' })).status, 200);
  // включаем автоматическое завершение: порог 2, большинство
  assert.equal((await call('PUT', '/api/admin/review-settings', { threshold: 2, auto: true }, { cookie: owner.cookie })).status, 200);
  const bellBefore = db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = 'review_result'").get(artist.user.id).n;
  const rs = await Promise.all([vote(c3, { vote: 'accept' }), vote(c4, { vote: 'accept' }), vote(c3, { vote: 'accept' })]);
  assert.ok(rs.filter((x) => x.json && x.json.finished).length === 1, 'итог — один раз: ' + JSON.stringify(rs.map((x) => x.json)));
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(rid);
  assert.equal(r.status, 'done'); assert.equal(r.outcome, 'accept');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE review_id = ? AND action = 'recommend'").get(rid).n, 1);
  await new Promise((x) => setTimeout(x, 50));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = 'review_result'").get(artist.user.id).n, bellBefore + 1, 'одно уведомление автору');
  assert.equal((await vote(c4, { vote: 'reject', reasons: [1] })).json.error, 'review_closed', 'после завершения голоса не меняют итог');
  // голоса привязаны к версии под пересмотром
  assert.ok(db.prepare('SELECT version_id FROM review_votes WHERE review_id = ?').all(rid).every((v) => v.version_id === r.version_id));
  // принято кураторами → публикует только администратор
  const w = (await detail(artist, id)).json; assert.equal(w.status, 'recommended'); assert.ok(!w.card);
  const pub = await call('POST', `/api/admin/works/${id}/decide`, { action: 'publish' }, { cookie: owner.cookie });
  assert.equal(pub.status, 200, JSON.stringify(pub.json)); assert.ok(pub.json.cardCode);
  await call('PUT', '/api/admin/review-settings', { threshold: 3, auto: false }, { cookie: owner.cookie });
});

test('нет большинства → администратору; администратор завершает с объяснением; обращение к администратору — одно, решение окончательное', async () => {
  const id = await submit('#3aa');
  await decide(c1, id, { action: 'reject', reasons: [5] });
  const rid = (await call('POST', `/api/artist/works/${id}/review-request`, { text: 'Прошу' }, { cookie: artist.cookie })).json.id;
  await call('PUT', '/api/admin/review-settings', { threshold: 2, auto: true }, { cookie: owner.cookie });
  await call('POST', `/api/curation/reviews/${rid}/vote`, { vote: 'accept' }, { cookie: c2.cookie });
  const v2 = await call('POST', `/api/curation/reviews/${rid}/vote`, { vote: 'reject', reasons: [5, 6] }, { cookie: c3.cookie });
  assert.equal(v2.json.escalated, true); assert.equal(db.prepare('SELECT status FROM reviews WHERE id = ?').get(rid).status, 'admin');
  await call('PUT', '/api/admin/review-settings', { threshold: 3, auto: false }, { cookie: owner.cookie });
  const list = (await call('GET', '/api/admin/reviews', null, { cookie: owner.cookie })).json;
  assert.ok(list.reviews.some((r) => r.id === rid && r.votes.length === 2));
  assert.equal((await call('POST', `/api/admin/reviews/${rid}/finish`, { outcome: 'reject' }, { cookie: owner.cookie })).json.error, 'explanation_required');
  const fin = await call('POST', `/api/admin/reviews/${rid}/finish`, { outcome: 'reject', explanation: 'Образ пока трудно связать с опытом' }, { cookie: owner.cookie });
  assert.equal(fin.status, 200, JSON.stringify(fin.json));
  // основания — только причины голосовавших за отказ (не смешиваются с «принять»)
  const a = (await detail(artist, id)).json;
  assert.deepEqual(a.author.review.reasons, [5, 6]); assert.equal(a.author.review.outcome, 'reject'); assert.equal(a.author.canAppeal, true);
  assert.equal(a.author.canRequest, false, 'второй пересмотр того же решения — нет');
  assert.ok(!JSON.stringify(a).includes('Куратор 2'), 'имена голосовавших автору не видны');
  const ap = await Promise.all([1, 2, 3].map(() => call('POST', `/api/artist/works/${id}/appeal`, { text: 'Не согласен с итогом' }, { cookie: artist.cookie })));
  assert.ok(ap.every((x) => x.status < 300));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM appeals WHERE work_id = ?').get(id).n, 1, 'одно обращение');
  const apId = db.prepare('SELECT id FROM appeals WHERE work_id = ?').get(id).id;
  assert.equal((await call('POST', `/api/admin/appeals/${apId}/decide`, { outcome: 'reject', explanation: 'Подтверждаю' }, { cookie: c2.cookie })).status, 403);
  const dec = await call('POST', `/api/admin/appeals/${apId}/decide`, { outcome: 'reject', reasons: [5], explanation: 'Окончательно' }, { cookie: owner.cookie });
  assert.equal(dec.status, 200, JSON.stringify(dec.json));
  const fin2 = (await detail(artist, id)).json;
  assert.equal(fin2.author.canAppeal, false); assert.equal(fin2.author.canRequest, false);
  assert.ok(db.prepare('SELECT purged_at FROM work_versions WHERE work_id = ?').get(id).purged_at, 'решение окончательное — изображение удалено');
});

test('настройки: проверка значений, предупреждение при малом числе кураторов; чужие не видят и не меняют', async () => {
  assert.equal((await call('PUT', '/api/admin/review-settings', { threshold: 0 }, { cookie: owner.cookie })).json.error, 'bad_threshold');
  assert.equal((await call('PUT', '/api/admin/review-settings', { threshold: 3 }, { cookie: c2.cookie })).status, 403);
  assert.equal((await call('GET', '/api/admin/reviews', null, { cookie: artist.cookie })).status, 403);
  await call('PUT', '/api/admin/review-settings', { threshold: 5 }, { cookie: owner.cookie });
  const l = (await call('GET', '/api/admin/reviews', null, { cookie: owner.cookie })).json;
  assert.equal(l.settings.auto, false); assert.equal(l.warning, true, `кураторов ${l.curators} — меньше порога + 1`);
  await call('PUT', '/api/admin/review-settings', { threshold: 3 }, { cookie: owner.cookie });
});
