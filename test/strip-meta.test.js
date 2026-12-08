'use strict';
// Исходники работ без личных данных (08.12.2026): место съёмки, устройство, имя владельца, XMP, комментарии убираются,
// изображение — байт в байт то же (без пережатия), поворот, цветовой профиль и разрешение для печати сохраняются.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-strip-'));
const { strip, cleanOriginal, cleanStored } = require('../server/strip-meta');

const SECRET = 'SecretPhone-XY12';
const exif = { IFD0: { Make: SECRET, Model: SECRET, Artist: 'Owner Name', Copyright: 'Owner Name' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '55/1 45/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '37/1 37/1 0/1' } };
const xmp = `<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>${SECRET}</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

const base = () => sharp({ create: { width: 210, height: 360, channels: 3, background: '#3a6' } })
  .composite([{ input: { create: { width: 70, height: 90, channels: 3, background: '#c42' } }, left: 20, top: 30 }]);

// IFD0 исходника без «Exif\0\0»: какие теги остались
function ifd0Tags(exifBuf) {
  const t = exifBuf.subarray(exifBuf.subarray(0, 6).toString('latin1') === 'Exif\0\0' ? 6 : 0); const le = t[0] === 0x49;
  const r16 = (o) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o)); const r32 = (o) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const ifd = r32(4); const n = r16(ifd); return Array.from({ length: n }, (_, i) => r16(ifd + 2 + i * 12));
}
const raw = async (buf) => sharp(buf).raw().toBuffer();

for (const progressive of [false, true]) {
  test(`JPEG${progressive ? ' (прогрессивный)' : ''}: место съёмки и устройство убраны, изображение то же, поворот и профиль на месте`, async () => {
    const src = await base().withExif(exif).withXmp(xmp).withMetadata({ orientation: 6, density: 300 }).withIccProfile('p3')
      .jpeg({ quality: 90, progressive }).toBuffer();
    const tail = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0x00, 0x12]), Buffer.from(SECRET + ' tail'), Buffer.from([0xff, 0xd9])]);
    const withTail = Buffer.concat([src, tail]); // как вторая картинка MPF / карта глубины после конца основного изображения
    const before = await sharp(withTail).metadata();
    assert.ok(withTail.includes(SECRET) && before.exif && before.xmp && ifd0Tags(before.exif).includes(0x8825), 'в исходнике есть личные данные и место съёмки');
    const out = strip(withTail);
    assert.ok(out && out.length < withTail.length);
    assert.ok(!out.includes(SECRET), 'ни устройства, ни XMP, ни дописанного хвоста');
    assert.ok(!out.includes('Owner Name'));
    const m = await sharp(out).metadata();
    assert.equal(m.orientation, 6, 'поворот сохранён'); assert.ok(m.icc, 'цветовой профиль сохранён'); assert.equal(m.density, 300, 'разрешение для печати');
    assert.equal(m.xmp, undefined); assert.ok(!ifd0Tags(m.exif).includes(0x8825), 'нет ссылки на блок GPS');
    assert.deepEqual(ifd0Tags(m.exif).sort(), [0x0112, 0x011a, 0x011b, 0x0128]);
    assert.ok((await raw(out)).equals(await raw(src)), 'пиксели совпадают — без пережатия');
    assert.equal(m.width, before.width); assert.equal(m.height, before.height);
    const r = await cleanOriginal(withTail); assert.equal(r.mode, 'lossless'); assert.ok(r.buffer.equals(out));
    assert.ok(strip(out).equals(out), 'повторная очистка ничего не меняет');
  });
}

test('JPEG без поворота и метаданных проходит без изменений по содержанию', async () => {
  const src = await base().jpeg().toBuffer();
  const out = strip(src); assert.ok((await raw(out)).equals(await raw(src)));
  assert.equal((await sharp(out).metadata()).exif, undefined);
});

test('PNG: текстовые блоки и EXIF убраны, прозрачность, профиль и пиксели на месте', async () => {
  const src = await sharp({ create: { width: 140, height: 240, channels: 4, background: { r: 10, g: 120, b: 200, alpha: 0.5 } } })
    .withExif(exif).withXmp(xmp).withMetadata({ density: 300 }).withIccProfile('p3').png().toBuffer();
  assert.ok(src.includes(SECRET));
  const out = strip(src); assert.ok(out && !out.includes(SECRET) && !out.includes('Owner Name'));
  const m = await sharp(out).metadata();
  assert.equal(m.hasAlpha, true); assert.ok(m.icc); assert.equal(m.density, 300); assert.equal(m.xmp, undefined);
  assert.ok((await raw(out)).equals(await raw(src)));
});

test('повреждённый файл не пропускает личные данные: пересохраняется без них', async () => {
  const src = await base().withExif(exif).jpeg().toBuffer();
  // ломаем длину первого сегмента после SOI — разбор разметки невозможен, но sharp файл ещё читает? Если нет — ошибка, не утечка.
  const bad = Buffer.from(src); const i = bad.indexOf(Buffer.from('Exif\0\0', 'latin1')) - 4; bad[i + 2] = 0xff; bad[i + 3] = 0xff;
  let r; try { r = await cleanOriginal(bad); } catch { return; }
  assert.ok(!r.buffer.includes(SECRET));
});

test('уже сохранённые исходники очищаются один раз, через временный файл', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-orig-')); const a = path.join(dir, 'originals'); fs.mkdirSync(a);
  const src = await base().withExif(exif).jpeg().toBuffer(); fs.writeFileSync(path.join(a, 'x.jpg'), src);
  const clean = await base().jpeg().toBuffer(); fs.writeFileSync(path.join(a, 'y.jpg'), clean);
  const marker = path.join(dir, '.marker');
  const n = await cleanStored([a, path.join(dir, 'missing')], marker);
  assert.equal(n.files, 2); assert.equal(n.lossless, 1); assert.equal(n.failed, 0);
  assert.ok(!fs.readFileSync(path.join(a, 'x.jpg')).includes(SECRET));
  assert.deepEqual(fs.readdirSync(a).sort(), ['x.jpg', 'y.jpg'], 'временных файлов не осталось');
  assert.equal(await cleanStored([a], marker), null, 'второй запуск ничего не делает');
});

test('загрузка работы: в папке исходников — файл без личных данных, экранные копии тоже без них', async () => {
  const cards = require('../server/cards'); const config = require('../server/config');
  const src = await base().withExif(exif).withXmp(xmp).withMetadata({ orientation: 6 }).jpeg({ quality: 92 }).toBuffer();
  const img = await cards.processImage(src, 'photo.jpg', 'works');
  const saved = fs.readFileSync(path.join(config.mediaDir, 'works', 'originals', img.original));
  assert.ok(!saved.includes(SECRET) && !saved.includes('Owner Name'));
  assert.equal((await sharp(saved).metadata()).orientation, 6);
  assert.ok((await raw(saved)).equals(await raw(src)), 'исходник не пережат');
  for (const kind of ['full', 'thumb']) assert.ok(!fs.readFileSync(path.join(config.mediaDir, 'works', kind, img.full)).includes(SECRET));
});
