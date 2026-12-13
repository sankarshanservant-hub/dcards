// Раздел «Отзывы» (UX-аудит 12.12.2026, п.9): /feedback — список отзывов, опубликованных администратором, и «＋ Оставить отзыв»;
// /feedback/new — форма отзыва о проекте; /feedback/m/<id> — отзыв о прошедшей встрече (кнопка на странице встречи, ссылка и QR
// у фасилитатора). Без регистрации: текст и, по желанию, имя. Отзыв о проекте видит администратор; с разрешения участника
// администратор может его опубликовать. Отзыв о встрече видят её фасилитатор и администратор.
import { esc, tt, u, api, errorText, fmtTz, shareLink, actNote } from '../util.js';
import { loading, failed, showQr, ic } from '../ui.js';

const MAX = 4000;

/** Список «Отзывы». */
export async function list(ctx) {
  const head = `<header class="page-head"><h1>${esc(tt('Отзывы', 'Feedback'))}</h1></header>
    <div><a class="btn yellow sf-add" href="${u('/feedback/new')}">${ic.plus} <span>${esc(tt('Оставить отзыв', 'Leave feedback'))}</span></a></div>`;
  ctx.main.innerHTML = `<article class="wrap page narrow stack sf-page">${head}<div id="sfl" aria-busy="true"></div></article>`;
  let items;
  try { items = (await api('/api/site-feedback/public')).items; } catch (e) { if (!ctx.alive()) return; return failed(ctx.main.querySelector('#sfl'), e, ctx.rerender); }
  if (!ctx.alive()) return;
  const box = ctx.main.querySelector('#sfl'); box.removeAttribute('aria-busy');
  box.innerHTML = items.length
    ? `<ul class="sf-pub">${items.map((x) => `<li><p>${esc(x.text)}</p>${x.name ? `<span class="small muted">${esc(x.name)}</span>` : ''}</li>`).join('')}</ul>`
    : `<p class="empty">${esc(tt('Опубликованных отзывов пока нет', 'No published feedback yet'))}</p>`;
}

// поле растёт по содержимому: начальная высота — две строки, при удалении текста снова две
function grow(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.max(ta.scrollHeight + (ta.offsetHeight - ta.clientHeight), 0) + 'px';
}

/** Форма: отзыв о проекте (dateId = null) или о прошедшей встрече. */
export async function page(ctx, dateId) {
  let meeting = null;
  if (dateId) {
    loading(ctx.main);
    try { meeting = await api(`/api/site-feedback/meeting/${dateId}`); } catch (e) {
      if (!ctx.alive()) return;
      if (e.status === 404) {
        ctx.main.innerHTML = `<div class="wrap page narrow stack"><div class="empty stack" style="justify-items:center">
          <b>${esc(tt('Отзыв об этой встрече оставить нельзя', 'Feedback for this meeting is not available'))}</b>
          <p class="small muted" style="margin:0">${esc(tt('Отзыв принимается после начала встречи.', 'Feedback opens once the meeting has started.'))}</p>
          <a class="btn sm" href="${u('/feedback')}">${esc(tt('Отзывы', 'Feedback'))}</a></div></div>`;
        return;
      }
      return failed(ctx.main, e, ctx.rerender);
    }
    if (!ctx.alive()) return;
  }
  const draft = { name: '', text: '', pub: false };
  let sending = false; let done = false;
  const when = meeting ? fmtTz(meeting.startsAt, meeting.timezone, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const head = meeting ? `<header class="page-head"><p class="eyebrow">${esc(tt('Отзыв о встрече', 'Meeting feedback'))}</p><h1>${esc(meeting.title)}</h1><p class="muted" style="margin:0">${esc(when)}</p></header>` : '';
  const who = () => (meeting
    ? tt('Отзыв увидят только фасилитатор встречи и администратор.', 'Only the meeting facilitator and the administrator will see it.')
    : draft.pub ? tt('Администратор проекта сможет опубликовать ваш отзыв.', 'The project administrator will be able to publish your feedback.')
      : tt('Отзыв увидит только администратор проекта.', 'Only the project administrator will see it.'));
  // «Ваш отзыв» — первая и единственная подпись над полем; у формы о проекте она же заголовок страницы
  const label = `<label for="sf-text">${esc(tt('Ваш отзыв', 'Your feedback'))}</label>`;
  const draw = () => {
    ctx.main.innerHTML = `<article class="wrap page narrow stack sf-page">${head}<div id="sfbox"></div></article>`;
    const box = ctx.main.querySelector('#sfbox');
    if (done) { // только отзыв о встрече: о проекте после отправки возвращаемся в «Отзывы»
      box.innerHTML = `<div class="notice green sf-done" role="status" tabindex="-1"><b>${esc(tt('Спасибо за отзыв!', 'Thank you for your feedback!'))}</b>
        <p class="small" style="margin:4px 0 0">${esc(who())}</p></div>
        <div class="row" style="margin-top:14px;gap:10px;flex-wrap:wrap"><button class="btn light sm" type="button" id="sfmore">${esc(tt('Написать ещё', 'Write more'))}</button>
        <a class="btn sm" href="${u('/')}">${esc(tt('На главную', 'Home'))}</a></div>`;
      box.querySelector('#sfmore').addEventListener('click', () => { done = false; draft.text = ''; draw(); });
      box.querySelector('.sf-done').focus();
      return;
    }
    box.innerHTML = `<form class="form sf-form" id="sff" novalidate>
      <div class="stack" style="gap:6px">${meeting ? `<span class="field sf-label">${label}</span>` : `<h1 class="sf-title">${label}</h1>`}
        <textarea id="sf-text" name="text" rows="2" maxlength="${MAX}" aria-describedby="h-sft e-sft">${esc(draft.text)}</textarea>
        <span class="small muted" id="h-sft" aria-live="polite">${esc(who())}</span><p class="field-error" id="e-sft"></p></div>
      ${meeting ? '' : `<label class="check"><input type="checkbox" name="pub" id="sf-pub" ${draft.pub ? 'checked' : ''}> <span>${esc(tt('Разрешаю сделать отзыв публичным', 'I allow this feedback to be made public'))}</span></label>`}
      <div class="stack" style="gap:6px"><label class="field" for="sf-name">${esc(tt('Имя (по желанию)', 'Name (optional)'))}</label>
        <input id="sf-name" type="text" name="name" maxlength="80" autocomplete="name" value="${esc(draft.name)}"></div>
      <p class="form-error" role="alert" id="sferr"></p>
      <div><button class="btn yellow" type="submit" ${sending ? 'disabled aria-busy="true"' : ''}>${esc(sending ? tt('Отправляем…', 'Sending…') : tt('Отправить', 'Send'))}</button></div></form>`;
    const f = box.querySelector('#sff');
    const ta = f.querySelector('#sf-text'); grow(ta);
    ta.addEventListener('input', () => grow(ta));
    const onResize = () => { if (ta.isConnected) grow(ta); else window.removeEventListener('resize', onResize); };
    window.addEventListener('resize', onResize);
    f.addEventListener('input', () => { draft.text = f.text.value; draft.name = f.name.value; });
    const pub = f.querySelector('#sf-pub');
    if (pub) pub.addEventListener('change', () => { draft.pub = pub.checked; box.querySelector('#h-sft').textContent = who(); });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (sending) return;
      const errEl = box.querySelector('#e-sft');
      errEl.textContent = ''; ta.removeAttribute('aria-invalid'); box.querySelector('#sferr').textContent = '';
      if (!ta.value.trim()) { errEl.textContent = tt('Напишите пару слов.', 'Write a few words.'); ta.setAttribute('aria-invalid', 'true'); ta.focus(); return; }
      sending = true; const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = tt('Отправляем…', 'Sending…');
      try {
        await api('/api/site-feedback', { method: 'POST', body: { dateId: meeting ? meeting.dateId : null, name: f.name.value, text: ta.value, publicOk: !meeting && !!(pub && pub.checked) } });
        sending = false;
        if (!meeting) { ctx.navigate('/feedback'); actNote(tt('Спасибо, отзыв отправлен', 'Thank you, your feedback has been sent')); return; }
        done = true; draw(); actNote(tt('Спасибо, отзыв отправлен', 'Thank you, your feedback has been sent'));
      } catch (err) { // форма остаётся открытой, введённое — на месте
        sending = false; btn.disabled = false; btn.removeAttribute('aria-busy'); btn.textContent = tt('Отправить', 'Send');
        box.querySelector('#sferr').textContent = errorText(err);
      }
    });
  };
  draw();
}

/** Ссылка на отзыв о дате встречи — для участников, поэтому на нейтральный адрес. */
export const feedbackLink = (dateId) => shareLink('/feedback/m/' + dateId);

/** Блок фасилитатора на странице прошедшей встречи: ссылка, QR и полученные отзывы. */
export function ownerBlockHtml(dateId, items) {
  const url = feedbackLink(dateId);
  const list = items == null ? `<p class="small muted">${esc(tt('Загружаем отзывы…', 'Loading feedback…'))}</p>`
    : items.length ? `<ul class="sf-list">${items.map((x) => `<li><p>${esc(x.text)}</p><span class="small muted">${esc(x.name || tt('Без имени', 'No name'))} · ${esc(fmtTz(x.createdAt, undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span></li>`).join('')}</ul>`
      : `<p class="small muted" style="margin:0">${esc(tt('Отзывов пока нет.', 'No feedback yet.'))}</p>`;
  return `<div class="card-ui flat sf-owner"><h3 style="margin:0 0 6px">${esc(tt('Отзывы участников', 'Participant feedback'))}${items && items.length ? ` <span class="pill">${items.length}</span>` : ''}</h3>
    <p class="small muted" style="margin:0 0 10px">${esc(tt('Отправьте ссылку участникам или покажите QR в конце встречи. Отзывы видите только вы и администратор.', 'Send the link to participants or show the QR at the end of the meeting. Only you and the administrator see the feedback.'))}</p>
    <div class="sf-link"><input type="text" readonly value="${esc(url)}" aria-label="${esc(tt('Ссылка на отзыв', 'Feedback link'))}" id="sf-url">
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn sm" type="button" data-sf-copy>${esc(tt('Скопировать', 'Copy'))}</button><button class="btn yellow sm" type="button" data-sf-qr>${esc(tt('Показать QR', 'Show QR'))}</button></div></div>
    ${list}</div>`;
}
export function wireOwnerBlock(root, dateId, title) {
  const url = feedbackLink(dateId);
  const c = root.querySelector('[data-sf-copy]');
  if (c) c.addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); actNote(tt('Ссылка скопирована', 'Link copied')); } catch { const i = root.querySelector('#sf-url'); if (i) { i.focus(); i.select(); } } });
  const q = root.querySelector('[data-sf-qr]');
  if (q) q.addEventListener('click', () => showQr(null, tt('Оставьте отзыв', 'Leave feedback') + ' · ' + title, url, u(`/api/site-feedback/meeting/${dateId}/qr.svg`)));
}
