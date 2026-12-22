// Личное участника: заметки к картам, «Избранное», свои подборки (18.11.2026).
// Гость — в этом браузере (localStorage, ключ dc_personal); вошедший — на сервере, видно на всех его устройствах.
// После входа: обмены и колокольчик этого браузера переходят в аккаунт сами (/api/me/claim), а личные заметки и подборки —
// по согласию человека (/api/me/merge: без дублей и без перезаписи разных заметок). После выхода личное гостя стирается.
import { api, tt, esc, actNote, storage, resetVisitor } from './util.js';
import { session, refreshSession } from './ui.js';

const KEY = 'dc_personal';
const MAX = 40;
const empty = () => ({ notes: {}, favorites: [], collections: [], postcards: [], images: [] });
let cache = null; let cacheUser = undefined;
// Другая вкладка этого браузера поменяла личное (UX-аудит 12.12.2026, п. 4): гость — запись dc_personal, вошедший — отметка
// dc_personal_rev после изменения на сервере. Событие storage приходит только в остальные вкладки; память сбрасываем — следующий
// load() (например, открытие меню сердца) возьмёт свежее: гость — из хранилища, вошедший — одним запросом.
const REV = 'dc_personal_rev';
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === REV || e.key === null) cache = null; });
const bump = () => storage.set(REV, Date.now().toString(36) + Math.random().toString(36).slice(2, 6));

function local() { try { const v = JSON.parse(storage.get(KEY) || 'null'); return v && typeof v === 'object' ? { ...empty(), ...v } : empty(); } catch { return empty(); } }
function saveLocal(v) { storage.set(KEY, JSON.stringify(v)); }
export const hasLocal = () => { const v = local(); return Object.keys(v.notes).length || v.favorites.length || v.collections.some((c) => c.codes.length) || (v.postcards || []).length || (v.images || []).length; };

/** Текущее состояние в одном виде: { notes: {code: {text}}, collections: [{id, title, favorites, codes}] }. */
// 15.12.2026 (п. 5.2): пустой список — только после успешной загрузки. Раньше: (1) при первом открытии страница могла показаться
// гостю, пока ещё идёт проверка входа (app.js показывает страницу через 2,5 с), — и «Мои образы» брали пустое хранилище браузера;
// (2) ошибка запроса превращалась в пустые списки и запоминалась. Теперь ждём проверку входа, а ошибку отдаём экрану («Повторить»).
const sessionKnown = async () => {
  for (let i = 0; !session.loaded && i < 300; i++) await new Promise((r) => setTimeout(r, 50));
  if (session.loadFailed) await refreshSession();
  if (!session.loaded || session.loadFailed) throw Object.assign(new Error('network'), { code: 'network' });
};
export async function load(force = false) {
  await sessionKnown();
  const uid = session.user ? session.user.id : null;
  if (cache && cacheUser === uid && !force) return cache;
  if (uid) {
    const s = await api('/api/me/personal'); // ошибка — экрану; прежний кэш не затираем
    if ((session.user ? session.user.id : null) !== uid) return load(force);
    cache = { notes: s.notes, collections: s.collections, postcards: s.postcards || [], images: s.images || [], server: true };
  } else {
    const v = local();
    cache = { notes: v.notes, collections: [{ id: 'favorites', title: tt('Избранное', 'Favourites'), favorites: true, codes: v.favorites }, ...v.collections.map((c) => ({ ...c, favorites: false }))], postcards: v.postcards || [], images: v.images || [], server: false };
  }
  cacheUser = uid;
  return cache;
}
const fav = (s) => s.collections.find((c) => c.favorites);
export const isFav = (s, code) => !!(fav(s) && fav(s).codes.includes(code));
/** Карта есть хотя бы в одной своей личной подборке (не «Избранное», не подборки для встреч). */
export const inPersonal = (s, code) => s.collections.some((c) => !c.favorites && c.codes.includes(code));
const setFavLocal = (s, code, on) => { const f = fav(s); if (!f) return; const i = f.codes.indexOf(code); if (on && i < 0) f.codes.push(code); if (!on && i >= 0) f.codes.splice(i, 1); };

let hinted = false;
/** Первое сохранение у гостя: где хранится и что даёт вход. */
function guestHint() {
  if (session.user || hinted || storage.get('dc_saved_hint')) return;
  hinted = true; storage.set('dc_saved_hint', '1');
  actNote(tt('Сохранено в этом браузере. Войдите, чтобы видеть на других устройствах.', 'Saved in this browser. Sign in to see it on other devices.'));
}

export async function setNote(code, text) {
  const s = await load(); const t = String(text || '').trim().slice(0, 2000);
  if (s.server) { await api(`/api/me/notes/${encodeURIComponent(code)}`, { method: 'PUT', body: { text: t } }); bump(); }
  else { const v = local(); if (t) v.notes[code] = { text: t, updatedAt: new Date().toISOString() }; else delete v.notes[code]; saveLocal(v); guestHint(); }
  if (t) s.notes[code] = { text: t }; else delete s.notes[code];
}
/**
 * Добавить/убрать карту в подборке ('favorites' — «Избранное»). 15.12.2026: новое добавление в свою подборку ставит и сердечко
 * (если его нет); удаление из подборки сердечко не трогает. «Избранное» — отдельный список, не объединение подборок.
 * Ошибка записи — состояние перечитывается с сервера (фактическое), ошибка уходит вызвавшему, чтобы можно было повторить.
 */
export async function toggle(id, code, on) {
  const s = await load();
  // 'favorites' — «Избранное» и у вошедшего (у него на сервере это числовой id); раньше такая запись молча не выполнялась
  const c = id === 'favorites' ? fav(s) : s.collections.find((x) => String(x.id) === String(id));
  if (!c) throw Object.assign(new Error('not_found'), { code: 'not_found' });
  const isNew = on && !c.codes.includes(code);
  if (isNew && c.codes.length >= MAX) throw Object.assign(new Error('collection_full'), { code: 'collection_full' });
  if (s.server) {
    let r;
    try { r = await api(`/api/me/collections/${id}/cards`, { method: 'POST', body: { code, on } }); }
    catch (x) { await load(true).catch(() => {}); throw x; }
    bump();
    const i = c.codes.indexOf(code); if (on && i < 0) c.codes.push(code); if (!on && i >= 0) c.codes.splice(i, 1);
    if (r && typeof r.favorite === 'boolean') setFavLocal(s, code, r.favorite);
    return;
  }
  const v = local();
  const list = id === 'favorites' ? v.favorites : (v.collections.find((x) => x.id === id) || {}).codes;
  if (list) { const i = list.indexOf(code); if (on && i < 0) list.push(code); if (!on && i >= 0) list.splice(i, 1); }
  if (isNew && id !== 'favorites' && !v.favorites.includes(code) && v.favorites.length < MAX) v.favorites.push(code);
  saveLocal(v); if (on) guestHint();
  const i = c.codes.indexOf(code); if (on && i < 0) c.codes.push(code); if (!on && i >= 0) c.codes.splice(i, 1);
  if (isNew && id !== 'favorites' && v.favorites.includes(code)) setFavLocal(s, code, true);
}
/** «Убрать из избранного и подборок»: сердечко и все свои личные подборки; сами подборки остаются. */
export async function unfavoriteAll(code) {
  const s = await load();
  if (s.server) {
    try { await api('/api/me/favorites/remove-all', { method: 'POST', body: { code } }); }
    catch (x) { await load(true).catch(() => {}); throw x; }
    bump();
  } else {
    const v = local();
    v.favorites = v.favorites.filter((x) => x !== code);
    v.collections.forEach((c) => { c.codes = c.codes.filter((x) => x !== code); });
    saveLocal(v);
  }
  s.collections.forEach((c) => { c.codes = c.codes.filter((x) => x !== code); });
}
export async function createCollection(title) {
  const s = await load(); const t = String(title || '').trim().slice(0, 80); if (!t) return null;
  let id;
  if (s.server) { id = (await api('/api/me/collections', { method: 'POST', body: { title: t } })).id; bump(); }
  else { const v = local(); id = 'l' + Date.now().toString(36); v.collections.push({ id, title: t, codes: [] }); saveLocal(v); guestHint(); }
  s.collections.push({ id, title: t, favorites: false, codes: [] });
  return id;
}
export async function renameCollection(id, title) {
  const s = await load(); const t = String(title || '').trim().slice(0, 80); if (!t) return;
  if (s.server) { await api(`/api/me/collections/${id}`, { method: 'PATCH', body: { title: t } }); bump(); }
  else { const v = local(); const c = v.collections.find((x) => x.id === id); if (c) c.title = t; saveLocal(v); }
  const c = s.collections.find((x) => String(x.id) === String(id)); if (c) c.title = t;
}
export async function deleteCollection(id) {
  const s = await load();
  if (s.server) { await api(`/api/me/collections/${id}`, { method: 'DELETE' }); bump(); }
  else { const v = local(); v.collections = v.collections.filter((x) => x.id !== id); saveLocal(v); }
  s.collections = s.collections.filter((x) => String(x.id) !== String(id));
}

// ---------- «Мои открытки» (21.11.2026): внутри «Избранного»; у гостя — в браузере, у вошедшего — на сервере ----------
export const newPostcardId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
/** Сохранить открытку (новую или изменённую — по id). */
export async function savePostcard(p) {
  const s = await load(); const rec = { id: p.id, code: p.code, design: p.design, updatedAt: new Date().toISOString() };
  if (s.server) { if (s.failed) throw new Error('offline'); await api(`/api/me/postcards/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { code: p.code, design: p.design } }); bump(); }
  else { const v = local(); v.postcards = (v.postcards || []).filter((x) => x.id !== p.id); v.postcards.unshift(rec); saveLocal(v); guestHint(); }
  s.postcards = [rec, ...(s.postcards || []).filter((x) => x.id !== p.id)];
}
export async function deletePostcard(id) {
  const s = await load();
  if (s.server) { await api(`/api/me/postcards/${encodeURIComponent(id)}`, { method: 'DELETE' }); bump(); }
  else { const v = local(); v.postcards = (v.postcards || []).filter((x) => x.id !== id); saveLocal(v); }
  s.postcards = (s.postcards || []).filter((x) => x.id !== id);
}

// ---------- «Мои образы» (22.11.2026): записи игры «Придумай ассоциации», внутри «Моих подборок» ----------
export async function saveImageNote(rec) {
  const s = await load(); const r = { ...rec, createdAt: new Date().toISOString() };
  if (s.server) { if (s.failed) throw new Error('offline'); await api(`/api/me/images/${encodeURIComponent(rec.id)}`, { method: 'PUT', body: { code: rec.code, words: rec.words, text: rec.text } }); bump(); }
  else { const v = local(); v.images = (v.images || []).filter((x) => x.id !== rec.id); v.images.unshift(r); saveLocal(v); guestHint(); }
  s.images = [r, ...(s.images || []).filter((x) => x.id !== rec.id)];
}
export async function deleteImageNote(id) {
  const s = await load();
  if (s.server) { await api(`/api/me/images/${encodeURIComponent(id)}`, { method: 'DELETE' }); bump(); }
  else { const v = local(); v.images = (v.images || []).filter((x) => x.id !== id); saveLocal(v); }
  s.images = (s.images || []).filter((x) => x.id !== id);
}

// ---------- черновик истории (22.12.2026): сразу в браузере, у вошедшего — ещё и на сервере, для других его устройств ----------
const DRAFT = 'dc_story_draft';
let draftTimer = 0;
export function localDraft() { try { const v = JSON.parse(storage.get(DRAFT) || 'null'); return v && typeof v === 'object' ? { ...v, at: v.at || 1 } : null; } catch { return null; } }
const keepDraft = (v) => storage.set(DRAFT, JSON.stringify(v));
async function pushDraft() {
  clearTimeout(draftTimer); draftTimer = 0;
  const v = localDraft(); if (!session.user || !v || !v.at || v.saved === v.at) return;
  try { await api('/api/me/story-draft', { method: 'PUT', body: v }); } catch { return; } // нет сети — уйдёт при следующей правке или открытии
  const now = localDraft(); if (now && now.at === v.at) keepDraft({ ...now, saved: v.at });
}
/** Сохранить черновик; null — опубликован. На сервер — не чаще раза в полторы секунды. */
export function saveDraft(d) {
  keepDraft({ code: null, text: '', ...(d || {}), at: Date.now() });
  if (!session.user) return;
  clearTimeout(draftTimer); draftTimer = setTimeout(pushDraft, d ? 1500 : 0);
}
/** Самый свежий черновик: этого браузера или аккаунта; своё более новое — отправить. */
export async function freshDraft() {
  if (session.user) {
    try {
      const r = (await api('/api/me/story-draft')).draft; const v = localDraft();
      if (r && r.at > ((v && v.at) || 0)) keepDraft({ ...r, saved: r.at }); else pushDraft();
    } catch { /* нет сети — свой */ }
  }
  return localDraft();
}

/** Свой экран вопроса (решение владельца 22.12.2026): показываем сами карты — видно, свои ли они; на общем компьютере их
 *  мог отметить другой человек. «Не сейчас», Esc и касание мимо — всё остаётся в браузере, спросим при следующем входе. */
function askMove(v) {
  const rows = [[v.favorites.length, tt('Избранное', 'Favourites')], [v.collections.length, tt('Подборки', 'Collections')], [(v.postcards || []).length, tt('Открытки', 'Postcards')], [(v.images || []).length, tt('Образы', 'Images')]].filter(([n]) => n);
  const codes = [...new Set([...v.favorites, ...v.collections.flatMap((c) => c.codes), ...(v.postcards || []).map((p) => p.code), ...(v.images || []).map((p) => p.code)])].slice(-5).reverse();
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const el = document.createElement('div'); el.className = 'send-pop move-pop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'move-h');
    el.innerHTML = `<div class="send-pop-in"><h2 id="move-h">${esc(tt('Перенести сохранённое в аккаунт?', 'Move what you saved to your account?'))}</h2>
      <div class="move-cards" aria-hidden="true"></div>
      <ul class="move-list">${rows.map(([n, t]) => `<li>${esc(t)} <b>${n}</b></li>`).join('')}</ul>
      <p class="small muted">${esc(tt('Это отмечено в этом браузере до входа. В аккаунте будет видно на всех ваших устройствах. Если компьютер общий и карты не ваши — не переносите.', 'This was saved in this browser before you signed in. In your account you will see it on all your devices. If the computer is shared and the cards are not yours, do not move them.'))}</p>
      <button class="btn yellow" type="button" data-yes>${esc(tt('Перенести', 'Move'))}</button><button class="btn dark" type="button" data-no>${esc(tt('Не сейчас', 'Not now'))}</button></div>`;
    const done = (yes) => { el.remove(); document.body.classList.remove('no-scroll'); document.removeEventListener('keydown', onKey); if (opener && document.contains(opener)) opener.focus({ preventScroll: true }); resolve(yes); };
    const btns = [...el.querySelectorAll('button')];
    const onKey = (e) => {
      if (e.key === 'Escape') done(false);
      else if (e.key === 'Tab') { e.preventDefault(); btns[document.activeElement === btns[0] ? 1 : 0].focus(); }
    };
    el.addEventListener('click', (e) => { if (e.target === el || e.target.closest('[data-no]')) done(false); else if (e.target.closest('[data-yes]')) done(true); });
    document.body.appendChild(el); document.body.classList.add('no-scroll'); document.addEventListener('keydown', onKey); btns[0].focus();
    api('/api/cards-by-codes', { method: 'POST', body: { codes } }).then((r) => { const box = el.querySelector('.move-cards'); (r.cards || []).forEach((c) => { const i = new Image(); i.alt = ''; i.src = c.thumb; box.append(i); }); }).catch(() => {});
  });
}

/** После входа: обмены, колокольчик, задания «Глаз-алмаз» и черновик истории — в аккаунт; личные данные — спросить и перенести. */
export async function afterLogin() {
  cache = null; storage.set('dc_via_invite', ''); // вошедшим — обычный подвал
  try { await api('/api/me/claim', { method: 'POST' }); } catch { /* не страшно */ }
  await freshDraft();
  if (!hasLocal()) return;
  const v = local();
  const n = Object.keys(v.notes).length; const f = v.favorites.length; const c = v.collections.length; const pc = (v.postcards || []).length + (v.images || []).length;
  if (!f && !c && !pc && n) { await api('/api/me/merge', { method: 'POST', body: { notes: v.notes } }).catch(() => {}); storage.set(KEY, ''); return; } // заметки скрыты в интерфейсе — переносим молча, чтобы не потерялись
  if (document.querySelector('.move-pop')) return; // вопрос уже на экране
  if (!await askMove(v) || !session.user) return;
  try {
    await api('/api/me/merge', { method: 'POST', body: { notes: v.notes, favorites: v.favorites, collections: v.collections.map((x) => ({ title: x.title, codes: x.codes })), postcards: v.postcards || [], images: v.images || [] } });
    storage.set(KEY, ''); cache = null; bump(); window.dispatchEvent(new Event('dc-personal')); actNote(tt('Перенесено в аккаунт', 'Moved to your account'));
  } catch { actNote(tt('Не удалось перенести — данные остались в браузере.', 'Could not move — the data stays in this browser.')); }
}
/** Выход: на общем устройстве следующий человек не видит личного предыдущего (новый идентификатор браузера). */
export function afterLogout() { cache = null; const d = localDraft(); if (d && d.saved === d.at) storage.set(DRAFT, ''); /* уже в аккаунте; не отправленный — не теряем */ resetVisitor(); try { sessionStorage.clear(); } catch { /* */ } }
export const MAX_CARDS = MAX;
