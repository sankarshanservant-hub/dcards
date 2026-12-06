// «Карты с историями» (05.12.2026): отдельный раздел — в основной галерее и просмотре карты истории не показываются.
// Список карт, у которых есть хотя бы одна публичная история; страница карты с историями; «Написать историю» — выбор карты
// здесь же, в разделе (не уводим в галерею). Черновик хранится в этом браузере: при ошибке сети и при входе текст не теряется.
// Тексты людей выводятся только через esc().
import { esc, tt, u, api, toast, errorText, fmtDate } from '../util.js';
import { session, ic, loading, failed } from '../ui.js';

const DRAFT = 'dc_story_draft';
// Список карт для окна выбора (05.12.2026): загружается заранее, при открытии раздела, и запоминается — окно открывается
// сразу с картами, без мигания «Загрузка…». Если сеть медленная — заготовка сетки той же высоты.
let cardsCache = null; let cardsReq = null;
const loadCards = () => { if (cardsCache) return Promise.resolve(cardsCache); if (!cardsReq) cardsReq = api('/api/cards').then((d) => { cardsCache = d.cards; return cardsCache; }).catch((e) => { cardsReq = null; throw e; }); return cardsReq; };
const prefetchCards = () => { loadCards().catch(() => {}); };
const lsGet = () => { try { return JSON.parse(localStorage.getItem(DRAFT) || 'null'); } catch { return null; } };
const lsSet = (v) => { try { if (v) localStorage.setItem(DRAFT, JSON.stringify(v)); else localStorage.removeItem(DRAFT); } catch { /* */ } };
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
const when = (iso) => fmtDate(iso, { day: 'numeric', month: 'long', year: 'numeric' });
const num = (code) => String(code || '').replace(/^DC-0*/, '');
export const SUB = () => tt('Истории, воспоминания и размышления, которыми хочется поделиться, глядя на карту.', 'Stories, memories and reflections you want to share while looking at a card.');
const RULE = () => tt('Пишите о своих впечатлениях и опыте. Не объясняйте другим, что их история говорит о них.', 'Write about your own impressions and experience. Don’t explain to others what their story says about them.');
const countText = (n) => tt(`${n} ${n % 10 === 1 && n % 100 !== 11 ? 'история' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'истории' : 'историй'}`, `${n} ${n === 1 ? 'story' : 'stories'}`);

// ---------- форма: выбранная карта + текст ----------
/** Панель написания истории. Если карта не выбрана — сначала выбор карты внутри раздела. onDone(code) — после публикации. */
async function openWriter(ctx, { code = null, creation = false, onDone } = {}) {
  const prev = lsGet();
  const draft = { code: code || (prev && prev.code) || null, text: prev && (!code || prev.code === code) ? prev.text || '' : '', clientId: prev && prev.clientId && (!code || prev.code === code) ? prev.clientId : newId(), creation: creation || !!(prev && prev.creation && prev.code === code) };
  let cards = cardsCache; let q = ''; let sending = false; let err = '';
  const el = document.createElement('div'); el.className = 'st-pop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', tt('Написать историю', 'Write a story'));
  const close = () => { el.remove(); document.body.classList.remove('no-scroll'); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const save = () => lsSet(draft.text.trim() || draft.code ? draft : null);
  const pickHtml = () => {
    const list = (cards || []).filter((c) => !q || c.code.toLowerCase().includes(q) || num(c.code) === q.replace(/^dc-?0*/, '') || String(c.author || '').toLowerCase().includes(q));
    return `<div class="st-bar"><b>${esc(tt('Выберите карту', 'Choose a card'))}</b><button class="icon-btn" type="button" data-x aria-label="${esc(tt('Закрыть', 'Close'))}">${ic.close}</button></div>
      <label class="sr-only" for="st-q">${esc(tt('Поиск по номеру карты', 'Search by card number'))}</label>
      <input id="st-q" type="search" inputmode="numeric" placeholder="${esc(tt('Номер карты', 'Card number'))}" value="${esc(q)}" autocomplete="off">
      ${cards ? (list.length ? `<div class="grid st-grid">${list.map((c) => `<button class="tile" type="button" data-pick="${esc(c.code)}" aria-label="${esc(tt('Карта', 'Card') + ' ' + c.code)}"><img src="${esc(c.thumb)}" alt="" loading="lazy" width="${c.width}" height="${c.height}"></button>`).join('')}</div>`
        : `<p class="muted">${esc(tt('Ничего не нашлось.', 'Nothing found.'))}</p>`) : `<div class="grid st-grid st-skel" aria-busy="true" aria-label="${esc(tt('Карты загружаются', 'Cards are loading'))}">${'<span class="tile st-ph"></span>'.repeat(12)}</div>`}`;
  };
  const formHtml = () => {
    const c = (cards || []).find((x) => x.code === draft.code) || { code: draft.code, thumb: '' };
    return `<div class="st-bar"><b>${esc(draft.creation ? tt('История создания', 'The story of how it was made') : tt('Написать историю', 'Write a story'))}</b><button class="icon-btn" type="button" data-x aria-label="${esc(tt('Закрыть', 'Close'))}">${ic.close}</button></div>
      <div class="st-chosen">${c.thumb ? `<img src="${esc(c.thumb)}" alt="">` : ''}<span class="small muted">${esc(tt('Карта', 'Card'))} №${esc(num(c.code))}</span>
        ${code ? '' : `<button class="linkbtn small" type="button" data-change>${esc(tt('Другая карта', 'Another card'))}</button>`}</div>
      <form id="st-f" class="stack" style="gap:8px" novalidate>
        <label class="sr-only" for="st-text">${esc(tt('Ваша история', 'Your story'))}</label>
        <p class="small st-rule" id="st-rule">${esc(RULE())}</p>
        <textarea id="st-text" rows="7" maxlength="6000" aria-describedby="st-rule" placeholder="${esc(tt('Ваша история, воспоминание или размышление', 'Your story, memory or reflection'))}">${esc(draft.text)}</textarea>
        <p class="form-error" role="alert" id="st-err">${esc(err)}</p>
        <div><button class="btn yellow" type="submit" ${sending ? 'disabled aria-busy="true"' : ''}>${esc(sending ? tt('Публикуем…', 'Publishing…') : tt('Опубликовать', 'Publish'))}</button></div>
      </form>`;
  };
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
    const ta = el.querySelector('#st-text'); if (ta) ta.addEventListener('input', () => { draft.text = ta.value; save(); });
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
        const done = draft.code; lsSet(null); close(); toast(tt('История опубликована', 'Story published'));
        if (onDone) onDone(done);
      } catch (x) {
        sending = false;
        err = x.code === 'creation_exists' ? tt('У этой карты уже есть история создания — её можно изменить.', 'This card already has a story of how it was made — you can edit it.')
          : `${errorText(x)} ${tt('Текст сохранён — попробуйте ещё раз.', 'Your text is kept — please try again.')}`;
        draw();
      }
    });
  };
  if (!cards && !draft.code) { cards = await Promise.race([loadCards().catch(() => null), new Promise((r) => setTimeout(() => r(null), 400))]); }
  document.body.appendChild(el); document.body.classList.add('no-scroll'); document.addEventListener('keydown', onKey);
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  draw();
  if (!cards) {
    loadCards().then((list) => { cards = list; if (el.isConnected && !el.querySelector('#st-text:focus')) draw(); })
      .catch((x) => { if (!draft.code) { cards = []; toast(errorText(x)); if (el.isConnected) draw(); } });
  }
}

// ---------- список карт с историями ----------
export async function page(ctx) {
  prefetchCards();
  loading(ctx.main);
  let d;
  try { d = await api('/api/stories'); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  // возврат после входа: «/stories?card=…&write=1» — открыть ту же карту с сохранённым текстом
  const want = ctx.query.get('card');
  if (want && /^DC-\d{4,6}$/.test(want)) { ctx.navigate(`/stories/${want}?write=1`, { replace: true }); return; }
  ctx.main.innerHTML = `<div class="wrap page stack st-page">
    <div class="page-head"><h1>${esc(tt('Карты с историями', 'Cards with stories'))}</h1><p class="sub">${esc(SUB())}</p></div>
    <div><button class="btn yellow" type="button" data-write>${ic.plus || '+'} ${esc(tt('Написать историю', 'Write a story'))}</button></div>
    ${d.cards.length ? `<div class="grid st-list">${d.cards.map((c) => `<a class="tile st-tile" href="${u('/stories/' + c.code)}" aria-label="${esc(tt('Карта', 'Card') + ' ' + c.code + ', ' + countText(c.count))}">
        <img src="${esc(c.thumb)}" alt="" loading="lazy" width="${c.width}" height="${c.height}"><span class="st-count">${esc(countText(c.count))}</span></a>`).join('')}</div>`
      : `<div class="empty stack" style="justify-items:start"><b>${esc(tt('Историй пока нет', 'No stories yet'))}</b><span class="small">${esc(tt('Выберите любую карту из галереи и расскажите, что она вам напомнила.', 'Pick any card from the gallery and tell what it reminds you of.'))}</span></div>`}
  </div>`;
  ctx.main.querySelector('[data-write]').addEventListener('click', () => openWriter(ctx, { onDone: (code) => ctx.navigate('/stories/' + code) }));
}

// ---------- страница одной карты ----------
export async function card(ctx, code) {
  prefetchCards();
  loading(ctx.main);
  let d;
  const load = async () => { d = await api('/api/stories/' + encodeURIComponent(code)); };
  try { await load(); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  let editing = null; let editText = '';
  const label = (s) => (s.creation ? `<span class="pill st-creation">${esc(tt('История создания · от автора', 'How it was made · from the author'))}</span>`
    : s.byCardAuthor ? `<span class="pill">${esc(tt('Автор карты', 'Card author'))}</span>` : '');
  const tr = (s) => `https://translate.google.com/?sl=auto&tl=${tt('ru', 'en')}&text=${encodeURIComponent(s.text)}&op=translate`;
  const storyHtml = (s) => `<article class="st-item ${s.creation ? 'creation' : ''}" id="s-${s.id}">
      <header class="st-head">${label(s)}<b>${esc(s.author)}</b><time datetime="${esc(s.createdAt)}">${esc(when(s.createdAt))}</time>${s.editedAt ? `<span class="small muted">· ${esc(tt('изменено', 'edited'))}</span>` : ''}${s.hidden ? `<span class="pill red">${esc(tt('скрыто модератором — видно только вам', 'hidden by a moderator — only you can see it'))}</span>` : ''}</header>
      ${editing === s.id ? `<form class="stack" data-edit-f="${s.id}" style="gap:8px"><label class="sr-only" for="st-e${s.id}">${esc(tt('Текст истории', 'Story text'))}</label><textarea id="st-e${s.id}" rows="7" maxlength="6000">${esc(editText)}</textarea>
          <div class="row"><button class="btn yellow sm" type="submit">${esc(tt('Сохранить', 'Save'))}</button><button class="btn light sm" type="button" data-cancel>${esc(tt('Отмена', 'Cancel'))}</button></div></form>`
        : `<p class="st-text">${esc(s.text)}</p>`}
      <div class="st-acts small">${s.mine ? `<button class="linkbtn" type="button" data-edit="${s.id}">${esc(tt('Изменить', 'Edit'))}</button><button class="linkbtn" type="button" data-del="${s.id}">${esc(tt('Удалить', 'Delete'))}</button>`
        : `<a class="linkbtn" href="${esc(tr(s))}" target="_blank" rel="noopener noreferrer">${esc(tt('Перевести', 'Translate'))}</a><button class="linkbtn muted" type="button" data-report="${s.id}">${esc(tt('Пожаловаться', 'Report'))}</button>`}</div>
    </article>`;
  const draw = () => {
    const all = [...d.stories, ...d.ownHidden];
    ctx.main.innerHTML = `<div class="wrap page narrow stack st-page">
      <div class="page-head"><p class="eyebrow">${esc(tt('Карты с историями', 'Cards with stories'))}</p><h1>${esc(tt('Карта', 'Card'))} №${esc(num(d.card.code))}</h1></div>
      <figure class="st-card"><img src="${esc(d.card.full || d.card.thumb)}" alt="${esc(tt('Карта', 'Card') + ' ' + d.card.code)}" width="${d.card.width}" height="${d.card.height}">${d.card.author ? `<figcaption class="small muted">${esc(d.card.author)}</figcaption>` : ''}</figure>
      <div class="row wrap"><button class="btn yellow" type="button" data-write>${ic.plus || '+'} ${esc(tt('Написать историю', 'Write a story'))}</button>
        ${d.canCreation ? `<button class="btn light" type="button" data-creation>${esc(tt('Добавить историю создания', 'Add how it was made'))}</button>` : ''}</div>
      ${all.length ? `<div class="st-items">${all.map(storyHtml).join('')}</div>` : `<p class="muted">${esc(tt('У этой карты пока нет историй.', 'This card has no stories yet.'))}</p>`}
    </div>`;
    wire();
  };
  const reload = async () => { try { await load(); } catch (e) { toast(errorText(e)); } if (ctx.alive()) draw(); };
  const wire = () => {
    const $ = (q) => ctx.main.querySelector(q);
    $('[data-write]').addEventListener('click', () => openWriter(ctx, { code: d.card.code, onDone: reload }));
    const cr = $('[data-creation]'); if (cr) cr.addEventListener('click', () => openWriter(ctx, { code: d.card.code, creation: true, onDone: reload }));
    ctx.main.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { const s = [...d.stories, ...d.ownHidden].find((x) => x.id === Number(b.dataset.edit)); editing = s.id; editText = s.text; draw(); }));
    const cancel = $('[data-cancel]'); if (cancel) cancel.addEventListener('click', () => { editing = null; draw(); });
    ctx.main.querySelectorAll('[data-edit-f]').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault(); const ta = f.querySelector('textarea'); editText = ta.value;
      if (!editText.trim()) { toast(tt('Пустую историю сохранить нельзя.', 'An empty story can’t be saved.')); return; }
      try { await api('/api/stories/' + f.dataset.editF, { method: 'PATCH', body: { text: editText } }); editing = null; toast(tt('Сохранено', 'Saved')); await reload(); }
      catch (x) { toast(`${errorText(x)} ${tt('Текст на месте — можно повторить.', 'Your text is kept — you can retry.')}`); }
    }));
    ctx.main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm(tt('Удалить историю? Её больше не увидят читатели.', 'Delete the story? Readers will no longer see it.'))) return;
      try { await api('/api/stories/' + b.dataset.del, { method: 'DELETE' }); toast(tt('История удалена', 'Story deleted'));
        await load().catch(() => {}); if (!d || (!d.stories.length && !d.ownHidden.length)) { ctx.navigate('/stories'); return; } draw(); }
      catch (x) { toast(errorText(x)); }
    }));
    ctx.main.querySelectorAll('[data-report]').forEach((b) => b.addEventListener('click', async () => {
      const reason = prompt(tt('Что не так с этой историей? (по желанию)', 'What is wrong with this story? (optional)'), '');
      if (reason === null) return;
      try { const r = await api(`/api/stories/${b.dataset.report}/complaints`, { method: 'POST', body: { reason } }); toast(r.repeated ? tt('Вы уже сообщили об этой истории', 'You have already reported this story') : tt('Спасибо, кураторы посмотрят', 'Thank you, curators will take a look')); }
      catch (x) { toast(errorText(x)); }
    }));
  };
  draw();
  if (ctx.query.get('write') === '1') openWriter(ctx, { code: d.card.code, onDone: reload });
  if (location.hash) { const t = ctx.main.querySelector(location.hash.replace(/[^#\w-]/g, '')); if (t) t.scrollIntoView({ block: 'center' }); }
}

// ---------- история создания у своей работы (кабинет автора) ----------
/** Блок на странице работы: до публикации карты — сохраняется у работы, после — публикуется в разделе. */
export async function mountCreation(host, workId) {
  let d; try { d = await api(`/api/artist/works/${workId}/story`); } catch { return; }
  let text = d.published ? (d.story ? d.story.text : '') : d.pending;
  let busy = false; let msg = '';
  const draw = () => {
    host.innerHTML = `<section class="card-ui flat stack st-work" style="gap:8px"><h2 style="margin:0;font-size:1.1rem">${esc(tt('История к карте', 'A story for the card'))} <span class="small muted">· ${esc(tt('по желанию', 'optional'))}</span></h2>
      <p class="small muted" style="margin:0">${esc(tt('Расскажите, что вдохновило вас на эту карту или как она появилась.', 'Tell what inspired you to make this card or how it came about.'))}
        ${d.published ? (d.story ? ` <a href="${u('/stories/' + d.code)}">${esc(tt('Открыть в «Картах с историями»', 'Open in “Cards with stories”'))}</a>` : '') : ' ' + esc(tt('Её увидят в «Картах с историями» после публикации карты.', 'It will appear in “Cards with stories” once the card is published.'))}</p>
      ${d.otherAuthor ? `<p class="small">${esc(tt('У этой карты уже есть история создания.', 'This card already has a story of how it was made.'))}</p>` : `
      ${d.story && d.story.hidden ? `<p class="small warn">${esc(tt('Скрыта модератором — читатели её не видят.', 'Hidden by a moderator — readers can’t see it.'))}</p>` : ''}
      <label class="sr-only" for="st-w">${esc(tt('История создания', 'The story of how it was made'))}</label>
      <textarea id="st-w" rows="5" maxlength="6000">${esc(text)}</textarea>
      <p class="form-error" role="alert">${esc(msg)}</p>
      <div class="row"><button class="btn sm" type="button" id="st-wsave" ${busy ? 'disabled' : ''}>${esc(tt('Сохранить', 'Save'))}</button>
        ${text ? `<button class="btn light sm" type="button" id="st-wdel" ${busy ? 'disabled' : ''}>${esc(tt('Удалить', 'Delete'))}</button>` : ''}</div>`}</section>`;
    const ta = host.querySelector('#st-w'); if (ta) ta.addEventListener('input', () => { text = ta.value; });
    const go = async (t) => {
      busy = true; msg = ''; draw();
      try { await api(`/api/artist/works/${workId}/story`, { method: 'PUT', body: { text: t } }); d = await api(`/api/artist/works/${workId}/story`); text = d.published ? (d.story ? d.story.text : '') : d.pending; toast(tt('Сохранено', 'Saved')); }
      catch (x) { msg = `${errorText(x)} ${tt('Текст на месте — можно повторить.', 'Your text is kept — you can retry.')}`; }
      busy = false; draw();
    };
    const sv = host.querySelector('#st-wsave'); if (sv) sv.addEventListener('click', () => go(text));
    const dl = host.querySelector('#st-wdel'); if (dl) dl.addEventListener('click', () => { if (confirm(tt('Удалить историю к карте?', 'Delete the story for the card?'))) { text = ''; go(''); } });
  };
  draw();
}
