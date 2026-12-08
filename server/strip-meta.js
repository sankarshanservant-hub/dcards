'use strict';
/**
 * Личные данные из исходников работ (08.12.2026, решение владельца — «вариант 2»): убираем место съёмки, устройство,
 * имя владельца, комментарии и т. п., **не трогая изображение** — данные сжатого изображения копируются байт в байт,
 * без пережатия (исходник нужен для печати).
 *
 * Остаётся только нужное для показа и печати:
 *  - JPEG: JFIF (APP0), цветовой профиль ICC (APP2 ICC_PROFILE), Adobe (APP14 — без него цвета CMYK/YCCK искажаются),
 *    из EXIF — поворот (Orientation) и разрешение для печати (X/YResolution, ResolutionUnit), остальной EXIF, XMP, IPTC
 *    (APP13), комментарии и всё, что дописано после конца изображения (вторые картинки MPF, карты глубины), — убираются;
 *  - PNG: служебные блоки изображения и цвета (IHDR, PLTE, IDAT, IEND, tRNS, gAMA, cHRM, sRGB, iCCP, cICP, mDCV, cLLI,
 *    sBIT, pHYs, bKGD); текстовые блоки, время, eXIf (кроме поворота) — убираются.
 * Другие форматы возвращаются как есть (работы авторов принимаются только JPEG и PNG — server/author-image.js).
 */
const zlib = require('zlib');

const KEEP_TAGS = new Set([0x0112, 0x011a, 0x011b, 0x0128]); // Orientation, XResolution, YResolution, ResolutionUnit

/** Читает из TIFF-заголовка EXIF нужные теги IFD0 и собирает новый минимальный TIFF (или null, если сохранять нечего). */
function minimalTiff(tiff) {
  if (tiff.length < 8) return null;
  const le = tiff[0] === 0x49 && tiff[1] === 0x49; const be = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!le && !be) return null;
  const r16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o)); const r32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  if (r16(2) !== 42) return null;
  const ifd = r32(4); if (ifd + 2 > tiff.length) return null;
  const n = r16(ifd); const kept = [];
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12; if (e + 12 > tiff.length) break;
    const tag = r16(e); const type = r16(e + 2); const count = r32(e + 4);
    if (!KEEP_TAGS.has(tag) || count !== 1) continue;
    if (type === 3) { const v = r16(e + 8); if (tag === 0x0112 && (v < 1 || v > 8)) continue; kept.push({ tag, type, v }); }
    else if (type === 5) { const off = r32(e + 8); if (off + 8 > tiff.length) continue; kept.push({ tag, type, num: r32(off), den: r32(off + 4) }); }
  }
  // поворот 1 («как есть») без разрешения сохранять незачем
  if (!kept.length || (kept.length === 1 && kept[0].tag === 0x0112 && kept[0].v === 1)) return null;
  kept.sort((a, b) => a.tag - b.tag);
  const rationals = kept.filter((k) => k.type === 5).length;
  const ifdSize = 2 + kept.length * 12 + 4; const out = Buffer.alloc(8 + ifdSize + rationals * 8);
  out.write('II', 0, 'latin1'); out.writeUInt16LE(42, 2); out.writeUInt32LE(8, 4); out.writeUInt16LE(kept.length, 8);
  let extra = 8 + ifdSize;
  kept.forEach((k, i) => {
    const e = 10 + i * 12; out.writeUInt16LE(k.tag, e); out.writeUInt16LE(k.type, e + 2); out.writeUInt32LE(1, e + 4);
    if (k.type === 3) out.writeUInt16LE(k.v, e + 8);
    else { out.writeUInt32LE(extra, e + 8); out.writeUInt32LE(k.num, extra); out.writeUInt32LE(k.den, extra + 4); extra += 8; }
  });
  out.writeUInt32LE(0, 10 + kept.length * 12); // следующего IFD нет
  return out;
}

const EXIF_HEAD = Buffer.from('Exif\0\0', 'latin1');
const ICC_HEAD = Buffer.from('ICC_PROFILE\0', 'latin1');

function segment(marker, payload) {
  const h = Buffer.alloc(4); h[0] = 0xff; h[1] = marker; h.writeUInt16BE(payload.length + 2, 2); return Buffer.concat([h, payload]);
}

function stripJpeg(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const parts = [buf.subarray(0, 2)]; let exifDone = false; let p = 2;
  while (p < buf.length) {
    if (buf[p] !== 0xff) return null; // повреждённая разметка — не трогаем файл
    let m = buf[p + 1]; let q = p + 1; while (m === 0xff && q + 1 < buf.length) { q++; m = buf[q]; } // заполняющие 0xFF
    const start = q - 1;
    if (m === 0xd9) { parts.push(buf.subarray(start, q + 1)); return Buffer.concat(parts); } // конец без данных — странно, но допустимо
    if (q + 3 > buf.length) return null;
    const len = buf.readUInt16BE(q + 1); const end = q + 1 + len; if (len < 2 || end > buf.length) return null;
    const payload = buf.subarray(q + 3, end);
    if (m === 0xda) { // SOS: дальше сжатые данные — копируем как есть до маркера конца изображения
      let s = end; let from = start;
      for (;;) {
        if (s + 1 >= buf.length) return null;
        if (buf[s] !== 0xff) { s++; continue; }
        const n = buf[s + 1];
        if (n === 0xff) { s++; continue; }
        if (n === 0x00 || (n >= 0xd0 && n <= 0xd7)) { s += 2; continue; }
        if (n === 0xd9) { parts.push(buf.subarray(from, s + 2)); return Buffer.concat(parts); } // всё после конца — отбрасываем
        // сегмент между сканами (прогрессивный JPEG: DHT, SOS, DQT…): проходим; метаданные (APPn, COM) — вырезаем
        if (s + 3 >= buf.length) return null;
        const l2 = buf.readUInt16BE(s + 2); if (l2 < 2 || s + 2 + l2 > buf.length) return null;
        if ((n >= 0xe0 && n <= 0xef) || n === 0xfe) { parts.push(buf.subarray(from, s)); from = s + 2 + l2; }
        s += 2 + l2;
      }
    }
    if (m >= 0xe0 && m <= 0xef) { // APPn
      if (m === 0xe0 || m === 0xee) parts.push(buf.subarray(start, end)); // JFIF, Adobe
      else if (m === 0xe2 && payload.subarray(0, ICC_HEAD.length).equals(ICC_HEAD)) parts.push(buf.subarray(start, end));
      else if (m === 0xe1 && !exifDone && payload.subarray(0, 6).equals(EXIF_HEAD)) {
        exifDone = true; const t = minimalTiff(payload.subarray(6)); if (t) parts.push(segment(0xe1, Buffer.concat([EXIF_HEAD, t])));
      }
    } else if (m === 0xfe) { /* комментарий — убираем */ } else parts.push(buf.subarray(start, end));
    p = end;
  }
  return null;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'cLLI', 'sBIT', 'pHYs', 'bKGD']);

function chunk(type, data) {
  const t = Buffer.from(type, 'latin1'); const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])) >>> 0);
  return Buffer.concat([len, t, data, crc]);
}

function stripPng(buf) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  const parts = [PNG_SIG]; let p = 8;
  while (p + 12 <= buf.length) {
    const len = buf.readUInt32BE(p); const type = buf.toString('latin1', p + 4, p + 8); const end = p + 12 + len;
    if (end > buf.length) return null;
    if (PNG_KEEP.has(type)) parts.push(buf.subarray(p, end));
    else if (type === 'eXIf') { const t = minimalTiff(buf.subarray(p + 8, p + 8 + len)); if (t) parts.push(chunk('eXIf', t)); }
    p = end;
    if (type === 'IEND') return Buffer.concat(parts); // всё после конца — отбрасываем
  }
  return null;
}

/** Возвращает копию файла без личных метаданных; если разобрать не удалось — null (решает вызывающий). */
function strip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 8) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return stripJpeg(buf);
  if (buf.subarray(0, 8).equals(PNG_SIG)) return stripPng(buf);
  return buf; // другой формат — без изменений
}

/**
 * Исходник для хранения: без личных данных, изображение то же. Результат проверяется: файл читается, размеры, формат
 * и поворот совпадают с присланным. Если файл не удалось разобрать (повреждённая разметка), он пересохраняется
 * с наивысшим качеством без метаданных, но с цветовым профилем — личные данные не остаются ни в каком случае.
 */
async function cleanOriginal(buf) {
  const sharp = require('sharp');
  const before = await sharp(buf).metadata();
  const out = strip(buf);
  if (out) {
    try {
      const after = await sharp(out).metadata();
      if (after.width === before.width && after.height === before.height && after.format === before.format
        && (after.orientation || 1) === (before.orientation || 1)) return { buffer: out, mode: out === buf ? 'same' : 'lossless' };
    } catch { /* ниже — запасной путь */ }
  }
  const img = sharp(buf).rotate().keepIccProfile();
  const buffer = before.format === 'png' ? await img.png().toBuffer() : await img.jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
  return { buffer, mode: 'reencoded' };
}

/**
 * Одноразовая очистка уже сохранённых исходников (папки originals карт и работ). Отметка в DATA_DIR — чтобы при каждом
 * запуске не перечитывать все файлы; прерванный проход начнётся заново (повторная очистка чистого файла ничего не меняет).
 * Файл заменяется через временный и переименование — частично записанного исходника не бывает.
 */
async function cleanStored(dirs, marker) {
  const fs = require('fs'); const path = require('path');
  if (fs.existsSync(marker)) return null;
  const n = { files: 0, lossless: 0, reencoded: 0, same: 0, failed: 0 };
  for (const dir of dirs) {
    let names = []; try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      const file = path.join(dir, name); if (name.startsWith('.') || name.endsWith('.tmp')) continue;
      try {
        if (!fs.statSync(file).isFile()) continue; n.files++;
        const buf = fs.readFileSync(file); const r = await cleanOriginal(buf);
        if (r.mode === 'same' || r.buffer.equals(buf)) { n.same++; continue; }
        const tmp = file + '.tmp'; fs.writeFileSync(tmp, r.buffer, { mode: 0o644 }); fs.renameSync(tmp, file); n[r.mode]++;
      } catch { n.failed++; }
    }
  }
  fs.writeFileSync(marker, JSON.stringify({ at: new Date().toISOString(), ...n }));
  return n;
}

module.exports = { strip, minimalTiff, cleanOriginal, cleanStored };
