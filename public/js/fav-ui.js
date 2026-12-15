// Сердечко и личные подборки (решение владельца 15.12.2026): уведомление «Добавлено в избранное» с действием «В подборку»,
// меню снятия сердечка (ровно три действия) и выбор личных подборок для карты. Общее для просмотра карты и «Избранных карт».
// Уведомление — единственное исключение из правила «без исчезающих сообщений» (CLAUDE.md, п. 8): оно само уходит через 6 с,
// но не раньше, чем с него уберут фокус или курсор, и читается экранным диктором (role=status).
import { esc, tt, errorText } from './util.js';
import * as personal from './personal.js';

const HOLD_MS = 6000;
let notice = null;

/** «Добавлено в избранное» + «В подборку». onPick — открыть выбор подборок. */
export function favNotice({ onPick }) {
  closeNotice();
  const el = document.createElement('div');
  el.className = 'fav-notice'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
  el.innerHTML = `<span>${esc(tt('Добавлено в избранное', 'Added to favourites'))}</span><button class="btn sm light" type="button" data-fav-pick>${esc(tt('В подборку', 'To a collection'))}</button>`;
  document.body.appendChild(el);
  let timer = null; let held = false;
  const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => { if (!held) closeNotice(); }, ms); };
  const hold = () => { held = true; clearTimeout(timer); };
  const release = () => { held = el.matches(':hover') || el.contains(document.activeElement); if (!held) arm(2500); };
  el.addEventListener('pointerenter', hold); el.addEventListener('pointerleave', release);
  el.addEventListener('focusin', hold); el.addEventListener('focusout', () => setTimeout(release, 0));
  el.querySelector('[data-fav-pick]').addEventListener('click', () => { closeNotice(); onPick(); });
  notice = { el, stop: () => clearTimeout(timer) };
  arm(HOLD_MS);
  return el;
}
export function closeNotice() { if (!notice) return; notice.stop(); notice.el.remove(); notice = null; }

// ---------- нижний лист: закрытие Escape, касанием вне листа и движением вниз ----------
function sheet(cls, attrs, html, onClose) {
  const back = document.createElement('div'); back.className = 'fav-back';
  const el = document.createElement('div'); el.className = `fav-sheet ${cls}`;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.innerHTML = `<span class="fav-grip" aria-hidden="true"></span>${html}`;
  back.appendChild(el); document.body.appendChild(back);
  const prevFocus = document.activeElement;
  let done = false;
  const close = (val) => {
    if (done) return; done = true;
    window.removeEventListener('keydown', onKey, true);
    back.remove();
    // фокус — туда, откуда открыли; кнопка уведомления к этому времени уже убрана — тогда на сердце открытой карты
    const to = prevFocus && prevFocus.isConnected && prevFocus !== document.body ? prevFocus : document.querySelector('.viewer [data-fav]');
    if (to && to.focus) to.focus({ preventScroll: true });
    onClose(val);
  };
  // Escape закрывает только лист (просмотр карты под ним остаётся открытым)
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(null); return; }
    if (e.key === 'Tab') { // фокус — внутри листа
      const f = [...el.querySelectorAll('button, input, [href]')].filter((x) => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  };
  window.addEventListener('keydown', onKey, true);
  back.addEventListener('click', (e) => { if (e.target === back) close(null); });
  // жест: тянуть лист вниз — закрыть
  let y0 = null; let dy = 0;
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('button, input, label')) return; y0 = e.clientY; dy = 0; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', (e) => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); el.style.transform = dy ? `translateY(${dy}px)` : ''; });
  const end = () => { if (y0 == null) return; y0 = null; if (dy > 60) close(null); else el.style.transform = ''; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  return { el, close };
}

/** Меню снятия сердечка, когда карта есть в личных подборках: 'only' | 'all' | null (отмена). */
export function unfavMenu() {
  return new Promise((resolve) => {
    const item = (v, ru, en, cls = '') => `<button class="fav-mi ${cls}" type="button" role="menuitem" data-v="${v}">${esc(tt(ru, en))}</button>`;
    const { el, close } = sheet('fav-menu', { role: 'menu', 'aria-label': tt('Убрать карту из избранного', 'Remove the card from favourites') },
      item('only', 'Убрать только из избранного', 'Remove from favourites only')
      + item('all', 'Убрать из избранного и подборок', 'Remove from favourites and collections')
      + item('cancel', 'Отмена', 'Cancel', 'fav-cancel'), (v) => resolve(v));
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) close(b.dataset.v === 'cancel' ? null : b.dataset.v); });
    el.addEventListener('keydown', (e) => { // стрелки — по пунктам меню
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault(); e.stopPropagation();
      const f = [...el.querySelectorAll('[role=menuitem]')]; const i = f.indexOf(document.activeElement);
      f[(i + (e.key === 'ArrowDown' ? 1 : -1) + f.length) % f.length].focus();
    });
    el.querySelector('[role=menuitem]').focus();
  });
}

/** Выбор личных подборок для карты: отметки сохраняются сразу; «+ Создать подборку» — поле по нажатию. onChange — после записи. */
export async function collectionPicker(code, { onChange } = {}) {
  let s = await personal.load();
  const body = () => {
    const cols = s.collections.filter((c) => !c.favorites);
    return `<p class="fav-title" id="fav-pick-t">${esc(tt('В подборку', 'To a collection'))}</p>
      <div class="fav-cols">${cols.map((c) => `<label class="check"><input type="checkbox" data-col="${esc(String(c.id))}" ${c.codes.includes(code) ? 'checked' : ''}> <span>${esc(c.title)} <span class="muted small">· ${c.codes.length}</span></span></label>`).join('')}</div>
      <button class="link-btn fav-new" type="button" data-new>+ ${esc(tt('Создать подборку', 'Create a collection'))}</button>
      <form class="row fav-newform" data-newform hidden><label class="sr-only" for="fav-ncol">${esc(tt('Название подборки', 'Collection name'))}</label><input id="fav-ncol" maxlength="80" style="flex:1;min-width:0"><button class="btn sm light" type="submit">${esc(tt('Создать', 'Create'))}</button></form>
      <p class="fav-err" data-err hidden></p>
      <div class="row end"><button class="btn sm" type="button" data-done>${esc(tt('Готово', 'Done'))}</button></div>`;
  };
  return new Promise((resolve) => {
    const { el, close } = sheet('fav-pick', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'fav-pick-t' }, body(), () => resolve());
    const err = (x) => { const p = el.querySelector('[data-err]'); p.hidden = !x; p.textContent = x ? (x.code === 'collection_full' ? tt('В подборке уже 40 карт', 'The collection already has 40 cards') : errorText(x)) : ''; };
    const redraw = (focusSel) => { el.innerHTML = `<span class="fav-grip" aria-hidden="true"></span>${body()}`; if (focusSel) { const n = el.querySelector(focusSel); if (n) n.focus(); } };
    el.addEventListener('change', async (e) => {
      const cb = e.target.closest('[data-col]'); if (!cb) return;
      cb.disabled = true; err(null);
      try { await personal.toggle(cb.dataset.col, code, cb.checked); }
      catch (x) { err(x); }
      s = await personal.load().catch(() => s);
      const id = cb.dataset.col; redraw(`[data-col="${CSS.escape(id)}"]`);
      if (onChange) onChange();
    });
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-done]')) { close(); return; }
      if (e.target.closest('[data-new]')) { const f = el.querySelector('[data-newform]'); f.hidden = false; e.target.closest('[data-new]').hidden = true; f.querySelector('input').focus(); }
    });
    el.addEventListener('submit', async (e) => {
      e.preventDefault(); const inp = el.querySelector('#fav-ncol'); const t0 = inp.value.trim(); if (!t0) { inp.focus(); return; }
      err(null);
      try { const id = await personal.createCollection(t0); await personal.toggle(id, code, true); }
      catch (x) { err(x); return; }
      s = await personal.load().catch(() => s); redraw('[data-done]');
      if (onChange) onChange();
    });
    const first = el.querySelector('[data-col]') || el.querySelector('[data-new]'); if (first) first.focus();
  });
}
