// «Создание открытки» (19.11.2026; 21.11.2026 — две вкладки, ручка размера, «Мои открытки», надёжное сохранение картинки).
// «Макет» — расположение иллюстрации и цвет фона; «Текст» — надпись, шрифт, начертание, размер, цвет и положение.
// Текст — свободный элемент: тап выделяет, перетаскивание пальцем, масштаб двумя пальцами или за круглую ручку; тап мимо снимает
// выделение. Рамка и ручка — отдельный слой, в картинку не попадают. Предпросмотр, «Мои открытки» и экспорт рисует одна функция.
// Открытка не меняет число «Выбрали для разговора». Без регистрации.
import { esc, tt, u, api, morph, listen, shareLink } from '../util.js';
import { loading, failed } from '../ui.js';
import { sendButton, saveImage, sendPostcardLink } from '../share.js';
import * as personal from '../personal.js';
import { FONTS, weightOf, DEFAULT_DESIGN, cleanDesign, loadFonts, loadImage, geo, drawPostcard, postcardFileName } from '../postcard-render.js';

const WEIGHTS = [['light', 'Тонкий', 'Light'], ['mid', 'Обычный', 'Regular'], ['bold', 'Жирный', 'Bold']];
const TEXT_COLORS = ['#ffffff', '#f5ecd7', '#f6c23c', '#f0a35e', '#e9775f', '#d9486b', '#b58ad6', '#7aa6e8', '#5cc0b5', '#8fbf6a', '#2f6b4f', '#1f3a8a', '#6b3f2a', '#5a5a5a', '#10142a', '#000000'];
const PAPERS = [['#ffffff', 'Белая', 'White'], ['#f4ecdc', 'Кремовая', 'Cream'], ['#f6c23c', 'Жёлтая', 'Yellow'], ['#e7d3d0', 'Пудровая', 'Powder'], ['#cfdccb', 'Шалфей', 'Sage'], ['#cfdbe8', 'Небесная', 'Sky'], ['#1b2140', 'Тёмная', 'Dark'], ['#000000', 'Чёрная', 'Black']];
const LAYOUTS = [{ key: 'full', ru: 'На всю карту', en: 'Full card' }, { key: 'frame', ru: 'В рамке', en: 'Framed' }, { key: 'poster', ru: 'Плакат', en: 'Poster' }];
const isDark = (hex) => { const n = parseInt(String(hex).slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 140; };
// ручка размера: только две головки стрелок по диагонали (вправо-вверх и влево-вниз), без стержней
const HANDLE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 3.5h3v3M6.5 12.5h-3v-3"/></svg>';
const newTok = () => { const a = new Uint8Array(18); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/**
 * Отправить открытку (26.11.2026): ссылка /pc/<…> — по ней открываются карта и послание; в превью — «Вам открытка!».
 * Меню отправки открывается сразу по нажатию (ссылка готова заранее), открытка сохраняется на сервере параллельно.
 * → { sent: способ или null, saved: true/false }
 */
async function sendShared(code, design) {
  const token = newTok();
  const saving = api('/api/postcards/shared', { method: 'POST', body: { code, design, token, clientKey: newTok() } }).then(() => true).catch(() => false);
  const sent = await sendPostcardLink(shareLink('/pc/' + token));
  return { sent, saved: await saving };
}
const sendHint = (r) => (!r.saved ? tt('Ссылка на открытку не сохранилась — проверьте соединение и отправьте ещё раз.', 'The postcard link was not saved — check the connection and send again.') : r.sent ? '' : tt('Отправка отменена. Можно попробовать ещё раз.', 'Sending was cancelled. You can try again.'));

export async function postcard(ctx, code) {
  if (!code) { ctx.navigate('/library?play=postcard', { replace: true }); return; }
  loading(ctx.main);
  let card; let saved = null;
  const pid = ctx.query.get('p');
  try {
    card = await api(`/api/cards/${encodeURIComponent(code)}`);
    if (pid) saved = ((await personal.load()).postcards || []).find((p) => p.id === pid) || null;
  } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  const img = await loadImage(card.full || card.thumb);
  await loadFonts();
  if (!ctx.alive()) return;
  if (!img) { ctx.main.innerHTML = `<div class="wrap page narrow"><p class="error-box">${esc(tt('Иллюстрация не загрузилась. Обновите страницу.', 'The illustration did not load. Reload the page.'))}</p></div>`; return; }
  const W = img.naturalWidth; const H = img.naturalHeight;
  const st = { ...DEFAULT_DESIGN, ...(saved ? cleanDesign(saved.design) : {}) };
  const ui = { tab: 'layout', overflow: false, box: null, sel: false, touched: !!saved, savedId: saved ? saved.id : null, savedMsg: '', hint: '', blob: null, blobFor: '' };
  // незаконченная открытка (аудит 28.11.2026, п. 25): смена языка, просмотр карты и возврат не сбрасывают надпись, макет и вкладку.
  // Черновик — в этой вкладке браузера, отдельно для каждой карты (и для каждой открытки из «Моих открыток»).
  const DKEY = 'dc_pc_draft'; let dkey = `${card.code}|${pid || ''}`;
  try { const d = JSON.parse(sessionStorage.getItem(DKEY) || 'null'); if (d && d.key === dkey && d.st) { Object.assign(st, cleanDesign(d.st)); ui.tab = d.tab === 'text' ? 'text' : 'layout'; ui.touched = !!d.touched || ui.touched; } } catch { /* без черновика */ }
  const keepDraft = () => { try { sessionStorage.setItem(DKEY, JSON.stringify({ key: dkey, st: cleanDesign(st), tab: ui.tab, touched: ui.touched })); } catch { /* */ } };

  function layoutDefaults() {
    const g = geo(st, W, H);
    if (st.layout === 'full') { st.color = '#ffffff'; st.bg = 'grad'; st.cy = 0.15; }
    else if (st.layout === 'frame') { st.color = isDark(st.paper) ? '#ffffff' : '#10142a'; st.bg = 'none'; st.cy = (g.band[0] + g.band[1] / 2) / g.CH; }
    else { st.color = isDark(st.paper) ? '#ffffff' : '#10142a'; st.bg = 'none'; st.cy = (g.iy / 2) / g.CH; }
    st.cx = 0.5;
  }
  const design = () => cleanDesign(st);
  const hasText = () => !!st.text.trim();

  const chip = (attr, val, cur, label) => `<button type="button" class="chip ${String(val) === String(cur) ? 'on' : ''}" ${attr}="${esc(String(val))}" aria-pressed="${String(val) === String(cur)}">${label}</button>`;
  const sample = () => (st.text.trim().split('\n')[0] || tt('Привет!', 'Hello!')).slice(0, 22);
  const swatches = (list, cur, attr, custom, label) => `<div class="pc-swatches">${list.map(([c, ru, en]) => `<button type="button" class="pc-color ${c === cur ? 'on' : ''}" ${attr}="${esc(c)}" style="--c:${esc(c)}" aria-label="${esc(ru ? tt(ru, en) : c)}" aria-pressed="${c === cur}"></button>`).join('')}
    <label class="pc-color pc-custom" title="${esc(tt('Свой цвет', 'Custom colour'))}"><input type="color" ${custom} value="${esc(cur)}" aria-label="${esc(label)}"><span aria-hidden="true">+</span></label></div>`;
  function panel() {
    if (ui.tab === 'layout') {
      return `<div class="pc-group"><b>${esc(tt('Расположение иллюстрации', 'Illustration layout'))}</b>
        <div class="pc-layouts">${LAYOUTS.map((l) => `<button type="button" class="pc-layout ${l.key === st.layout ? 'on' : ''}" data-layout="${l.key}" aria-pressed="${l.key === st.layout}"><span class="pc-lmini ${l.key}" aria-hidden="true"><i></i><s></s></span>${esc(tt(l.ru, l.en))}</button>`).join('')}</div></div>
        ${st.layout !== 'full' ? `<div class="pc-group"><b>${esc(tt('Фон открытки', 'Postcard background'))}</b>${swatches(PAPERS, st.paper, 'data-paper', 'data-paper-custom', tt('Свой цвет фона', 'Custom background colour'))}</div>` : ''}`;
    }
    return `<div class="pc-group"><label for="pct"><b>${esc(tt('Надпись', 'Text'))}</b></label>
        <textarea id="pct" rows="3" maxlength="240" placeholder="${esc(tt('Пожелание, наблюдение или привет — можно без надписи', 'A wish, an observation or a hello — or no text at all'))}">${esc(st.text)}</textarea>
        ${hasText() ? `<p class="vb-note" style="margin:0">${esc(tt('Надпись можно двигать пальцем. Размер — за круглую ручку или двумя пальцами.', 'Drag the text with your finger. Resize it by the round handle or with two fingers.'))}</p>` : ''}
        ${ui.overflow ? `<p class="field-error" role="alert">${esc(tt('Текст не помещается: уменьшите размер или сократите текст.', 'The text does not fit: make it smaller or shorter.'))}</p>` : ''}</div>
      ${hasText() ? `
      <div class="pc-group"><b>${esc(tt('Шрифт', 'Font'))}</b><div class="pc-fonts">${FONTS.map((f) => `<button type="button" class="pc-font ${f.key === st.font ? 'on' : ''}" data-font="${f.key}" aria-pressed="${f.key === st.font}"><span class="pc-font-name">${esc(tt(f.ru, f.en))}</span><span class="pc-font-sample" style="font-family:${f.family};font-weight:${weightOf(f, st.weight)}">${esc(sample())}</span></button>`).join('')}</div></div>
      <div class="pc-group"><b>${esc(tt('Начертание', 'Weight'))}</b><div class="pc-row">${WEIGHTS.map(([w, ru, en]) => chip('data-weight', w, st.weight, esc(tt(ru, en)))).join('')}</div></div>
      <div class="pc-group"><b>${esc(tt('Размер', 'Size'))}</b><input type="range" data-size min="0.02" max="0.16" step="0.002" value="${st.k}" aria-label="${esc(tt('Размер текста', 'Text size'))}"></div>
      <div class="pc-group"><b>${esc(tt('Цвет текста', 'Text colour'))}</b>${swatches(TEXT_COLORS.map((c) => [c]), st.color, 'data-color', 'data-color-custom', tt('Свой цвет текста', 'Custom text colour'))}</div>
      <div class="pc-group"><b id="pc-al">${esc(tt('Выравнивание', 'Alignment'))}</b><div class="pc-seg3" role="radiogroup" aria-labelledby="pc-al">${[['left', 'По левому краю', 'Left'], ['center', 'По центру', 'Centre'], ['right', 'По правому краю', 'Right']].map(([k, ru, en]) => `<button type="button" role="radio" class="${k === st.align ? 'on' : ''}" aria-checked="${k === st.align}" data-align="${k}">${esc(tt(ru, en))}</button>`).join('')}</div></div>
      <div class="pc-group"><b id="pc-bk">${esc(tt('Подложка текста', 'Text backing'))}</b><span class="small muted">${esc(tt('Заливка прямо под надписью — не фон открытки', 'A fill right under the text — not the postcard background'))}</span>
        <div class="pc-seg3 two" role="radiogroup" aria-labelledby="pc-bk">${[['none', 'Без подложки', 'No backing'], ['plate', 'С заливкой', 'With a fill']].map(([k, ru, en]) => `<button type="button" role="radio" class="${(k === 'plate' ? st.bg !== 'none' : st.bg === 'none') ? 'on' : ''}" aria-checked="${k === 'plate' ? st.bg !== 'none' : st.bg === 'none'}" data-bg="${k}">${esc(tt(ru, en))}</button>`).join('')}</div>
        ${st.bg !== 'none' ? `<div class="pc-sub"><span class="small">${esc(tt('Заливка', 'Fill'))}</span><div class="pc-row">${chip('data-tone', 'dark', st.tone, esc(tt('Тёмная', 'Dark')))}${chip('data-tone', 'light', st.tone, esc(tt('Светлая', 'Light')))}</div></div>` : ''}</div>
      <button class="link-btn" type="button" data-notext style="justify-self:start">${esc(tt('Убрать надпись', 'Remove the text'))}</button>` : ''}`;
  }
  function render() {
    const focusId = document.activeElement && document.activeElement.id;
    const sel = focusId === 'pct' ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    const html = `<div class="wrap page narrow stack pc-page editing${ui.typing ? ' typing' : ''}">
      <h1 class="pc-title">${esc(tt('Создание открытки', 'Create a postcard'))}</h1>
      <div class="pc-sticky"><div class="pc-stage"><div class="pc-wrap"><canvas id="pc" role="img" aria-label="${esc(tt('Предпросмотр открытки', 'Postcard preview'))}"></canvas><div class="pc-sel" hidden><span class="pc-handle" aria-hidden="true">${HANDLE}</span></div></div></div>
      <div class="pc-tabs two" role="tablist">${[['layout', 'Макет', 'Layout'], ['text', 'Текст', 'Text']].map(([k, ru, en]) => `<button type="button" role="tab" class="${k === ui.tab ? 'on' : ''}" aria-selected="${k === ui.tab}" data-tab="${k}">${esc(tt(ru, en))}</button>`).join('')}</div></div>
      <div class="pc-panel" role="tabpanel">${panel()}</div>
      <div class="pc-send">
        ${sendButton(`data-send ${ui.overflow ? 'disabled' : ''}`, tt('Отправить открытку', 'Send the postcard'))}
        <div class="row pc-acts"><button class="btn light pc-two" type="button" data-keep aria-label="${esc(ui.savedId ? tt('Сохранить изменения', 'Save changes') : tt('Сохранить в мои открытки', 'Save to my postcards'))}" ${ui.overflow || ui.busy ? 'disabled' : ''}${ui.busy === 'keep' ? ' aria-busy="true"' : ''}>${ui.savedId ? two(tt('Сохранить', 'Save'), tt('изменения', 'changes')) : two(tt('Сохранить', 'Save'), tt('в мои открытки', 'to my postcards'), tt('Сохранить в', 'Save to'), tt('Мои открытки', 'My postcards'))}</button>
          <button class="btn light pc-two" type="button" data-save aria-label="${esc(tt('Сохранить изображение', 'Save image'))}" ${ui.overflow ? 'disabled' : ''}>${two(tt('Сохранить', 'Save'), tt('изображение', 'image'))}</button></div>
        ${ui.savedId ? `<div class="pc-asnew"><button class="link-btn" type="button" data-asnew ${ui.overflow || ui.busy ? 'disabled' : ''}${ui.busy === 'new' ? ' aria-busy="true"' : ''}>${esc(ui.busy === 'new' ? tt('Сохраняем копию…', 'Saving a copy…') : tt('Сохранить как новую', 'Save as new'))}</button></div>` : ''}
        <div class="pc-status" role="status">${ui.savedMsg ? `<b>${esc(ui.savedMsg)}</b> <a class="pc-open" href="${u('/me/postcards' + (ui.savedId ? '?new=' + encodeURIComponent(ui.savedId) : ''))}">${esc(tt('Открыть мои открытки', 'Open my postcards'))}</a>` : ''}${ui.hint ? `<p class="vb-note" style="margin:4px 0 0">${esc(ui.hint)}</p>` : ''}</div>
      </div></div>`;
    const y = window.scrollY;
    if (ctx.main.querySelector('.pc-page')) morph(ctx.main, html); else ctx.main.innerHTML = html;
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    const cv = ctx.main.querySelector('#pc'); paint(cv);
    wire(cv); stick();
    // вкладку сменили, прокрутив вниз: панель уже под закреплённым предпросмотром — показываем её начало, а не середину
    if (ui.toPanel) { ui.toPanel = false; const sk = ctx.main.querySelector('.pc-sticky'); const pn = ctx.main.querySelector('.pc-panel');
      if (sk && pn && getComputedStyle(sk).position === 'sticky') { const gap = pn.getBoundingClientRect().top - sk.getBoundingClientRect().bottom; if (gap < 0) window.scrollBy({ top: gap - 8, behavior: 'instant' }); } }
    if (focusId === 'pct') { const t = ctx.main.querySelector('#pct'); if (t) { t.focus(); if (sel) t.setSelectionRange(sel[0], sel[1]); } }
  }
  /** Рисует открытку и рамку выделения поверх (рамка — DOM, в картинку не попадает). */
  function paint(cv) {
    const r = drawPostcard(cv, st, img); ui.box = r.box; ui.overflow = r.overflow; keepDraft();
    cv.style.touchAction = hasText() ? 'none' : 'auto';
    const s = ctx.main.querySelector('.pc-sel'); if (!s) return;
    if (!ui.box || !ui.sel) { s.hidden = true; return; }
    // с подложкой рамка проходит ровно по её внешнему краю (включая внутренние отступы), без подложки — с небольшим зазором
    const kx = cv.clientWidth / ui.box.CW; const ky = cv.clientHeight / ui.box.CH; const m = ui.box.plate ? 0 : 6;
    s.hidden = false; s.classList.toggle('on-plate', !!ui.box.plate);
    Object.assign(s.style, { left: `${ui.box.x * kx - m}px`, top: `${ui.box.y * ky - m}px`, width: `${ui.box.w * kx + m * 2}px`, height: `${ui.box.h * ky + m * 2}px`, borderRadius: ui.box.plate ? `${ui.box.r * kx}px` : '' });
    prepare();
  }
  // готовая картинка заранее: на iPhone системное меню открывается только сразу после нажатия, без долгого ожидания
  let prepT = null;
  function prepare() {
    clearTimeout(prepT);
    prepT = setTimeout(() => { const key = JSON.stringify(design()); if (key === ui.blobFor) return; const c = document.createElement('canvas'); drawPostcard(c, { ...st }, img); c.toBlob((b) => { ui.blob = b; ui.blobFor = key; }, 'image/png'); }, 250);
  }
  const getBlob = () => new Promise((res) => { const key = JSON.stringify(design()); if (ui.blob && ui.blobFor === key) return res(ui.blob); const c = document.createElement('canvas'); drawPostcard(c, { ...st }, img); c.toBlob((b) => { ui.blob = b; ui.blobFor = key; res(b); }, 'image/png'); });
  function redrawOnly() { const cv = ctx.main.querySelector('#pc'); const before = ui.overflow; paint(cv); prepare(); if (before !== ui.overflow) render(); }
  function wire(cv) {
    const $ = (q) => ctx.main.querySelector(q);
    const all = (q, fn) => ctx.main.querySelectorAll(q).forEach((b) => { b.onclick = () => { fn(b); ui.savedMsg = ''; render(); }; });
    all('[data-tab]', (b) => { ui.tab = b.dataset.tab; if (ui.tab === 'text' && hasText()) ui.sel = true; ui.toPanel = true; });
    all('[data-layout]', (b) => { st.layout = b.dataset.layout; if (!ui.touched) layoutDefaults(); if (st.bg === 'grad' && st.layout !== 'full') st.bg = 'none'; });
    all('[data-paper]', (b) => { st.paper = b.dataset.paper; if (!ui.touched) layoutDefaults(); });
    all('[data-font]', (b) => { st.font = b.dataset.font; });
    all('[data-weight]', (b) => { st.weight = b.dataset.weight; });
    all('[data-color]', (b) => { st.color = b.dataset.color; ui.touched = true; });
    all('[data-align]', (b) => { st.align = b.dataset.align; });
    all('[data-bg]', (b) => { st.bg = b.dataset.bg; });
    all('[data-tone]', (b) => { st.tone = b.dataset.tone; });
    const pcu = $('[data-paper-custom]'); if (pcu) { pcu.oninput = () => { st.paper = pcu.value; redrawOnly(); }; pcu.onchange = () => { if (!ui.touched) layoutDefaults(); render(); }; }
    const ccu = $('[data-color-custom]'); if (ccu) { ccu.oninput = () => { st.color = ccu.value; ui.touched = true; redrawOnly(); }; ccu.onchange = () => render(); }
    const sz = $('[data-size]'); if (sz) sz.oninput = () => { st.k = Number(sz.value); ui.sel = true; redrawOnly(); };
    const nt = $('[data-notext]'); if (nt) nt.onclick = () => { st.text = ''; ui.sel = false; render(); };
    // экранная клавиатура (26.11.2026): пока пишут, предпросмотр сверху становится ниже, а поле держится над клавиатурой
    const ta0 = $('#pct');
    const keepVisible = () => { const t = $('#pct'); if (!t || document.activeElement !== t) return; const vv = window.visualViewport; const bottom = vv ? vv.height + vv.offsetTop : innerHeight; const r = t.getBoundingClientRect(); if (r.bottom > bottom - 12) window.scrollBy({ top: r.bottom - bottom + 24, behavior: 'instant' }); };
    if (ta0) {
      listen(ta0, 'focus', () => { if (!matchMedia('(pointer: coarse)').matches) return; ui.typing = true; const pg = $('.pc-page'); if (pg) pg.classList.add('typing'); setTimeout(keepVisible, 320); });
      listen(ta0, 'blur', () => { setTimeout(() => { if (document.activeElement && document.activeElement.id === 'pct') return; ui.typing = false; const pg = $('.pc-page'); if (pg) pg.classList.remove('typing'); }, 150); });
      if (window.visualViewport && !ui.vvBound) { ui.vvBound = true; const onVV = () => { if (!ctx.alive()) { visualViewport.removeEventListener('resize', onVV); return; } keepVisible(); }; visualViewport.addEventListener('resize', onVV); }
    }
    const ta = $('#pct'); if (ta) listen(ta, 'input', () => { const had = hasText(); st.text = ta.value; ui.sel = hasText(); ui.savedMsg = ''; if (had !== hasText()) render(); else redrawOnly(); requestAnimationFrame(keepVisible); });
    // текст на открытке: тап выделяет; перетаскивание одним пальцем, масштаб — двумя пальцами или за ручку; тап мимо снимает выделение
    const pts = new Map(); let drag = null; let pinch = null; let resize = null;
    const pt = (e) => { const r = cv.getBoundingClientRect(); const g = geo(st, W, H); return [(e.clientX - r.left) * (g.CW / r.width), (e.clientY - r.top) * (g.CH / r.height)]; };
    const onText = (px, py) => { const b = ui.box; if (!b) return false; const m = b.CW * 0.04; return px > b.x - m && px < b.x + b.w + m && py > b.y - m && py < b.y + b.h + m; };
    const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
    cv.onpointerdown = (e) => {
      if (!hasText()) return; const p = pt(e);
      if (!pts.size && !onText(p[0], p[1])) { if (ui.sel) { ui.sel = false; paint(cv); } return; }
      pts.set(e.pointerId, p); try { cv.setPointerCapture(e.pointerId); } catch { /* */ } e.preventDefault();
      ui.sel = true; const g = geo(st, W, H);
      if (pts.size === 2) { drag = null; pinch = { d: dist() || 1, k: st.k }; } else drag = { dx: p[0] - st.cx * g.CW, dy: p[1] - st.cy * g.CH };
      paint(cv);
    };
    cv.onpointermove = (e) => {
      if (!pts.has(e.pointerId)) return; pts.set(e.pointerId, pt(e)); const g = geo(st, W, H);
      if (pinch && pts.size === 2) st.k = Math.min(0.16, Math.max(0.02, pinch.k * dist() / pinch.d));
      else if (drag) { const p = pts.get(e.pointerId); st.cx = (p[0] - drag.dx) / g.CW; st.cy = (p[1] - drag.dy) / g.CH; }
      ui.touched = true; ui.savedMsg = ''; paint(cv);
    };
    cv.onpointerup = cv.onpointercancel = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) { drag = null; syncSize(); } };
    const h = $('.pc-handle');
    if (h) {
      h.onpointerdown = (e) => { e.preventDefault(); e.stopPropagation(); const g = geo(st, W, H); const p = pt(e); resize = { d: Math.hypot(p[0] - st.cx * g.CW, p[1] - st.cy * g.CH) || 1, k: st.k }; try { h.setPointerCapture(e.pointerId); } catch { /* */ } };
      h.onpointermove = (e) => { if (!resize) return; const g = geo(st, W, H); const p = pt(e); st.k = Math.min(0.16, Math.max(0.02, resize.k * Math.hypot(p[0] - st.cx * g.CW, p[1] - st.cy * g.CH) / resize.d)); ui.touched = true; paint(cv); };
      h.onpointerup = h.onpointercancel = () => { resize = null; syncSize(); };
    }
    function syncSize() { const s = $('[data-size]'); if (s) s.value = st.k; const was = !!$('.field-error'); if (was !== ui.overflow) render(); }
    const setHint = (t) => { ui.hint = t; const box = $('.pc-status'); if (box) { let p = box.querySelector('.vb-note'); if (!p) { p = document.createElement('p'); p.className = 'vb-note'; p.style.margin = '4px 0 0'; box.appendChild(p); } p.textContent = t; } };
    $('[data-save]').onclick = async () => { const b = await getBlob(); await saveImage(b, postcardFileName(card.code), setHint); };
    $('[data-send]').onclick = async () => { const r = await sendShared(card.code, design()); setHint(sendHint(r)); };
    // 12.12.2026 (UX-аудит, п. 2): у сохранённой открытки сразу два действия — «Сохранить изменения» (та же запись) и
    // «Сохранить как новую» (своя запись из текущего вида редактора; дальше правится копия). Пока идёт запись, обе кнопки
    // выключены — двойное нажатие не создаёт дублей; номер новой записи держим до успеха, так что повтор после ошибки
    // (ответ мог потеряться) перезапишет ту же копию, а не создаст вторую.
    const keep = async (asNew) => {
      if (ui.busy) return;
      // второе нажатие сразу после успешной копии (у гостя запись мгновенная) — не ещё одна копия
      if (asNew && Date.now() - (ui.copiedAt || 0) < 1500) return;
      const fresh = asNew || !ui.savedId;
      const id = fresh ? (ui.pendingId || (ui.pendingId = personal.newPostcardId())) : ui.savedId;
      ui.busy = asNew ? 'new' : 'keep'; ui.hint = ''; render();
      let ok = false;
      try { await personal.savePostcard({ id, code: card.code, design: design() }); ok = true; }
      catch { ui.savedMsg = ''; ui.hint = tt('Не удалось сохранить — проверьте соединение и попробуйте ещё раз. Надпись и оформление на месте.', 'Could not save — check the connection and try again. Your text and design are kept.'); }
      ui.busy = '';
      if (ok) {
        ui.pendingId = null; ui.savedId = id; if (asNew) ui.copiedAt = Date.now();
        ui.savedMsg = asNew ? tt('Сохранена новая открытка', 'Saved as a new postcard') : tt('Открытка сохранена', 'Postcard saved');
        // адрес и черновик — уже этой записи: «Назад», перезагрузка и дальнейшие правки относятся к ней
        const q = new URL(location.href); q.searchParams.set('p', id); history.replaceState(history.state, '', q.pathname + q.search);
        dkey = `${card.code}|${id}`; keepDraft();
      }
      render();
    };
    $('[data-keep]').onclick = () => keep(false);
    const an = $('[data-asnew]'); if (an) an.onclick = () => keep(true);
  }
  // 09.12.2026: высота закреплённого предпросмотра — отступ прокрутки страницы (html:has(.pc-page.editing) в app.css), чтобы
  // элемент, получивший фокус с клавиатуры, не оказывался под предпросмотром. На широком экране предпросмотр — в своей колонке
  // и настройки не перекрывает: отступ 0.
  function stick() {
    const sk = ctx.main.querySelector('.pc-sticky'); const pn = ctx.main.querySelector('.pc-panel'); let v = 0;
    if (sk && pn && getComputedStyle(sk).position === 'sticky') {
      const a = sk.getBoundingClientRect(); const b = pn.getBoundingClientRect();
      if (a.right > b.left && a.left < b.right) v = Math.ceil((parseFloat(getComputedStyle(sk).top) || 0) + a.height + 8);
    }
    document.documentElement.style.setProperty('--pc-stick', v + 'px');
    // высота закреплённой части меняется и без перерисовки (поле надписи в фокусе — предпросмотр ниже): следим за ней
    if (sk && !sk.__ro && window.ResizeObserver) { sk.__ro = new ResizeObserver(() => { if (ctx.alive()) stick(); else sk.__ro.disconnect(); }); sk.__ro.observe(sk); }
  }
  const onResize = () => { const cv = ctx.main.querySelector('#pc'); if (cv && ctx.alive()) { paint(cv); stick(); } else { removeEventListener('resize', onResize); document.documentElement.style.removeProperty('--pc-stick'); } };
  addEventListener('resize', onResize);
  render();
}

// 08.12.2026: подпись кнопки в две строки с переносом в заданном месте; в узкой кнопке — запасной перенос (a2 / b2)
const two = (a1, b1, a2, b2) => `<span class="pc-lines pc-main"><span>${esc(a1)}</span> <span>${esc(b1)}</span></span>${a2 ? `<span class="pc-lines pc-alt" aria-hidden="true"><span>${esc(a2)}</span> <span>${esc(b2)}</span></span>` : ''}`;

// ---------- «Мои открытки» (внутри «Избранного») ----------
export async function myPostcards(ctx) {
  loading(ctx.main);
  let s; let cards;
  try { [s, { cards }] = await Promise.all([personal.load(true), api('/api/cards')]); await loadFonts(); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const by = new Map(cards.map((c) => [c.code, c]));
  const list = (s.postcards || []).filter((p) => by.has(p.code));
  const blobs = new Map(); const imgs = new Map();
  ctx.main.innerHTML = `<div class="wrap page stack">
    <a class="small" href="${u('/me/collections')}">← ${esc(tt('Мои подборки', 'My collections'))}</a>
    <h1 style="margin:0">${esc(tt('Мои открытки', 'My postcards'))}</h1>
    ${s.server ? '' : `<p class="vb-note">${esc(tt('Сохранено в этом браузере. Войдите, чтобы видеть на других устройствах.', 'Saved in this browser. Sign in to see them on other devices.'))}</p>`}
    ${list.length ? `<div class="pc-list">${list.map((p) => `<div class="pc-item" data-id="${esc(p.id)}">
        <a class="pc-thumb" href="${u('/postcard/' + p.code + '?p=' + encodeURIComponent(p.id))}" aria-label="${esc(tt('Открыть открытку', 'Open the postcard'))}"><canvas></canvas></a>
        ${sendButton('data-psend', tt('Отправить открытку', 'Send the postcard'))}
        <button class="btn light sm" type="button" data-psave>${esc(tt('Сохранить изображение', 'Save image'))}</button>
        <button class="link-btn small" type="button" data-pdel>${esc(tt('Удалить', 'Delete'))}</button>
        <p class="vb-note pc-hint" style="margin:0"></p></div>`).join('')}</div>`
      : `<p class="empty">${esc(tt('Пока нет сохранённых открыток. Выбери карту и создай открытку.', 'No saved postcards yet. Choose a card and create one.'))}</p><a class="btn yellow" href="${u('/library?play=postcard')}" style="justify-self:start">${esc(tt('Создать открытку', 'Create a postcard'))}</a>`}
  </div>`;
  // пришли из редактора после сохранения — новая открытка отмечена и видна
  const fresh = ctx.query.get('new');
  const fe = fresh && ctx.main.querySelector(`.pc-item[data-id="${CSS.escape(fresh)}"]`);
  if (fe) { fe.classList.add('pc-new'); fe.scrollIntoView({ block: 'nearest' }); }
  for (const p of list) {
    const el = ctx.main.querySelector(`.pc-item[data-id="${CSS.escape(p.id)}"]`);
    const c = by.get(p.code); const img = await loadImage(c.full || c.thumb); if (!ctx.alive()) return;
    if (!img) continue; imgs.set(p.id, img);
    const cv = el.querySelector('canvas'); const d = { ...DEFAULT_DESIGN, ...cleanDesign(p.design) }; drawPostcard(cv, d, img);
    cv.toBlob((b) => blobs.set(p.id, b), 'image/png'); // готово заранее — меню отправки откроется сразу после нажатия
    const hint = (t) => { el.querySelector('.pc-hint').textContent = t; };
    const blob = () => new Promise((res) => (blobs.get(p.id) ? res(blobs.get(p.id)) : cv.toBlob(res, 'image/png')));
    el.querySelector('[data-psend]').onclick = async () => { const r = await sendShared(p.code, d); hint(sendHint(r)); };
    el.querySelector('[data-psave]').onclick = async () => saveImage(await blob(), postcardFileName(p.code), hint);
    el.querySelector('[data-pdel]').onclick = async () => { if (!confirm(tt('Удалить открытку?', 'Delete the postcard?'))) return; await personal.deletePostcard(p.id).catch(() => {}); el.remove(); };
  }
}

// ---------- полученная открытка (/pc/<ссылка>, 26.11.2026): карта с посланием, затем — своя открытка или галерея ----------
export async function received(ctx, token) {
  loading(ctx.main);
  let d;
  const gone = (t) => `<div class="wrap page narrow stack"><p class="empty">${esc(t)}</p><a class="btn yellow" href="${u('/library')}" style="justify-self:start">${esc(tt('Открыть галерею карт', 'Open the card gallery'))}</a></div>`;
  try { d = await api(`/api/postcards/shared/${encodeURIComponent(token)}`); }
  catch (e) {
    if (e.status === 404) { ctx.main.innerHTML = gone(tt('Такой открытки нет. Возможно, ссылка скопирована не полностью.', 'There is no such postcard. The link may be incomplete.')); return; }
    return failed(ctx.main, e, ctx.rerender);
  }
  if (!ctx.alive()) return;
  if (!d.card) { ctx.main.innerHTML = gone(tt('Эта карта больше недоступна в коллекции, поэтому открытку открыть нельзя.', 'This card is no longer available in the collection, so the postcard cannot be opened.')); return; }
  const [img] = await Promise.all([loadImage(d.card.full || d.card.thumb), loadFonts()]);
  if (!ctx.alive()) return;
  const st = { ...DEFAULT_DESIGN, ...cleanDesign(d.design) };
  ctx.main.innerHTML = `<div class="wrap page narrow stack pc-got">
    <h1 class="x-h x-center">${esc(tt('Тебе открытка', 'A postcard for you'))}</h1>
    <div class="pc-stage"><div class="pc-wrap"><canvas id="pcr" role="img" aria-label="${esc(st.text ? tt('Открытка: ', 'Postcard: ') + st.text : tt('Открытка', 'Postcard'))}"></canvas></div></div>
    ${d.card.author ? `<p class="small muted x-center" style="margin:0">${esc(tt('Автор карты', 'Card author'))}: ${esc(d.card.author)}</p>` : ''}
    <div class="pc-got-acts"><a class="btn yellow" href="${u('/postcard/' + d.card.code)}">${esc(tt('Создать свою открытку', 'Create your own postcard'))}</a>
      <a class="btn light" href="${u('/library')}">${esc(tt('Посмотреть другие карты', 'See other cards'))}</a></div>
    <p class="small muted x-center" style="margin:0"><a href="${u('/start')}">${esc(tt('О проекте', 'About the project'))}</a></p>
  </div>`;
  if (img) drawPostcard(ctx.main.querySelector('#pcr'), st, img);
}
