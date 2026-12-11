// Выбор фрагмента 7 : 12 при загрузке иллюстрации (07.12.2026; жесты без ползунка — 08.12.2026).
// Рамка карты неподвижна, изображение под ней: перетаскивание одним пальцем или мышью, масштаб — щипком двумя пальцами
// (вокруг точки между пальцами, вместе со сдвигом), колёсиком мыши (вокруг указателя) и клавишами + / −; стрелки двигают.
// Жесты работают только в области кадра (touch-action: none, жесты Safari там же гасятся) — страница не масштабируется.
// Рамка всегда заполнена: масштаб не меньше «рамка закрыта целиком», сдвиг не открывает пустых краёв.
// «Применить» — новый файл того же типа (JPEG/PNG) из выбранного фрагмента в разрешении исходника: без увеличения и без
// растягивания. Именно он уходит на сервер, поэтому кураторы и галерея видят то же, что подтвердил автор.
// Исходный файл остаётся у вызывающего — кадр можно выбрать заново («Изменить кадр»).
import { esc, tt } from './util.js';
import { lang } from './i18n.js';
import { checkImageFile, kindOf, MAX_BYTES, RATIO, ratioOk, tooLargeMessage, withKindType } from './author-image.js';

const ZMAX = 4;
// Предел холста iOS Safari — около 16,7 млн пикселей; больше — уменьшаем (только уменьшение)
const MAX_PIXELS = 16_000_000;

function loadImage(file) {
  return new Promise((res) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => res({ img, url }); img.onerror = () => { URL.revokeObjectURL(url); res(null); };
    img.src = url;
  });
}
const toBlob = (canvas, type, q) => new Promise((res) => canvas.toBlob(res, type, q));

/**
 * Окно выбора фрагмента. → Promise:
 *   { file, rect }  — подтверждённый кадр (rect — в пикселях исходника, чтобы открыть окно с тем же кадром);
 *   { another: File } — автор выбрал другой файл прямо в окне;
 *   null — «Отмена».
 */
// пропорции исходника словами (11.12.2026): «4 : 3», «16 : 9»; если простой пары нет — «1,33 : 1»
function ratioLabel(w, h) {
  for (let b = 1; b <= 20; b++) { const a = Math.round((w / h) * b); if (a >= 1 && a <= 40 && Math.abs(a / b - w / h) / (w / h) < 0.01) return `${a} : ${b}`; }
  return `${(w / h).toFixed(2).replace('.', lang === 'en' ? '.' : ',')} : 1`;
}
export async function openCropper(file, { rect = null } = {}) {
  const loaded = await loadImage(file);
  if (!loaded) return { error: tt(`«${file.name}»: не получилось открыть изображение.`, `“${file.name}”: the image could not be opened.`) };
  const { img, url } = loaded; const iw = img.naturalWidth; const ih = img.naturalHeight;
  const type = (await kindOf(file)) === 'png' ? 'image/png' : 'image/jpeg';
  const off = !ratioOk(iw, ih); // кадр файла, который уже 7 : 12 («Изменить кадр»), — без строки о пропорциях
  const prevFocus = document.activeElement;
  return new Promise((resolve) => {
    const dlg = document.createElement('div');
    dlg.className = 'crp'; dlg.setAttribute('role', 'dialog'); dlg.setAttribute('aria-modal', 'true'); dlg.setAttribute('aria-labelledby', 'crp-h');
    dlg.innerHTML = `<div class="crp-box">
      <h2 id="crp-h">${esc(off ? tt('У изображения другие пропорции', 'The image has other proportions') : tt('Изменить кадр', 'Change the frame'))}</h2>
      <p class="small muted crp-note">${off ? `${esc(tt(`Сейчас: ${ratioLabel(iw, ih)} (${iw} × ${ih}).`, `Now: ${ratioLabel(iw, ih)} (${iw} × ${ih}).`))} ` : ''}${esc(tt('Выберите фрагмент, чтобы в рамке остались важные детали.', 'Choose a part so the important details stay in the frame.'))}</p>
      <div class="crp-stage" tabindex="0" role="application" aria-roledescription="${esc(tt('кадрирование', 'crop area'))}" aria-label="${esc(tt('Кадр карты. Стрелки — сдвинуть, плюс и минус — масштаб.', 'Card frame. Arrow keys move, plus and minus zoom.'))}">
        <img class="crp-img" src="${url}" alt="" draggable="false"><div class="crp-frame" aria-hidden="true"></div></div>
      <p class="form-error" role="alert" data-err></p>
      <div class="crp-actions"><button class="btn yellow" type="button" data-apply>${esc(tt('Применить', 'Apply'))}</button>
        <button class="btn light" type="button" data-cancel>${esc(tt('Отмена', 'Cancel'))}</button>
        <label class="linkbtn crp-other">${esc(tt('Выбрать другой файл', 'Choose another file'))}<input type="file" accept="image/jpeg,image/png" class="sr-only" data-other></label></div>
    </div>`;
    document.body.appendChild(dlg); document.documentElement.classList.add('crp-open');
    const stage = dlg.querySelector('.crp-stage'); const im = dlg.querySelector('.crp-img'); const frame = dlg.querySelector('.crp-frame');
    const err = dlg.querySelector('[data-err]');
    let W; let H; let fx; let fy; let fw; let fh; let s0; let z = 1; let x = 0; let y = 0;
    const s = () => s0 * z;
    const layout = () => {
      W = stage.clientWidth; H = Math.round(Math.min(window.innerHeight * 0.56, 560, W * 1.5)); stage.style.height = H + 'px';
      const pad = 14; fh = H - pad * 2; fw = fh * RATIO; if (fw > W - pad * 2) { fw = W - pad * 2; fh = fw / RATIO; }
      fx = (W - fw) / 2; fy = (H - fh) / 2; s0 = Math.max(fw / iw, fh / ih);
      Object.assign(frame.style, { left: fx + 'px', top: fy + 'px', width: fw + 'px', height: fh + 'px' });
    };
    const clamp = () => {
      const sw = iw * s(); const sh = ih * s();
      x = Math.min(fx, Math.max(fx + fw - sw, x)); y = Math.min(fy, Math.max(fy + fh - sh, y));
    };
    const paint = () => { clamp(); im.style.width = iw * s() + 'px'; im.style.height = ih * s() + 'px'; im.style.transform = `translate(${x}px, ${y}px)`; stage.dataset.zoom = z.toFixed(3); };
    const zoomAt = (nz, cx, cy) => { nz = Math.min(ZMAX, Math.max(1, nz)); const px = (cx - x) / s(); const py = (cy - y) / s(); z = nz; x = cx - px * s(); y = cy - py * s(); paint(); };
    const current = () => ({ sx: (fx - x) / s(), sy: (fy - y) / s(), sw: fw / s(), sh: fh / s() });
    const setRect = (r) => { z = Math.min(ZMAX, Math.max(1, fw / r.sw / s0)); x = fx - r.sx * s(); y = fy - r.sy * s(); paint(); };
    layout();
    if (rect) setRect(rect); else { z = 1; x = fx + (fw - iw * s()) / 2; y = fy + (fh - ih * s()) / 2; paint(); }
    // перетаскивание и щипок (Pointer Events: палец, мышь, перо). Щипок: точка изображения, которая была между пальцами в начале,
    // остаётся между пальцами — масштаб вокруг неё и сдвиг двумя пальцами одновременно.
    const pts = new Map(); let pinch = null;
    const local = (p) => { const r = stage.getBoundingClientRect(); return { x: p.x - r.left, y: p.y - r.top }; };
    const startPinch = () => {
      const [a, b] = [...pts.values()]; const m = local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      pinch = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), z, px: (m.x - x) / s(), py: (m.y - y) / s() };
    };
    stage.addEventListener('pointerdown', (e) => {
      if (pts.size >= 2) return; // третий палец не участвует
      try { stage.setPointerCapture(e.pointerId); } catch { /* */ }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pts.size === 2) startPinch();
      e.preventDefault();
    });
    stage.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return;
      const nx = e.clientX; const ny = e.clientY;
      if (pts.size === 1) { x += nx - p.x; y += ny - p.y; pts.set(e.pointerId, { x: nx, y: ny }); paint(); return; }
      pts.set(e.pointerId, { x: nx, y: ny });
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); const m = local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        z = Math.min(ZMAX, Math.max(1, pinch.z * d / pinch.d)); x = m.x - pinch.px * s(); y = m.y - pinch.py * s(); paint();
      }
    });
    const up = (e) => { if (pts.delete(e.pointerId)) pinch = null; };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up); stage.addEventListener('lostpointercapture', up);
    // Safari: собственные жесты масштаба страницы внутри кадра гасятся — масштабируется только изображение
    // и во всём окне: щипок вне кадра не увеличивает страницу под окном (на iPhone — жесты Safari, в остальных — touch-action в CSS)
    for (const g of ['gesturestart', 'gesturechange', 'gestureend']) dlg.addEventListener(g, (e) => e.preventDefault(), { passive: false });
    stage.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    stage.addEventListener('wheel', (e) => { e.preventDefault(); const r = stage.getBoundingClientRect(); const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY; zoomAt(z * Math.exp(-dy * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    stage.addEventListener('keydown', (e) => {
      const k = e.key; const st = e.shiftKey ? 40 : 10;
      if (k === 'ArrowLeft') x += st; else if (k === 'ArrowRight') x -= st; else if (k === 'ArrowUp') y += st; else if (k === 'ArrowDown') y -= st;
      else if (k === '+' || k === '=' || k === 'Add') { zoomAt(z * 1.1, fx + fw / 2, fy + fh / 2); e.preventDefault(); return; } else if (k === '-' || k === '_' || k === 'Subtract') { zoomAt(z / 1.1, fx + fw / 2, fy + fh / 2); e.preventDefault(); return; } else return;
      e.preventDefault(); paint();
    });
    const onResize = () => { const r = current(); layout(); setRect(r); };
    window.addEventListener('resize', onResize);
    const close = (v) => {
      window.removeEventListener('resize', onResize); document.removeEventListener('keydown', onEsc, true);
      dlg.remove(); document.documentElement.classList.remove('crp-open'); URL.revokeObjectURL(url);
      if (prevFocus && prevFocus.focus && document.contains(prevFocus)) prevFocus.focus({ preventScroll: true });
      resolve(v);
    };
    const onEsc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); } };
    document.addEventListener('keydown', onEsc, true);
    dlg.querySelector('[data-cancel]').onclick = () => close(null);
    dlg.querySelector('[data-other]').onchange = (e) => { const f = e.target.files[0]; if (f) close({ another: f }); };
    const apply = dlg.querySelector('[data-apply]');
    apply.onclick = async () => {
      if (apply.disabled) return; apply.disabled = true; err.textContent = '';
      // фрагмент в пикселях исходника: ширина целая, высота — по 7 : 12, в пределах изображения
      const r = current();
      let sw = Math.max(1, Math.min(iw, Math.round(r.sw))); let sh = Math.round(sw / RATIO);
      if (sh > ih) { sh = ih; sw = Math.max(1, Math.round(sh * RATIO)); }
      const sx = Math.min(iw - sw, Math.max(0, Math.round(r.sx))); const sy = Math.min(ih - sh, Math.max(0, Math.round(r.sy)));
      const k = Math.min(1, Math.sqrt(MAX_PIXELS / (sw * sh)));
      const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(sw * k)); cv.height = Math.max(1, Math.round(sh * k));
      const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
      if (type === 'image/jpeg') { g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); }
      g.drawImage(img, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      let blob = await toBlob(cv, type, 0.92);
      if (blob && type === 'image/jpeg' && blob.size > MAX_BYTES) blob = await toBlob(cv, type, 0.85);
      if (!blob) { err.textContent = tt('Не получилось подготовить кадр. Попробуйте ещё раз или выберите другой файл.', 'Could not prepare the frame. Try again or choose another file.'); apply.disabled = false; return; }
      if (blob.size > MAX_BYTES) {
        err.textContent = tt('Файл кадра получился больше 10 МБ. Выберите фрагмент поменьше или сохраните изображение в JPEG и загрузите снова.', 'The cropped file is larger than 10 MB. Choose a smaller part or save the image as JPEG and upload it again.');
        apply.disabled = false; return;
      }
      const base = file.name.replace(/\.[^.]+$/, '') || 'image';
      const out = new File([blob], `${base}-7x12.${type === 'image/png' ? 'png' : 'jpg'}`, { type, lastModified: Date.now() });
      close({ file: out, rect: { sx, sy, sw, sh } });
    };
    requestAnimationFrame(() => stage.focus({ preventScroll: true }));
  });
}

/**
 * Подготовка одного файла к отправке: проверка, при других пропорциях — выбор фрагмента.
 * → { file, original, rect } (original/rect — только если кадрировали), { error: текст } или null (автор отменил).
 */
export async function prepareImage(file) {
  for (let f = file, guard = 0; f && guard < 20; guard++) {
    const c = await checkImageFile(f);
    if (c.error) return { error: c.message };
    if (!c.crop) return { file: await withKindType(f) };
    const r = await openCropper(f);
    if (!r) return null;
    if (r.error) return { error: r.error };
    if (r.another) { f = r.another; continue; }
    if (r.file.size > MAX_BYTES) return { error: tooLargeMessage(r.file.name) };
    return { file: r.file, original: f, rect: r.rect };
  }
  return null;
}

/** Повторный выбор кадра из сохранённого исходника. → как prepareImage. */
export async function recrop(original, rect) {
  const r = await openCropper(original, { rect });
  if (!r) return null;
  if (r.error) return { error: r.error };
  if (r.another) return prepareImage(r.another);
  if (r.file.size > MAX_BYTES) return { error: tooLargeMessage(r.file.name) };
  return { file: r.file, original, rect: r.rect };
}
