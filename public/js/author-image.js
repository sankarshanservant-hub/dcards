// Требования к иллюстрации автора в браузере (03.12.2026) — те же правила, что на сервере (server/author-image.js):
// JPEG или PNG по содержимому, до 10 МиБ, от 1050 × 1800, пропорции 7 : 12 (±2 %). Проверка до отправки — с понятным текстом.
import { tt } from './util.js';

export const MAX_BYTES = 10 * 1024 * 1024;
export const MIN_W = 1050; export const MIN_H = 1800;
const RATIO = 7 / 12; const TOL = 0.02;
// одна отправка — не больше 50 МБ (у сервера общий предел на запрос)
export const MAX_BATCH_BYTES = 50 * 1024 * 1024;
export const UPLOAD_HINT = () => tt('JPEG или PNG, вертикально, пропорции 7 : 12, от 1050 × 1800 пикселей (рекомендуем 1400 × 2400), до 10 МБ на файл.',
  'JPEG or PNG, vertical, 7 : 12 proportions, at least 1050 × 1800 pixels (1400 × 2400 recommended), up to 10 MB per file.');

async function kindOf(file) {
  const b = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  return null;
}
function size(file) {
  return new Promise((res) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res({ w: img.naturalWidth, h: img.naturalHeight }); }; // с учётом поворота по EXIF
    img.onerror = () => { URL.revokeObjectURL(url); res(null); };
    img.src = url;
  });
}
/** → { ok, width, height } или { error, message }. */
export async function checkImageFile(file) {
  const n = file.name;
  if (!(await kindOf(file))) return { error: 'image_type', message: tt(`«${n}»: нужен файл JPEG или PNG.`, `“${n}”: a JPEG or PNG file is needed.`) };
  if (file.size > MAX_BYTES) return { error: 'image_too_large', message: tt(`«${n}»: файл больше 10 МБ. Сохраните его с меньшим весом (например, в JPEG).`, `“${n}”: the file is larger than 10 MB. Save it smaller (for example, as JPEG).`) };
  const s = await size(file);
  if (!s) return { error: 'image_type', message: tt(`«${n}»: не получилось открыть изображение.`, `“${n}”: the image could not be opened.`) };
  if (s.w < MIN_W || s.h < MIN_H) return { error: 'image_too_small', message: tt(`«${n}»: ${s.w} × ${s.h} — меньше минимума 1050 × 1800 пикселей.`, `“${n}”: ${s.w} × ${s.h} is below the minimum of 1050 × 1800 pixels.`) };
  if (Math.abs(s.w / s.h - RATIO) / RATIO > TOL) return { error: 'image_ratio', message: tt(`«${n}»: ${s.w} × ${s.h} — нужна вертикальная карта в пропорциях 7 : 12 (например, 1400 × 2400). Не растягивайте рисунок — обрежьте его.`, `“${n}”: ${s.w} × ${s.h} — a vertical card in 7 : 12 proportions is needed (for example, 1400 × 2400). Do not stretch the drawing — crop it.`) };
  return { ok: true, width: s.w, height: s.h };
}
