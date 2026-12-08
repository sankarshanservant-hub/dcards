// «Краткие критерии для авторов», полный гайд и требования к файлу иллюстрации (03.12.2026). Своя папка данных.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const sharp = require('sharp');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-ag-'));
process.env.DATA_DIR = dataDir;
process.env.ADMIN_PASSWORD = 'test-password';
process.env.DEMO_MODE = '1';
const app = require('../server/index.js');
const config = require('../server/config');

let server; let base;
async function call(method, url, body, { cookie, form } = {}) {
  const headers = {};
  if (method !== 'GET') headers.Origin = base;
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + url, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const buf = Buffer.from(await res.arrayBuffer()); let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch { /* */ }
  return { status: res.status, json, buf, headers: res.headers, cookie: (res.headers.get('set-cookie') || '').split(';')[0] };
}
async function emailLogin(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user };
}
const img = (w, h, fmt = 'jpeg', color = '#7a9') => sharp({ create: { width: w, height: h, channels: 3, background: color } })[fmt]().toBuffer();
// шумное изображение — чтобы файл был тяжёлым (проверка предела 10 МБ)
async function heavyPng(w, h) {
  const raw = Buffer.alloc(w * h * 3); for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
}
const form = (files, extra = {}) => { const f = new FormData(); f.append('termsAccepted', 'true'); f.append('termsVersion', config.termsVersion);
  for (const [k, v] of Object.entries(extra)) f.append(k, v);
  for (const [buf, name, type] of files) f.append('images', new Blob([buf], { type: type || 'image/jpeg' }), name); return f; };
let author;
before(async () => {
  server = app.listen(0); await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  author = await emailLogin('ag-author@example.org', 'Автор');
});
after(() => { server.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

test('краткие критерии: 10 разделов, отметки в аккаунте, первая подача — после всех 10', async () => {
  const d = (await call('GET', '/api/author/criteria')).json;
  assert.equal(d.sections.length, 10); assert.equal(d.progress, null, 'гостю — без отметок');
  assert.equal(d.sections[0].title, '1. Говорящая метафора'); assert.equal(d.sections[9].title, 'Технические требования'); assert.equal(d.sections[9].key, 'send', 'ключ раздела и отметки прежние');
  assert.equal(d.sections[6].guide, 'g-2-7');
  const en = await fetch(base + '/api/author/criteria', { headers: { 'X-DC-Lang': 'en' } }).then((r) => r.json());
  assert.equal(en.sections[0].title, '1. A speaking metaphor');
  // без отметок подача не проходит
  const no = await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: form([[await img(1400, 2400), 'a.jpg']]) });
  assert.equal(no.json.error, 'criteria_required');
  for (const s of d.sections.slice(0, 9)) assert.equal((await call('PUT', `/api/author/criteria/${s.key}`, { read: true }, { cookie: author.cookie })).status, 200);
  assert.equal((await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: form([[await img(1400, 2400), 'a.jpg']]) })).json.error, 'criteria_required', '9 из 10 — мало');
  assert.equal((await call('PUT', '/api/author/criteria/nope', { read: true }, { cookie: author.cookie })).status, 404);
  assert.equal((await call('PUT', `/api/author/criteria/${d.sections[9].key}`, { read: true })).status, 401, 'отметка — только в аккаунте');
  const p = (await call('PUT', `/api/author/criteria/${d.sections[9].key}`, { read: true }, { cookie: author.cookie })).json.progress;
  assert.equal(p.allRead, true); assert.equal(p.done, true);
  // отметки видны с другого «устройства» того же аккаунта
  const again = await emailLogin('ag-author@example.org', 'Автор');
  assert.equal((await call('GET', '/api/author/criteria', null, { cookie: again.cookie })).json.progress.read.length, 10);
  const ok = await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: form([[await img(1400, 2400), 'a.jpg']]) });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  // снятая отметка не отменяет ознакомление: автор уже подавал работы
  await call('PUT', `/api/author/criteria/${d.sections[0].key}`, { read: false }, { cookie: author.cookie });
  const pr = (await call('GET', '/api/author/criteria', null, { cookie: author.cookie })).json.progress;
  assert.equal(pr.allRead, false); assert.equal(pr.done, true);
  assert.equal((await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: form([[await img(1050, 1800, 'png'), 'b.png', 'image/png']]) })).status, 201, 'вторая подача — без повторного ознакомления');
});

test('файл иллюстрации: JPEG/PNG по содержимому, до 10 МиБ, 7 : 12, без минимума в пикселях (07.12.2026)', async () => {
  const send = async (buf, name, type) => (await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: form([[buf, name, type]]) }));
  // минимума 1050 × 1800 больше нет: небольшой файл в пропорциях 7 : 12 принимается (кадр из 1086 × 1448 — 845 × 1448)
  assert.equal((await send(await img(845, 1448), 'crop.jpg')).status, 201, 'кадр 7 : 12 из 1086 × 1448 (JPEG)');
  assert.equal((await send(await img(845, 1448, 'png'), 'crop.png', 'image/png')).status, 201, 'кадр 7 : 12 из 1086 × 1448 (PNG)');
  assert.equal((await send(await img(350, 600), 'tiny.jpg')).status, 201, 'маленький, но 7 : 12');
  // пропорции по-прежнему проверяются
  assert.equal((await send(await img(1000, 1800), 'narrow.jpg')).json.error, 'image_ratio', '1000 × 1800 — уже 5 : 9, не 7 : 12');
  assert.equal((await send(await img(1086, 1448), 'raw.jpg')).json.error, 'image_ratio', 'исходник 3 : 4 без кадра — не подходит');
  assert.equal((await send(await img(1200, 1200), 'square.jpg')).json.error, 'image_ratio', 'квадрат — не подходит');
  assert.equal((await send(await img(1400, 2000), 'ratio.jpg')).json.error, 'image_ratio');
  assert.equal((await send(await img(3150, 1800), 'wide.jpg')).json.error, 'image_ratio', 'горизонтальная — не подходит');
  assert.equal((await send(await img(1412, 2400), 'near.jpg')).status, 201, 'допуск около 2 %');
  assert.equal((await send(await img(1400, 2400, 'webp'), 'x.jpg', 'image/jpeg')).json.error, 'image_type', 'тип — по содержимому, а не по имени');
  const big = await heavyPng(1750, 3000); assert.ok(big.length > 10 * 1024 * 1024, 'тестовый файл больше 10 МиБ: ' + big.length);
  assert.equal((await send(big, 'big.png', 'image/png')).json.error, 'file_too_large');
  // ровно 10 МиБ проходит
  const jpg = await img(1400, 2400); const exact = Buffer.concat([jpg, Buffer.alloc(10 * 1024 * 1024 - jpg.length)]);
  assert.equal((await send(exact, 'exact.jpg')).status, 201);
  const over = Buffer.concat([exact, Buffer.alloc(1)]);
  assert.equal((await send(over, 'over.jpg')).json.error, 'file_too_large');
});

// Сбой 08.12.2026 «иллюстрацию не удаётся отправить на рассмотрение»: форма проверяет файл по содержимому и пропускала его,
// а сервер отказывал по типу, который подписал браузер (по имени файла и настройкам системы), — при каждой повторной попытке.
test('тип файла от браузера не мешает отправке: решает содержимое (08.12.2026)', async () => {
  const send = async (files) => (await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: form(files) }));
  const jpg = await img(700, 1200); const png = await img(700, 1200, 'png');
  for (const [buf, name, type] of [[jpg, 'photo.jpg', 'image/pjpeg'], [png, 'scan.png', 'image/x-png'], [jpg, 'IMG_0001', 'application/octet-stream'], [png, 'download', ''], [jpg, 'a.jpeg', 'image/heic']]) {
    const r = await send([[buf, name, type]]);
    assert.equal(r.status, 201, `${name} (${type || 'без типа'}): ${JSON.stringify(r.json)}`);
  }
  // несколько работ одной отправкой, у одной — «чужой» тип: принимаются все, каждая — отдельной работой
  const many = await send([[jpg, 'a.jpg', 'image/jpeg'], [png, 'b', ''], [await img(1050, 1800), 'c.jpg', 'image/pjpeg']]);
  assert.equal(many.status, 201); assert.equal(many.json.ids.length, 3);
  // проверка по содержимому осталась: WebP с «правильным» типом и PDF — отказ с именем файла
  const webp = await send([[await img(700, 1200, 'webp'), 'pic.jpg', 'image/jpeg']]);
  assert.equal(webp.json.error, 'image_type'); assert.equal(webp.json.file, 'pic.jpg');
  assert.equal((await send([[Buffer.from('%PDF-1.4 x'), 'doc.pdf', 'application/pdf']])).json.error, 'bad_image_type', 'заведомо не изображение');
  assert.equal((await send([[Buffer.from('not an image at all'), 'x.png', 'image/png']])).json.error, 'image_type');
});

test('повтор отправки с тем же ключом не создаёт вторую подачу (08.12.2026)', async () => {
  const f = () => form([[Buffer.alloc(0), '', '']].slice(1), { clientKey: 'retry-08-12-a' });
  const mk = async () => { const x = f(); x.append('images', new Blob([await img(700, 1200)], { type: 'image/jpeg' }), 'r.jpg'); x.append('images', new Blob([await img(700, 1200, 'png')], { type: 'image/png' }), 'r2.png'); return x; };
  const before = (await call('GET', '/api/artist/works', null, { cookie: author.cookie })).json.works.length;
  const a = await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: await mk() });
  const b = await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: await mk() });
  assert.equal(a.status, 201); assert.deepEqual(b.json.ids, a.json.ids); assert.equal(b.json.repeated, true);
  assert.equal((await call('GET', '/api/artist/works', null, { cookie: author.cookie })).json.works.length, before + 2);
});

test('экранная версия новой работы — до 2400 по высоте, маленькие не увеличиваются', async () => {
  const s = await call('POST', '/api/artist/works', null, { cookie: author.cookie, form: form([[await img(1750, 3000), 'tall.jpg'], [await img(1050, 1800), 'min.jpg']]) });
  assert.equal(s.status, 201);
  const mine = (await call('GET', '/api/artist/works', null, { cookie: author.cookie })).json.works;
  const byId = (id) => mine.find((w) => w.id === id);
  const v1 = byId(s.json.ids[0]).versions.at(-1); const v2 = byId(s.json.ids[1]).versions.at(-1);
  const meta = async (url) => sharp((await call('GET', url, null, { cookie: author.cookie })).buf).metadata();
  const m1 = await meta(v1.full); const m2 = await meta(v2.full);
  assert.equal(m1.height, 2400); assert.equal(m1.format, 'webp');
  assert.equal(m2.height, 1800, 'без увеличения');
});

test('полный гайд: разделы с якорями, скачивание без служебных пометок, иллюстрация', async () => {
  const g = (await call('GET', '/api/author/guide')).json;
  const ids = g.blocks.filter((b) => b.id).map((b) => b.id);
  for (const id of ['g-1', 'g-2', 'g-3', 'g-2-1', 'g-2-2', 'g-2-3', 'g-2-4', 'g-2-5', 'g-2-6', 'g-2-7', 'g-2-8', 'g-2-9', 'g-2-2-hidden', 'g-2-7-text', 'g-2-8-texture', 'g-3-check', 'g-3-format', 'g-3-send', 'g-3-print']) assert.ok(ids.includes(id), id);
  assert.ok(!JSON.stringify(g).includes('ДЛЯ КЛОДА'));
  assert.equal(g.blocks.filter((b) => b.t === 'workshops').length, 2); assert.equal(g.blocks.filter((b) => b.t === 'submit').length, 1);
  assert.ok(g.blocks.some((b) => b.t === 'p' && b.text.includes('Она помогает осмыслять одну область жизни через другую')));
  assert.ok(g.blocks.some((b) => b.t === 'p' && b.text.startsWith('Растения и предметы тоже могут стать персонажами')));
  // утверждённый PDF (07.12.2026): скачивание с понятным именем; технические требования сайта сверены с ним
  const pdf = await call('GET', '/guide/authors.pdf');
  assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /attachment; filename="Dialogue_Cards_Author_Guide_RU\.pdf"/);
  assert.equal(pdf.buf.slice(0, 4).toString(), '%PDF'); assert.ok(pdf.buf.length > 100000);
  assert.ok(!JSON.stringify(g).includes('1050'), 'в полном гайде нет минимума 1050 × 1800');
  assert.equal(g.blocks.find((b) => b.id === 'g-3-format').text, 'Технические требования для онлайн-галереи');
  const d = await call('GET', '/guide/authors.docx');
  assert.equal(d.status, 200); assert.match(d.headers.get('content-disposition'), /attachment/);
  assert.ok(d.buf.length > 200000);
  // document.xml внутри zip — без служебных пометок; картинка на месте
  const zip = d.buf; let off = 0; const names = []; let docXml = '';
  while ((off = zip.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), off)) >= 0) {
    const nlen = zip.readUInt16LE(off + 26); const xlen = zip.readUInt16LE(off + 28); const csize = zip.readUInt32LE(off + 18); const method = zip.readUInt16LE(off + 8);
    const name = zip.slice(off + 30, off + 30 + nlen).toString(); names.push(name);
    const data = zip.slice(off + 30 + nlen + xlen, off + 30 + nlen + xlen + csize);
    if (name === 'word/document.xml') docXml = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    off += 30 + nlen + xlen + csize;
  }
  assert.ok(names.includes('word/media/image1.jpg'));
  assert.ok(docXml.includes('Хочу на онлайн занятие') && !docXml.includes('ДЛЯ КЛОДА'));
  const ship = await call('GET', '/guide/authors/ship.jpg'); assert.equal(ship.status, 200); assert.equal(ship.buf[0], 0xff);
});
