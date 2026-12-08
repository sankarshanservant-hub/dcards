// Требования к иллюстрации автора в браузере (03.12.2026, без минимума в пикселях — 07.12.2026) — те же правила, что на сервере
// (server/author-image.js): JPEG или PNG по содержимому, до 10 МиБ, пропорции 7 : 12 (±2 %). Другие пропорции — не ошибка:
// автор выбирает фрагмент 7 : 12 при загрузке (cropper.js). Увеличения и предупреждений о пикселях нет.
import { tt } from './util.js';

export const MAX_BYTES = 10 * 1024 * 1024;
export const RATIO = 7 / 12; export const TOL = 0.02;
// одна отправка — не больше 50 МБ (у сервера общий предел на запрос)
export const MAX_BATCH_BYTES = 50 * 1024 * 1024;
// подпись шага 3 (08.12.2026, нейтральный тон технических форм)
export const UPLOAD_HINT = () => tt('Вертикальный формат 7:12. JPEG или PNG, до 10 МБ на файл. Если пропорции другие, можно выбрать фрагмент.',
  'Vertical format 7:12. JPEG or PNG, up to 10 MB per file. If the proportions differ, you can choose a part.');

export async function kindOf(file) {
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
export const ratioOk = (w, h) => Math.abs(w / h - RATIO) / RATIO <= TOL;
export const tooLargeMessage = (n) => tt(`«${n}»: файл больше 10 МБ. Сохраните его с меньшим весом (например, в JPEG).`, `“${n}”: the file is larger than 10 MB. Save it smaller (for example, as JPEG).`);
/** → { ok, width, height, crop } (crop — пропорции не 7 : 12, нужен выбор фрагмента) или { error, message }.
 *  Вес исходника, которому нужен кадр, здесь не проверяем: после кадрирования файл может уложиться в 10 МБ — проверяется результат. */
export async function checkImageFile(file) {
  const n = file.name;
  if (!(await kindOf(file))) return { error: 'image_type', message: tt(`«${n}»: нужен файл JPEG или PNG.`, `“${n}”: a JPEG or PNG file is needed.`) };
  const s = await size(file);
  if (!s) return { error: 'image_type', message: tt(`«${n}»: не получилось открыть изображение.`, `“${n}”: the image could not be opened.`) };
  const crop = !ratioOk(s.w, s.h);
  if (!crop && file.size > MAX_BYTES) return { error: 'image_too_large', message: tooLargeMessage(n) };
  return { ok: true, width: s.w, height: s.h, crop };
}

/**
 * Файл с типом по содержимому (08.12.2026). Браузер подписывает файл типом по имени и настройкам системы: «image/pjpeg»,
 * «image/x-png», пустой у файла без расширения. Форма проверяет файл по содержимому и пропускала такой файл, а сервер отказывал
 * при каждой попытке отправки. В отправку уходит копия с верным типом и расширением.
 */
export async function withKindType(file) {
  const k = await kindOf(file); if (!k) return file;
  const type = k === 'png' ? 'image/png' : 'image/jpeg';
  if (file.type === type) return file;
  const base = String(file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
  return new File([file], `${base}.${k === 'png' ? 'png' : 'jpg'}`, { type, lastModified: file.lastModified || Date.now() });
}
