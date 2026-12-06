// «Карты с историями» (05.12.2026): публикация, дубли, история создания и статусы карты, общая проверка кураторами,
// скрытие/предупреждение/жалобы, права через API, счётчики, агрегированные уведомления. Своя папка данных.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-st-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password-long-enough';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const db = require('../server/db');
const config = require('../server/config');

let server; let base; let origin;
const criteriaRead = new Set();
async function readCriteria(cookie) {
  if (criteriaRead.has(cookie)) return; criteriaRead.add(cookie);
  const { sections } = await (await fetch(base + '/api/author/criteria')).json();
  for (const s of sections) await fetch(base + '/api/author/criteria/' + s.key, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin }, body: JSON.stringify({ read: true }) });
}
async function call(method, url, body, { cookie, form, visitor } = {}) {
  if (method === 'POST' && url === '/api/artist/works' && cookie) await readCriteria(cookie);
  const headers = { Origin: origin };
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  if (visitor) headers['X-DC-Visitor'] = visitor;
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
let owner; let artist; let ann; let bob; let c1; let c2; let seedCode; let seedCode2;
const list = async () => (await call('GET', '/api/stories')).json.cards;
const page = async (code, who) => (await call('GET', '/api/stories/' + code, null, { cookie: who && who.cookie })).json;
const post = (who, body) => call('POST', '/api/stories', body, { cookie: who.cookie });
const mod = (who, id, action, body = {}) => call('POST', `/api/curation/stories/${id}/${action}`, body, { cookie: who.cookie });
const queue = async (who, tab = 'new', filter = '') => (await call('GET', `/api/curation/stories?tab=${tab}${filter ? '&filter=' + filter : ''}`, null, { cookie: who.cookie })).json;
const bellOf = async (who) => (await call('GET', '/api/bell', null, { cookie: who.cookie })).json.items;

before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`; origin = base;
  const o = await call('POST', '/api/auth/owner', { password: 'test-password-long-enough' }); owner = { cookie: o.cookie, user: o.json.user };
  artist = await login('artist@example.org', 'Художница'); ann = await login('ann@example.org', 'Анна'); bob = await login('bob@example.org', 'Борис');
  c1 = await login('c1@example.org', 'Куратор 1'); c2 = await login('c2@example.org', 'Куратор 2');
  for (const u of [c1, c2]) await call('POST', `/api/admin/users/${u.user.id}/roles`, { role: 'curator', grant: true }, { cookie: owner.cookie });
  const cards = (await call('GET', '/api/cards')).json.cards.filter((c) => !c.isDemo);
  seedCode = cards[0].code; seedCode2 = cards[1].code;
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('пустой раздел; пустой текст не публикуется; первая история добавляет карту, вторая — к той же карте; дубли не создаются', async () => {
  assert.deepEqual(await list(), []);
  assert.equal((await post(ann, { code: seedCode, text: '   \n ' })).json.error, 'story_empty');
  assert.deepEqual(await list(), [], 'пустой текст не делает карту видимой');
  assert.equal((await call('POST', '/api/stories', { code: seedCode, text: 'x' })).status, 401, 'публикация — после входа');
  const r1 = await post(ann, { code: seedCode, text: 'Мне это напомнило детство', clientId: 'ann-1' });
  assert.equal(r1.status, 201);
  // повтор того же запроса (повторное нажатие, обрыв сети) — та же история
  const [a, b] = await Promise.all([post(ann, { code: seedCode, text: 'Мне это напомнило детство', clientId: 'ann-1' }), post(ann, { code: seedCode, text: 'Мне это напомнило детство', clientId: 'ann-1' })]);
  assert.equal(a.json.id, r1.json.id); assert.equal(b.json.id, r1.json.id);
  await post(bob, { code: seedCode, text: 'А я вижу дорогу домой', clientId: 'bob-1' });
  const l = await list();
  assert.equal(l.length, 1, 'карта в списке один раз'); assert.equal(l[0].code, seedCode); assert.equal(l[0].count, 2);
  const p = await page(seedCode);
  assert.equal(p.stories.length, 2); assert.equal(p.stories[0].author, 'Анна');
  // история видна сразу и одновременно в «Новых» у кураторов
  const q = await queue(c1);
  assert.equal(q.items.length, 2); assert.equal(q.counts.new, 2);
  // обычный участник очередь не видит
  assert.equal((await call('GET', '/api/curation/stories', null, { cookie: ann.cookie })).status, 403);
});

test('агрегированные уведомления кураторам: одно на непустую очередь, не на каждую историю', async () => {
  const items = (await bellOf(c1)).filter((n) => n.kind === 'curator_stories');
  assert.equal(items.length, 1, 'одно уведомление при двух историях');
  await post(ann, { code: seedCode2, text: 'Ещё одна', clientId: 'ann-2' });
  assert.equal((await bellOf(c1)).filter((n) => n.kind === 'curator_stories').length, 1, 'третья история не добавляет уведомление');
});

test('проверка одним куратором обновляет общую очередь; одновременные действия не дублируют; устаревший экран не затирает правку', async () => {
  const q = await queue(c1);
  const s = q.items.find((x) => x.author === 'Анна' && x.code === seedCode);
  const [x, y] = await Promise.all([mod(c1, s.id, 'check', { rev: s.rev }), mod(c2, s.id, 'check', { rev: s.rev })]);
  assert.equal([x.json.already, y.json.already].filter(Boolean).length, 1, 'вторая отметка — «уже проверено»');
  assert.ok(!(await queue(c2)).items.some((i) => i.id === s.id), 'у второго куратора её нет в «Новых»');
  const arch = await queue(c2, 'checked');
  const a = arch.items.find((i) => i.id === s.id); assert.ok(a.checkedBy && a.checkedAt);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM story_mod_log WHERE story_id = ? AND action = 'check'").get(s.id).n, 1);
  // правка автора после открытия экрана: отметка «Проверено» со старой версией не проходит
  const bs = (await queue(c1)).items.find((i) => i.author === 'Борис');
  await call('PATCH', '/api/stories/' + bs.id, { text: 'А я вижу дорогу домой и огни' }, { cookie: bob.cookie });
  assert.equal((await mod(c1, bs.id, 'check', { rev: bs.rev })).status, 409);
});

test('существенная правка проверенной истории — снова в «Новых»; правка пробелов — нет; чужую историю менять нельзя', async () => {
  const s = (await queue(c1, 'checked')).items.find((i) => i.author === 'Анна');
  assert.equal((await call('PATCH', '/api/stories/' + s.id, { text: 'Мне  это напомнило детство ' }, { cookie: ann.cookie })).json.recheck, false);
  assert.ok(!(await queue(c1)).items.some((i) => i.id === s.id), 'правка пробелов не сбрасывает проверку');
  assert.equal((await call('PATCH', '/api/stories/' + s.id, { text: 'Совсем другой текст' }, { cookie: bob.cookie })).status, 404, 'чужую — нельзя');
  assert.equal((await call('DELETE', '/api/stories/' + s.id, null, { cookie: bob.cookie })).status, 404);
  assert.equal((await mod(ann, s.id, 'hide', { reason: 'x' })).status, 403, 'участник не модерирует');
  const r = await call('PATCH', '/api/stories/' + s.id, { text: 'Мне это напомнило детство и море' }, { cookie: ann.cookie });
  assert.equal(r.json.recheck, true);
  assert.ok((await queue(c1)).items.some((i) => i.id === s.id), 'снова в «Новых»');
});

test('скрытие с причиной и журналом; правка скрытой не открывает её; восстановление; последняя история убирает карту из списка', async () => {
  const s = (await queue(c1)).items.find((i) => i.code === seedCode2);
  assert.equal((await mod(c1, s.id, 'hide', {})).json.error, 'reason_required');
  assert.equal((await mod(c1, s.id, 'hide', { reason: 'Личные данные' })).status, 200);
  assert.ok(!(await list()).some((c) => c.code === seedCode2), 'карта ушла из списка: публичных историй нет');
  assert.equal((await call('GET', '/api/cards')).json.cards.some((c) => c.code === seedCode2), true, 'в галерее карта осталась');
  assert.equal((await page(seedCode2)).stories.length, 0, 'посторонний не видит скрытую');
  assert.equal((await page(seedCode2, ann)).ownHidden.length, 1, 'автор видит свою с пометкой');
  await call('PATCH', '/api/stories/' + s.id, { text: 'Исправила текст' }, { cookie: ann.cookie });
  assert.equal((await page(seedCode2)).stories.length, 0, 'правка не возвращает скрытую в публичный доступ');
  const hid = (await queue(c2, 'checked', 'hidden')).items.find((i) => i.id === s.id);
  assert.equal(hid.hiddenReason, 'Личные данные'); assert.equal(hid.hiddenBy, 'Куратор 1');
  assert.equal((await mod(c2, s.id, 'restore')).status, 200);
  assert.equal((await page(seedCode2)).stories.length, 1);
  const log = (await call('GET', `/api/curation/stories/${s.id}/log`, null, { cookie: c1.cookie })).json.log.map((l) => l.action);
  assert.deepEqual(log, ['hide', 'restore']);
  // удаление автором последней истории — карта уходит из списка, журнал остаётся
  await call('DELETE', '/api/stories/' + s.id, null, { cookie: ann.cookie });
  assert.ok(!(await list()).some((c) => c.code === seedCode2));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM story_mod_log WHERE story_id = ?').get(s.id).n, 2, 'аудит не стёрт');
});

test('предупреждение независимо от скрытия, приходит один раз; жалобы: группировка, без автоскрытия, закрытие без скрытия', async () => {
  const s = (await page(seedCode)).stories.find((x) => x.author === 'Борис');
  const [w1, w2] = await Promise.all([mod(c1, s.id, 'warn', { reason: 'Уберите имя соседа', key: 'k1' }), mod(c1, s.id, 'warn', { reason: 'Уберите имя соседа', key: 'k1' })]);
  assert.equal([w1.json.already, w2.json.already].filter(Boolean).length, 1, 'повтор действия не дублирует');
  const warns = (await bellOf(bob)).filter((n) => n.kind === 'story_warning');
  assert.equal(warns.length, 1); assert.match(warns[0].title, /карте №/); assert.equal(warns[0].body, 'Уберите имя соседа');
  assert.equal((await page(seedCode)).stories.length, 2, 'предупреждение не скрывает текст');
  // проверим историю, затем жалобы — всё равно попадают во «Жалобы»
  const cur = (await queue(c1)).items.find((i) => i.id === s.id); await mod(c1, s.id, 'check', { rev: cur.rev });
  await call('POST', `/api/stories/${s.id}/complaints`, { reason: 'грубо' }, { cookie: ann.cookie });
  await call('POST', `/api/stories/${s.id}/complaints`, { reason: 'грубо' }, { cookie: ann.cookie }); // повтор того же человека
  await call('POST', `/api/stories/${s.id}/complaints`, { reason: 'неприятно' }, { visitor: 'visitor-aaaaaaaaaaaaaaaa' });
  const c = await queue(c2, 'complaints');
  assert.equal(c.items.length, 1, 'жалобы на один текст — одной карточкой'); assert.equal(c.items[0].complaints.length, 2);
  assert.equal((await page(seedCode)).stories.length, 2, 'жалоба не скрывает');
  assert.equal(c.counts.complaints, 1);
  // проверка в «Новых» не закрывает жалобы; закрытие без скрытия
  assert.equal((await mod(c2, s.id, 'close_complaints', { reason: 'нарушения нет' })).status, 200);
  assert.equal((await queue(c2, 'complaints')).items.length, 0);
  assert.equal((await page(seedCode)).stories.length, 2);
  const cb = (await bellOf(c1)).filter((n) => n.kind === 'curator_story_complaints'); assert.equal(cb.length, 1);
});

test('история создания: только автор карты; в подаче не видна до публикации; после — один раз и первой; обычный текст автора — отметка', async () => {
  // обычный участник не может выдать свой текст за историю создания
  assert.equal((await post(ann, { code: seedCode, text: 'Я это нарисовала', creation: true })).status, 403);
  // подача с историей создания
  const f = new FormData();
  f.append('termsAccepted', 'true'); f.append('termsVersion', config.termsVersion);
  f.append('images', new Blob([await png('#3a7')], { type: 'image/png' }), 'a.png'); f.append('stories', 'Эту карту я придумала в поезде');
  const sub = await call('POST', '/api/artist/works', null, { cookie: artist.cookie, form: f });
  assert.equal(sub.status, 201); const wid = sub.json.ids[0];
  assert.equal((await call('GET', `/api/artist/works/${wid}/story`, null, { cookie: artist.cookie })).json.pending, 'Эту карту я придумала в поезде');
  assert.equal((await call('GET', `/api/artist/works/${wid}/story`, null, { cookie: ann.cookie })).status, 404, 'чужая работа — нет');
  // возврат на доработку — история не публикуется
  await call('POST', `/api/curation/works/${wid}/decide`, { action: 'return', reasons: [4] }, { cookie: c1.cookie });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stories WHERE source_work_id = ?').get(wid).n, 0);
  const f2 = new FormData(); f2.append('image', new Blob([await png('#3a8')], { type: 'image/png' }), 'b.png');
  await call('POST', `/api/artist/works/${wid}/versions`, null, { cookie: artist.cookie, form: f2 });
  await call('POST', `/api/curation/works/${wid}/decide`, { action: 'approve' }, { cookie: c1.cookie });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stories WHERE source_work_id = ?').get(wid).n, 0, 'рекомендация — ещё не публикация');
  const pub = await call('POST', `/api/admin/works/${wid}/decide`, { action: 'publish' }, { cookie: owner.cookie });
  assert.equal(pub.status, 200, JSON.stringify(pub.json)); const code = pub.json.cardCode;
  const require2 = require('../server/stories');
  require2.publishFromWork(wid, db.prepare('SELECT id FROM cards WHERE code = ?').get(code).id); // повтор перехода — без дубля
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stories WHERE source_work_id = ?').get(wid).n, 1);
  // участник пишет раньше по времени? нет — после; затем автор пишет обычную историю
  await post(ann, { code, text: 'Похоже на мой первый поезд', clientId: 'ann-3' });
  await post(artist, { code, text: 'А ещё я вспоминаю бабушку', clientId: 'art-1' });
  const p = await page(code);
  // «От автора» — отдельно от ленты участников (06.12.2026); обычная история автора карты — в ленте участников
  assert.equal(p.authorStory.creation, true); assert.equal(p.authorStory.text, 'Эту карту я придумала в поезде');
  assert.ok(!p.stories.some((x) => x.creation), 'текст «От автора» не дублируется в общей ленте');
  const own = p.stories.find((x) => x.text === 'А ещё я вспоминаю бабушку');
  assert.equal(own.creation, false); assert.equal(own.byCardAuthor, true);
  assert.equal((await post(artist, { code, text: 'Вторая история создания', creation: true })).json.error, 'creation_exists');
});

test('история создания позже: автор добавляет к опубликованной карте; правка и удаление своей', async () => {
  // карта художницы без истории создания
  const f = new FormData(); f.append('termsAccepted', 'true'); f.append('termsVersion', config.termsVersion);
  f.append('images', new Blob([await png('#5a2')], { type: 'image/png' }), 'c.png');
  const wid = (await call('POST', '/api/artist/works', null, { cookie: artist.cookie, form: f })).json.ids[0];
  await call('POST', `/api/curation/works/${wid}/decide`, { action: 'approve' }, { cookie: c1.cookie });
  const code = (await call('POST', `/api/admin/works/${wid}/decide`, { action: 'publish' }, { cookie: owner.cookie })).json.cardCode;
  assert.ok(!(await list()).some((c) => c.code === code), 'без историй карты в разделе нет');
  assert.equal((await page(code, artist)).canCreation, true);
  assert.equal((await call('PUT', `/api/artist/works/${wid}/story`, { text: 'Как появилась эта карта' }, { cookie: artist.cookie })).status, 200);
  const p = await page(code); assert.equal(p.authorStory.creation, true); assert.equal(p.stories.length, 0);
  assert.equal((await call('PUT', `/api/artist/works/${wid}/story`, { text: 'Как появилась эта карта — иначе' }, { cookie: artist.cookie })).status, 200);
  assert.equal((await page(code)).authorStory.text, 'Как появилась эта карта — иначе');
  await call('PUT', `/api/artist/works/${wid}/story`, { text: '' }, { cookie: artist.cookie });
  assert.ok(!(await list()).some((c) => c.code === code), 'удалила — карта ушла из раздела');
});

test('неопубликованная карта и прямые ссылки: ничего не раскрывается', async () => {
  assert.equal((await call('GET', '/api/stories/DC-9999')).status, 404);
  assert.equal((await post(ann, { code: 'DC-9999', text: 'x' })).status, 404);
  assert.equal((await call('GET', '/api/curation/stories/1/log', null, { cookie: ann.cookie })).status, 403);
  assert.equal((await call('GET', '/api/stories/abc')).status, 404);
});

test('«От автора» и истории участников (06.12.2026): вкладки, фильтр раздела, права, предложение автору', async () => {
  // карта художницы без текста «От автора» → после публикации одно предложение в колокольчике
  const f = new FormData(); f.append('termsAccepted', 'true'); f.append('termsVersion', config.termsVersion);
  f.append('images', new Blob([await png('#2a5')], { type: 'image/png' }), 'd.png');
  const wid = (await call('POST', '/api/artist/works', null, { cookie: artist.cookie, form: f })).json.ids[0];
  await call('POST', `/api/curation/works/${wid}/decide`, { action: 'approve' }, { cookie: c1.cookie });
  const code = (await call('POST', `/api/admin/works/${wid}/decide`, { action: 'publish' }, { cookie: owner.cookie })).json.cardCode;
  const cardId = db.prepare('SELECT id FROM cards WHERE code = ?').get(code).id;
  require('../server/stories').publishFromWork(wid, cardId); // повторный переход — без второго предложения
  const offers = db.prepare("SELECT * FROM notifications WHERE kind = 'author_text_offer' AND user_id = ?").all(artist.user.id).filter((n) => n.dedupe === `author-offer:${cardId}`);
  assert.equal(offers.length, 1, 'одно предложение поделиться рассказом'); assert.equal(offers[0].url, `/artist/works/${wid}`);
  // пустая вкладка «От автора»: у постороннего нет права, у автора — есть
  const p0 = await page(code, ann); assert.equal(p0.authorStory, null); assert.equal(p0.canCreation, false);
  assert.equal((await page(code, artist)).canCreation, true);
  // посторонний не может написать «От автора» ни прямым запросом, ни через работу
  assert.equal((await post(ann, { code, text: 'Я тоже автор', creation: true })).status, 403);
  assert.equal((await call('PUT', `/api/artist/works/${wid}/story`, { text: 'чужое' }, { cookie: ann.cookie })).status, 404);
  // участник пишет историю, автор — рассказ и обычную историю
  await post(ann, { code, text: 'Мне это напомнило детство', clientId: 'ann-tab-1' });
  assert.equal((await post(artist, { code, text: 'Образ пришёл на прогулке', creation: true, clientId: 'art-tab-1' })).status, 201);
  await post(artist, { code, text: 'И ещё одно воспоминание', clientId: 'art-tab-2' });
  // новые истории участников не скрывают авторский рассказ
  for (let i = 0; i < 3; i++) await post(ann, { code, text: 'Ещё история ' + i, clientId: 'ann-tab-x' + i });
  const p = await page(code, ann);
  assert.equal(p.authorStory.text, 'Образ пришёл на прогулке'); assert.equal(p.stories.length, 5);
  assert.ok(p.stories.every((s) => !s.creation)); assert.ok(p.stories.some((s) => s.byCardAuthor && !s.creation), 'обычная история автора — среди участников');
  // посторонний не может изменить рассказ автора
  assert.equal((await call('PATCH', `/api/stories/${p.authorStory.id}`, { text: 'подмена' }, { cookie: ann.cookie })).status, 404);
  assert.equal((await call('DELETE', `/api/stories/${p.authorStory.id}`, null, { cookie: ann.cookie })).status, 404);
  assert.equal((await page(code)).authorStory.text, 'Образ пришёл на прогулке');
  // автор правит свой рассказ
  assert.equal((await call('PATCH', `/api/stories/${p.authorStory.id}`, { text: 'Образ пришёл на прогулке у реки' }, { cookie: artist.cookie })).status, 200);
  // раздел: счётчики по типам, фильтры и лента с типом и рассказчиком
  const all = (await call('GET', '/api/stories')).json;
  const c = all.cards.find((x) => x.code === code); assert.equal(c.count, 6); assert.equal(c.authorCount, 1); assert.equal(c.participantCount, 5);
  const fa = (await call('GET', '/api/stories?kind=author')).json; assert.ok(fa.items.length >= 1 && fa.items.every((x) => x.creation));
  const it = fa.items.find((x) => x.code === code); assert.equal(it.author, 'Художница'); assert.match(it.excerpt, /у реки/);
  const fp = (await call('GET', '/api/stories?kind=participants')).json; assert.ok(fp.items.every((x) => !x.creation));
  assert.ok(fp.items.some((x) => x.code === code && x.byCardAuthor), 'история автора карты — в участниках с отметкой');
  assert.equal(all.totals.author, fa.items.length); assert.equal(all.totals.participants, fp.items.length);
  // старые записи is_creation остаются рассказом «От автора»
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM stories WHERE is_creation = 1 AND deleted_at IS NULL').get().n >= 1);
});
