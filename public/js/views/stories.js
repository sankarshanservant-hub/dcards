// «Карты с историями» (05.12.2026): отдельный раздел — в основной галерее и просмотре карты истории не показываются.
// Список карт, у которых есть хотя бы одна публичная история; страница карты с историями; «Написать историю» — выбор карты
// здесь же, в разделе (не уводим в галерею). Черновик хранится в этом браузере: при ошибке сети и при входе текст не теряется.
// Тексты людей выводятся только через esc().
import { esc, tt, u, api, actNote, errorText, fmtDate } from '../util.js';
import { session, ic, loading, failed } from '../ui.js';
import { openViewer, isViewerOpen } from '../viewer.js';
import { localDraft, freshDraft, saveDraft } from '../personal.js';

// Список карт для окна выбора (05.12.2026): загружается заранее, при открытии раздела, и запоминается — окно открывается
// сразу с картами, без мигания «Загрузка…». Если сеть медленная — заготовка сетки той же высоты.
let cardsCache = null; let cardsReq = null;
const loadCards = () => { if (cardsCache) return Promise.resolve(cardsCache); if (!cardsReq) cardsReq = api('/api/cards').then((d) => { cardsCache = d.cards; return cardsCache; }).catch((e) => { cardsReq = null; throw e; }); return cardsReq; };
const prefetchCards = () => { loadCards().catch(() => {}); };
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
const when = (iso) => fmtDate(iso, { day: 'numeric', month: 'long', year: 'numeric' });
const num = (code) => String(code || '').replace(/^DC-0*/, '');
export const SUB = () => tt('Истории, воспоминания и размышления, которыми хочется поделиться, глядя на карту.', 'Stories, memories and reflections you want to share while looking at a card.');
/** Приглашение автору поделиться рассказом (06.12.2026, дословно). */
export const AUTHOR_INVITE = () => tt('Чем вам хочется поделиться об этой карте? Это может быть ваше вдохновение, личная история, размышление или рассказ о том, как появился образ.', 'What would you like to share about this card? It can be your inspiration, a personal story, a reflection or how the image came about.');
const countText = (n) => tt(`${n} ${n % 10 === 1 && n % 100 !== 11 ? 'история' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'истории' : 'историй'}`, `${n} ${n === 1 ? 'story' : 'stories'}`);

// ---------- форма: выбранная карта + текст ----------
/** Панель написания истории. Если карта не выбрана — сначала выбор карты внутри раздела. onDone(code) — после публикации.
 *  «Другая карта» есть всегда, кроме «От автора» (creation): там рассказ привязан к своей карте. */
async function openWriter(ctx, { code = null, creation = false, onDone } = {}) {
  // черновик с другого устройства ждём недолго; пришёл позже — подставим, пока человек не начал писать
  let late = true; const fresh = freshDraft().then((v) => { late = false; return v; });
  const from = (prev) => ({ code: code || (prev && prev.code) || null, text: prev && (!code || prev.code === code) ? prev.text || '' : '', clientId: prev && prev.clientId && (!code || prev.code === code) ? prev.clientId : newId(), creation: creation || !!(prev && prev.creation && prev.code === code) });
  const draft = from(await Promise.race([fresh, new Promise((r) => setTimeout(() => r(localDraft()), 700))]));
  let cards = cardsCache; let q = ''; let sending = false; let err = '';
  const el = document.createElement('div'); el.className = 'st-pop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', tt('Написать историю', 'Write a story'));
  const close = () => { el.remove(); document.body.classList.remove('no-scroll'); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape' && !isViewerOpen()) close(); }; // Esc в полноэкранном просмотре закрывает только просмотр
  const save = () => saveDraft(draft.text.trim() || draft.code ? draft : null);
  const pickHtml = () => {
    const list = (cards || []).filter((c) => !q || c.code.toLowerCase().includes(q) || num(c.code) === q.replace(/^dc-?0*/, '') || String(c.author || '').toLowerCase().includes(q));
    return `<div class="st-bar"><b>${esc(tt('Выберите карту', 'Choose a card'))}</b><button class="icon-btn" type="button" data-x aria-label="${esc(tt('Закрыть', 'Close'))}">${ic.close}</button></div>
      <label class="sr-only" for="st-q">${esc(tt('Поиск по номеру карты', 'Search by card number'))}</label>
      <input id="st-q" type="search" inputmode="numeric" placeholder="${esc(tt('Номер карты', 'Card number'))}" value="${esc(q)}" autocomplete="off">
      ${cards ? (list.length ? `<div class="grid st-grid">${list.map((c) => `<button class="tile" type="button" data-pick="${esc(c.code)}" aria-label="${esc(tt('Карта', 'Card') + ' ' + c.code)}"><img src="${esc(c.thumb)}" alt="" loading="lazy" width="${c.width}" height="${c.height}"></button>`).join('')}</div>`
        : `<p class="muted">${esc(tt('Ничего не нашлось.', 'Nothing found.'))}</p>`) : `<div class="grid st-grid st-skel" aria-busy="true" aria-label="${esc(tt('Карты загружаются', 'Cards are loading'))}">${'<span class="tile st-ph"></span>'.repeat(12)}</div>`}`;
  };
  // 12.12.2026: сверху вниз — заголовок, крупная карта целиком (нажатие — полноэкранный просмотр), поле в две строки, растущее
  // с текстом, «Опубликовать», под ним «Другая карта». Без номера карты и поясняющего текста — приглашение в подсказке поля.
  const formHtml = () => {
    const c = (cards || []).find((x) => x.code === draft.code) || { code: draft.code, thumb: '' };
    const ratio = c.width && c.height ? `${c.width} / ${c.height}` : '7 / 12';
    return `<div class="st-bar"><b>${esc(draft.creation ? tt('От автора', 'From the author') : tt('Написать историю', 'Write a story'))}</b><button class="icon-btn" type="button" data-x aria-label="${esc(tt('Закрыть', 'Close'))}">${ic.close}</button></div>
      ${c.thumb ? `<button class="st-card" type="button" data-zoom style="aspect-ratio:${esc(ratio)}" aria-label="${esc(tt('Открыть карту на весь экран', 'Open the card full screen'))}"><img src="${esc(c.thumb)}" alt="" width="${esc(String(c.width || 7))}" height="${esc(String(c.height || 12))}"></button>` : ''}
      <form id="st-f" class="stack st-form" novalidate>
        <label class="sr-only" for="st-text">${esc(tt('Ваша история', 'Your story'))}</label>
        <textarea id="st-text" rows="2" maxlength="6000" placeholder="${esc(tt('Ваша история, воспоминания или размышления', 'Your story, memories or reflections'))}">${esc(draft.text)}</textarea>
        <p class="form-error" role="alert" id="st-err">${esc(err)}</p>
        <div><button class="btn yellow" type="submit" ${sending ? 'disabled aria-busy="true"' : ''}>${esc(sending ? tt('Публикуем…', 'Publishing…') : tt('Опубликовать', 'Publish'))}</button></div>
        ${draft.creation ? '' : `<div><button class="linkbtn st-other" type="button" data-change>${esc(tt('Другая карта', 'Another card'))}</button></div>`}
      </form>`;
  };
  // поле растёт вместе с текстом (до половины экрана, дальше — прокрутка внутри)
  const grow = (ta) => { ta.style.height = 'auto'; const max = Math.round(window.innerHeight * 0.5); ta.style.height = Math.min(ta.scrollHeight + 2, max) + 'px'; ta.style.overflowY = ta.scrollHeight + 2 > max ? 'auto' : 'hidden'; };
  const draw = () => {
    const keep = document.activeElement && document.activeElement.id; const pos = keep === 'st-q' || keep === 'st-text' ? document.activeElement.selectionStart : null;
    el.innerHTML = `<div class="st-pop-in">${draft.code ? formHtml() : pickHtml()}</div>`;
    if (keep) { const f = el.querySelector('#' + keep); if (f) { f.focus({ preventScroll: true }); if (pos != null && f.setSelectionRange) try { f.setSelectionRange(pos, pos); } catch { /* */ } } }
    wire();
  };
  const wire = () => {
    el.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', close));
    const sq = el.querySelector('#st-q'); if (sq) sq.addEventListener('input', () => { q = sq.value.trim().toLowerCase(); draw(); });
    el.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { draft.code = b.dataset.pick; save(); draw(); const t = el.querySelector('#st-text'); if (t) t.focus(); }));
    const ch = el.querySelector('[data-change]'); if (ch) ch.addEventListener('click', () => { draft.code = null; draw(); });
    const ta = el.querySelector('#st-text'); if (ta) { grow(ta); ta.addEventListener('input', () => { draft.text = ta.value; save(); grow(ta); }); }
    const zm = el.querySelector('[data-zoom]');
    if (zm) zm.addEventListener('click', () => {
      const c = (cards || []).find((x) => x.code === draft.code); if (!c) return;
      // окно написания прячется на время просмотра и возвращается с тем же текстом (draft.text в памяти и в черновике)
      el.hidden = true;
      openViewer({ cards: [{ code: '', thumb: c.thumb, full: c.full || c.thumb, width: c.width, height: c.height }], index: 0, mode: 'admin',
        onClose: () => { if (!el.isConnected) return; el.hidden = false; document.body.classList.add('no-scroll'); const b = el.querySelector('[data-zoom]'); if (b) b.focus({ preventScroll: true }); } });
    });
    const f = el.querySelector('#st-f');
    if (f) f.addEventListener('submit', async (e) => {
      e.preventDefault(); if (sending) return;
      if (!draft.text.trim()) { err = tt('Напишите историю — пустую опубликовать нельзя.', 'Write your story — an empty one can’t be published.'); draw(); return; }
      save();
      if (!session.user) { // вход с возвратом к этой карте; текст остаётся в черновике этого браузера
        ctx.navigate('/login?next=' + encodeURIComponent(`/stories?card=${draft.code}&write=1`)); close(); return;
      }
      sending = true; err = ''; draw();
      try {
        await api('/api/stories', { method: 'POST', body: { code: draft.code, text: draft.text, clientId: draft.clientId, creation: draft.creation } });
        const done = draft.code; saveDraft(null); close(); actNote(tt('История опубликована', 'Story published'));
        // 12.12.2026: открыли со страницы карты, но выбрали другую — ведём на страницу той карты, к которой ушла история
        if (code && done !== code) ctx.navigate('/stories/' + done);
        else if (onDone) onDone(done);
      } catch (x) {
        sending = false;
        err = x.code === 'creation_exists' ? tt('У этой карты уже есть рассказ «От автора» — его можно изменить.', 'This card already has a text “From the author” — you can edit it.')
          : `${errorText(x)} ${tt('Текст сохранён — попробуйте ещё раз.', 'Your text is kept — please try again.')}`;
        draw();
      }
    });
  };
  if (!cards && !draft.code) { cards = await Promise.race([loadCards().catch(() => null), new Promise((r) => setTimeout(() => r(null), 400))]); }
  document.body.appendChild(el); document.body.classList.add('no-scroll'); document.addEventListener('keydown', onKey);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  draw();
  if (late) { const was = draft.text; fresh.then((v) => { if (el.isConnected && !sending && draft.text === was && v && v.text && v.text !== was) { Object.assign(draft, from(v)); draw(); } }); }
  if (!cards) {
    loadCards().then((list) => { cards = list; if (el.isConnected && !el.querySelector('#st-text:focus')) draw(); })
      .catch((x) => { if (!draft.code) { cards = []; actNote(errorText(x), { error: true }); if (el.isConnected) draw(); } });
  }
}

// ---------- список карт с историями ----------
// Фильтр «Все / От автора / Истории участников» (06.12.2026): «Все» — карты со счётчиками; два других — лента материалов
// с типом и рассказчиком. Переключение — без перезагрузки страницы (адрес обновляется через replaceState).
const KINDS = [['', 'Все', 'All'], ['author', 'От автора', 'From the author'], ['participants', 'Истории участников', 'Participants’ stories']];
const typePill = (s) => (s.creation ? `<span class="pill st-creation">${esc(tt('От автора', 'From the author'))}</span>`
  : s.byCardAuthor ? `<span class="pill">${esc(tt('Автор карты', 'Card author'))}</span>` : '');
export async function page(ctx) {
  prefetchCards();
  // возврат после входа: «/stories?card=…&write=1» — открыть ту же карту с сохранённым текстом
  const want = ctx.query.get('card');
  if (want && /^DC-\d{4,6}$/.test(want)) { ctx.navigate(`/stories/${want}?write=1`, { replace: true }); return; }
  let kind = KINDS.some((k) => k[0] === ctx.query.get('kind')) ? ctx.query.get('kind') : '';
  loading(ctx.main);
  const fetchKind = (k) => api('/api/stories' + (k ? '?kind=' + k : ''));
  let d;
  try { d = await fetchKind(kind); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  // 09.12.2026: фильтр с нулевым счётчиком не показываем (выбранный по адресу — оставляем); остался один «Все» — без переключателя
  const kindCount = (k) => (d.totals ? (k === 'author' ? d.totals.author : d.totals.participants) : 1);
  const segHtml = () => {
    const shown = KINDS.filter(([k]) => !k || k === kind || kindCount(k) > 0);
    if (shown.length < 2) return '';
    return `<div class="seg st-kinds" role="radiogroup" aria-label="${esc(tt('Какие истории показать', 'Which stories to show'))}">${shown.map(([k, ru, en]) => `<button type="button" role="radio" data-kind="${k}" aria-checked="${kind === k}">${esc(tt(ru, en))}${k && d.totals ? ` <span class="st-n">${kindCount(k)}</span>` : ''}</button>`).join('')}</div>`;
  };
  const listHtml = () => {
    if (!kind) {
      return d.cards.length ? `<div class="grid st-list">${d.cards.map((c) => `<a class="tile st-tile" href="${u('/stories/' + c.code)}" aria-label="${esc(tt('Карта', 'Card') + ' ' + c.code + ', ' + countText(c.count))}">
        <img src="${esc(c.thumb)}" alt="" loading="lazy" width="${c.width}" height="${c.height}"><span class="st-count">${esc(countText(c.count))}</span></a>`).join('')}</div>`
        : `<div class="empty stack st-empty"><b>${esc(tt('Историй пока нет', 'No stories yet'))}</b><span class="small">${esc(tt('Выберите любую карту из галереи и расскажите, что она вам напомнила.', 'Pick any card from the gallery and tell what it reminds you of.'))}</span></div>`;
    }
    const items = d.items || [];
    if (!items.length) return `<div class="empty stack st-empty"><b>${esc(tt('Историй пока нет', 'No stories yet'))}</b><span class="small">${esc(kind === 'author' ? tt('Авторы пока не добавили свои рассказы.', 'Authors have not added their texts yet.') : tt('Участники пока не рассказали свои истории.', 'Participants have not shared their stories yet.'))}</span></div>`;
    return `<ul class="st-feed">${items.map((s) => `<li><a class="st-feed-item" href="${u(s.creation ? `/stories/${s.code}?tab=author` : `/stories/${s.code}#s-${s.id}`)}">
        <img src="${esc(s.thumb)}" alt="" loading="lazy"><span class="st-feed-b"><span class="st-head">${typePill(s)}<b>${esc(s.author)}</b><span class="small muted">${esc(tt('Карта', 'Card'))} №${esc(num(s.code))}</span></span>
        <span class="small">${esc(s.excerpt)}</span></span></a></li>`).join('')}</ul>`;
  };
  ctx.main.innerHTML = `<div class="wrap page stack st-page">
    <div class="page-head"><h1>${esc(tt('Карты с историями', 'Cards with stories'))}</h1><p class="sub">${esc(SUB())}</p></div>
    <div class="st-write"><button class="btn y-outline" type="button" data-write>${ic.plus || '+'} ${esc(tt('Написать историю', 'Write a story'))}</button></div>
    <div id="st-seg">${segHtml()}</div>
    <div id="st-res" aria-live="polite">${listHtml()}</div>
  </div>`;
  ctx.main.querySelector('[data-write]').addEventListener('click', () => openWriter(ctx, { onDone: (code) => ctx.navigate('/stories/' + code) }));
  let seq = 0; // быстрые переключения: показываем только ответ на последний выбор
  ctx.main.querySelector('#st-seg').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-kind]'); if (!b || b.dataset.kind === kind) return;
    kind = b.dataset.kind; const my = ++seq;
    ctx.main.querySelectorAll('#st-seg [data-kind]').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.kind === kind)));
    const res = ctx.main.querySelector('#st-res'); res.setAttribute('aria-busy', 'true'); res.style.minHeight = res.offsetHeight + 'px';
    try { const nd = await fetchKind(kind); if (my !== seq || !ctx.alive()) return; d = nd; res.innerHTML = listHtml(); }
    catch (x) { if (my === seq) actNote(errorText(x), { error: true }); }
    res.removeAttribute('aria-busy'); requestAnimationFrame(() => { res.style.minHeight = ''; });
    try { const url = new URL(location.href); if (kind) url.searchParams.set('kind', kind); else url.searchParams.delete('kind'); history.replaceState(history.state, '', url); } catch { /* */ }
  });
}

// ---------- страница одной карты ----------
// Вкладки «Истории участников» (по умолчанию) / «От автора» (06.12.2026): текст автора карты не теряется среди новых историй.
// Переключение — без перезагрузки и без перерисовки изображения: меняется только панель историй.
export async function card(ctx, code) {
  prefetchCards();
  loading(ctx.main);
  let d;
  const load = async () => { d = await api('/api/stories/' + encodeURIComponent(code)); };
  try { await load(); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  let editing = null; let editText = '';
  const hashId = Number((location.hash.match(/^#s-(\d+)$/) || [])[1]) || null;
  let tab = ctx.query.get('tab') === 'author' || (hashId && d.authorStory && d.authorStory.id === hashId) ? 'author' : 'people';
  const tr = (s) => `https://translate.google.com/?sl=auto&tl=${tt('ru', 'en')}&text=${encodeURIComponent(s.text)}&op=translate`;
  const storyHtml = (s) => `<article class="st-item ${s.creation ? 'creation' : ''}" id="s-${s.id}">
      <header class="st-head">${typePill(s)}<b>${esc(s.author)}</b><time datetime="${esc(s.createdAt)}">${esc(when(s.createdAt))}</time>${s.editedAt ? `<span class="small muted">· ${esc(tt('изменено', 'edited'))}</span>` : ''}${s.hidden ? `<span class="pill red">${esc(tt('скрыто модератором — видно только вам', 'hidden by a moderator — only you can see it'))}</span>` : ''}</header>
      ${editing === s.id ? `<form class="stack" data-edit-f="${s.id}" style="gap:8px"><label class="sr-only" for="st-e${s.id}">${esc(tt('Текст', 'Text'))}</label><textarea id="st-e${s.id}" rows="7" maxlength="6000">${esc(editText)}</textarea>
          <div class="row"><button class="btn yellow sm" type="submit">${esc(tt('Сохранить', 'Save'))}</button><button class="btn light sm" type="button" data-cancel>${esc(tt('Отмена', 'Cancel'))}</button></div></form>`
        : `<p class="st-text">${esc(s.text)}</p>`}
      <div class="st-acts small">${s.mine ? `<button class="linkbtn" type="button" data-edit="${s.id}">${esc(tt('Изменить', 'Edit'))}</button><button class="linkbtn" type="button" data-del="${s.id}">${esc(tt('Удалить', 'Delete'))}</button>`
        : `<a class="linkbtn" href="${esc(tr(s))}" target="_blank" rel="noopener noreferrer">${esc(tt('Перевести', 'Translate'))}</a><button class="linkbtn muted" type="button" data-report="${s.id}">${esc(tt('Пожаловаться', 'Report'))}</button>`}</div>
    </article>`;
  const people = () => [...d.stories, ...d.ownHidden];
  const authorOne = () => d.authorStory || d.authorHidden;
  const panelHtml = () => {
    if (tab === 'author') {
      const a = authorOne();
      if (a) return `<div class="st-items">${storyHtml(a)}</div>`;
      return `<div class="st-empty-author stack" style="gap:8px"><p class="muted" style="margin:0">${esc(tt('Автор пока не добавил свой рассказ.', 'The author has not added their text yet.'))}</p>
        ${d.canCreation ? `<div><button class="btn light sm" type="button" data-creation>${esc(tt('Добавить рассказ', 'Add your text'))}</button></div>` : ''}</div>`;
    }
    const all = people();
    return all.length ? `<div class="st-items">${all.map(storyHtml).join('')}</div>` : `<p class="muted">${esc(tt('Историй участников пока нет.', 'No participants’ stories yet.'))}</p>`;
  };
  const tabsHtml = () => `<div class="seg st-tabs" role="tablist" aria-label="${esc(tt('Истории у карты', 'Stories for the card'))}">
      <button type="button" role="tab" id="st-t-people" aria-controls="st-panel" aria-selected="${tab === 'people'}" tabindex="${tab === 'people' ? 0 : -1}" data-tab="people">${esc(tt('Истории участников', 'Participants’ stories'))}</button>
      <button type="button" role="tab" id="st-t-author" aria-controls="st-panel" aria-selected="${tab === 'author'}" tabindex="${tab === 'author' ? 0 : -1}" data-tab="author">${esc(tt('От автора', 'From the author'))}</button></div>`;
  const draw = () => {
    ctx.main.innerHTML = `<div class="wrap page narrow stack st-page">
      <div class="page-head"><p class="eyebrow">${esc(tt('Карты с историями', 'Cards with stories'))}</p><h1>${esc(tt('Карта', 'Card'))} №${esc(num(d.card.code))}</h1></div>
      <figure class="st-card"><img src="${esc(d.card.full || d.card.thumb)}" alt="${esc(tt('Карта', 'Card') + ' ' + d.card.code)}" width="${d.card.width}" height="${d.card.height}">${d.card.author ? `<figcaption class="small muted">${esc(d.card.author)}</figcaption>` : ''}</figure>
      <div class="row wrap"><button class="btn yellow" type="button" data-write>${ic.plus || '+'} ${esc(tt('Написать историю', 'Write a story'))}</button></div>
      <div id="st-tabs">${tabsHtml()}</div>
      <div id="st-panel" role="tabpanel" aria-labelledby="st-t-${tab}">${panelHtml()}</div>
    </div>`;
    wire();
  };
  // только вкладки и панель: изображение и шапка страницы не перерисовываются (без мигания и скачков)
  const drawPanel = () => {
    const tb = ctx.main.querySelector('#st-tabs'); const pn = ctx.main.querySelector('#st-panel');
    if (!tb || !pn) { draw(); return; }
    pn.style.minHeight = pn.offsetHeight + 'px';
    tb.innerHTML = tabsHtml(); pn.setAttribute('aria-labelledby', 'st-t-' + tab); pn.innerHTML = panelHtml(); wirePanel();
    requestAnimationFrame(() => { pn.style.minHeight = ''; });
  };
  const reload = async () => { try { await load(); } catch (e) { actNote(errorText(e), { error: true }); } if (ctx.alive()) drawPanel(); };
  const setTab = (t) => {
    if (t === tab) return; tab = t; editing = null; drawPanel();
    try { const url = new URL(location.href); if (tab === 'author') url.searchParams.set('tab', 'author'); else url.searchParams.delete('tab'); url.hash = ''; history.replaceState(history.state, '', url); } catch { /* */ }
  };
  const wirePanel = () => {
    const $ = (q) => ctx.main.querySelector(q);
    ctx.main.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
    const tl = $('#st-tabs [role=tablist]');
    if (tl) tl.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setTab(tab === 'people' ? 'author' : 'people'); const f = $(`[data-tab="${tab}"]`); if (f) f.focus(); } });
    const cr = $('[data-creation]'); if (cr) cr.addEventListener('click', () => openWriter(ctx, { code: d.card.code, creation: true, onDone: reload }));
    ctx.main.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { const s = [...people(), authorOne()].find((x) => x && x.id === Number(b.dataset.edit)); if (!s) return; editing = s.id; editText = s.text; drawPanel(); }));
    const cancel = $('[data-cancel]'); if (cancel) cancel.addEventListener('click', () => { editing = null; drawPanel(); });
    ctx.main.querySelectorAll('[data-edit-f]').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault(); const ta = f.querySelector('textarea'); editText = ta.value;
      if (!editText.trim()) { actNote(tt('Пустой текст сохранить нельзя.', 'An empty text can’t be saved.')); return; }
      try { await api('/api/stories/' + f.dataset.editF, { method: 'PATCH', body: { text: editText } }); editing = null; actNote(tt('Сохранено', 'Saved')); await reload(); }
      catch (x) { actNote(`${errorText(x)} ${tt('Текст на месте — можно повторить.', 'Your text is kept — you can retry.')}`, { error: true }); }
    }));
    ctx.main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(tt('Удалить? Этот текст больше не увидят читатели.', 'Delete? Readers will no longer see this text.'))) return;
      try {
        await api('/api/stories/' + b.dataset.del, { method: 'DELETE' }); actNote(tt('Удалено', 'Deleted'));
        await load().catch(() => {});
        if (!d || (!d.stories.length && !d.ownHidden.length && !authorOne() && !d.isCardAuthor)) { ctx.navigate('/stories'); return; }
        drawPanel();
      } catch (x) { actNote(errorText(x), { error: true }); }
    }));
    ctx.main.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', async () => {
      const reason = prompt(tt('Что не так с этой историей? (по желанию)', 'What is wrong with this story? (optional)'), '');
      if (reason === null) return;
      try { const r = await api(`/api/stories/${b.dataset.report}/complaints`, { method: 'POST', body: { reason } }); actNote(r.repeated ? tt('Вы уже сообщили об этой истории', 'You have already reported this story') : tt('Спасибо, кураторы посмотрят', 'Thank you, curators will take a look')); }
      catch (x) { actNote(errorText(x), { error: true }); }
    }));
  };
  const wire = () => {
    ctx.main.querySelector('[data-write]').addEventListener('click', () => openWriter(ctx, { code: d.card.code, onDone: async () => { tab = 'people'; await reload(); } }));
    wirePanel();
  };
  draw();
  if (ctx.query.get('write') === '1') openWriter(ctx, { code: d.card.code, onDone: reload });
  if (hashId) { const t = ctx.main.querySelector('#s-' + hashId); if (t) t.scrollIntoView({ block: 'center' }); }
}

// ---------- текст «От автора» у своей работы (кабинет автора) ----------
/** Блок на странице работы: до публикации карты — сохраняется у работы, после — публикуется в разделе. */
export async function mountCreation(host, workId) {
  let d; try { d = await api(`/api/artist/works/${workId}/story`); } catch { return; }
  let text = d.published ? (d.story ? d.story.text : '') : d.pending;
  let busy = false; let msg = '';
  const draw = () => {
    host.innerHTML = `<section class="card-ui flat stack st-work" style="gap:8px"><h2 style="margin:0;font-size:1.1rem">${esc(tt('От автора', 'From the author'))} <span class="small muted">· ${esc(tt('по желанию', 'optional'))}</span></h2>
      <p class="small muted" style="margin:0">${esc(AUTHOR_INVITE())}
        ${d.published ? (d.story ? ` <a href="${u('/stories/' + d.code)}">${esc(tt('Открыть в «Картах с историями»', 'Open in “Cards with stories”'))}</a>` : '') : ' ' + esc(tt('Его увидят в «Картах с историями» после публикации карты.', 'It will appear in “Cards with stories” once the card is published.'))}</p>
      ${d.otherAuthor ? `<p class="small">${esc(tt('У этой карты уже есть рассказ «От автора».', 'This card already has a text “From the author”.'))}</p>` : `
      ${d.story && d.story.hidden ? `<p class="small warn">${esc(tt('Скрыта модератором — читатели её не видят.', 'Hidden by a moderator — readers can’t see it.'))}</p>` : ''}
      <label class="sr-only" for="st-w">${esc(tt('От автора', 'From the author'))}</label>
      <textarea id="st-w" rows="5" maxlength="6000">${esc(text)}</textarea>
      <p class="form-error" role="alert">${esc(msg)}</p>
      <div class="row"><button class="btn sm" type="button" id="st-wsave" ${busy ? 'disabled' : ''}>${esc(tt('Сохранить', 'Save'))}</button>
        ${text ? `<button class="btn light sm" type="button" id="st-wdel" ${busy ? 'disabled' : ''}>${esc(tt('Удалить', 'Delete'))}</button>` : ''}</div>`}</section>`;
    const ta = host.querySelector('#st-w'); if (ta) ta.addEventListener('input', () => { text = ta.value; });
    const go = async (t) => {
      busy = true; msg = ''; draw();
      try { await api(`/api/artist/works/${workId}/story`, { method: 'PUT', body: { text: t } }); d = await api(`/api/artist/works/${workId}/story`); text = d.published ? (d.story ? d.story.text : '') : d.pending; actNote(tt('Сохранено', 'Saved')); }
      catch (x) { msg = `${errorText(x)} ${tt('Текст на месте — можно повторить.', 'Your text is kept — you can retry.')}`; }
      busy = false; draw();
    };
    const sv = host.querySelector('#st-wsave'); if (sv) sv.addEventListener('click', () => go(text));
    const dl = host.querySelector('#st-wdel'); if (dl) dl.addEventListener('click', () => { if (confirm(tt('Удалить рассказ «От автора»?', 'Delete the text “From the author”?'))) { text = ''; go(''); } });
  };
  draw();
}
