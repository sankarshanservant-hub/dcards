// Требования к иллюстрации автора (03.12.2026, «Что отправить в онлайн-галерею»): JPEG или PNG (по содержимому файла,
// не по имени), не больше 10 МиБ, не меньше 1050 × 1800, вертикальная, пропорции 7 : 12 с небольшим допуском.
// Проверка — до обработки и сохранения; тот же список правил показывает форма до отправки (public/js/views/artist.js).
const sharp = require('sharp');

const MAX_BYTES = 10 * 1024 * 1024; // 10 485 760 байт — «10 МБ», как его показывают Finder и Проводник
const MIN_W = 1050; const MIN_H = 1800;
const RATIO = 7 / 12; const RATIO_TOL = 0.02; // ±2 %: 1400 × 2400 и 1050 × 1800 — ровно 7 : 12; подгонка на пиксель-другой проходит

/** Тип по первым байтам: только JPEG и PNG. */
function kindOf(buf) {
  if (!buf || buf.length < 8) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'png';
  return null;
}
/**
 * → { ok: true, width, height } или { error, width?, height? }.
 * error: image_type | image_too_large | image_too_small | image_ratio
 */
async function check(buf) {
  if (!kindOf(buf)) return { error: 'image_type' };
  if (buf.length > MAX_BYTES) return { error: 'image_too_large' };
  let meta;
  try { meta = await sharp(buf).metadata(); } catch { return { error: 'image_type' }; }
  if (!meta.width || !meta.height || !['jpeg', 'png'].includes(meta.format)) return { error: 'image_type' };
  // поворот по EXIF: снимок «боком» показывается так, как его видит человек
  const turned = meta.orientation >= 5 && meta.orientation <= 8;
  const width = turned ? meta.height : meta.width; const height = turned ? meta.width : meta.height;
  if (width < MIN_W || height < MIN_H) return { error: 'image_too_small', width, height };
  if (Math.abs(width / height - RATIO) / RATIO > RATIO_TOL) return { error: 'image_ratio', width, height };
  return { ok: true, width, height };
}
/** Проверить несколько файлов; первая ошибка — с именем файла (имя — только как текст для сообщения). */
async function checkAll(files) {
  const bad = [];
  for (const f of files) { const r = await check(f.buffer); if (r.error) bad.push({ name: String(f.originalname || '').slice(0, 120), ...r }); }
  return bad;
}

module.exports = { MAX_BYTES, MIN_W, MIN_H, RATIO, RATIO_TOL, kindOf, check, checkAll };
