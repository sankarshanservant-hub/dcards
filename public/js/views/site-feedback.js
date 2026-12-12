// «Оставить отзыв» (12.12.2026): одна форма — о проекте (/feedback, пункт меню) и о прошедшей встрече (/feedback/m/<id>,
// кнопка на странице встречи, ссылка и QR у фасилитатора). Без регистрации: текст и, по желанию, имя. Отзыв закрытый:
// о встрече его видят фасилитатор и администратор, о проекте — администратор.
import { esc, tt, u, api, errorText, fmtTz, shareLink, toast } from '../util.js';
import { session, loading, failed, showQr } from '../ui.js';

const MAX = 4000;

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
          <a class="btn sm" href="${u('/feedback')}">${esc(tt('Отзыв о проекте', 'Feedback about the project'))}</a></div></div>`;
        return;
      }
      return failed(ctx.main, e, ctx.rerender);
    }
    if (!ctx.alive()) return;
  }
  const draft = { name: session.user && !session.user.isDemo ? session.user.publicName || '' : '', text: '' };
  let sending = false; let done = false;
  const when = meeting ? fmtTz(meeting.startsAt, meeting.timezone, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const head = meeting
    ? `<p class="eyebrow">${esc(tt('Отзыв о встрече', 'Meeting feedback'))}</p><h1>${esc(meeting.title)}</h1><p class="muted" style="margin:0">${esc(when)}</p>`
    : `<p class="eyebrow">${esc(tt('Отзыв о проекте', 'Project feedback'))}</p><h1>${esc(tt('Карты Диалога', 'Dialogue Cards'))}</h1>`;
  const who = meeting
    ? tt('Отзыв увидят только фасилитатор встречи и администратор.', 'Only the meeting facilitator and the administrator will see it.')
    : tt('Отзыв увидит только администратор проекта.', 'Only the project administrator will see it.');
  const draw = () => {
    ctx.main.innerHTML = `<article class="wrap page narrow stack sf-page">
      <header class="page-head">${head}</header>
      <div id="sfbox"></div></article>`;
    const box = ctx.main.querySelector('#sfbox');
    if (done) {
      box.innerHTML = `<div class="notice green sf-done" role="status"><b>${esc(tt('Спасибо за отзыв!', 'Thank you for your feedback!'))}</b>
        <p class="small" style="margin:4px 0 0">${esc(who)}</p></div>
        <div class="row" style="margin-top:14px;gap:10px;flex-wrap:wrap"><button class="btn light sm" type="button" id="sfmore">${esc(tt('Написать ещё', 'Write more'))}</button>
        <a class="btn sm" href="${u('/')}">${esc(tt('На главную', 'Home'))}</a></div>`;
      box.querySelector('#sfmore').addEventListener('click', () => { done = false; draft.text = ''; draw(); });
      box.querySelector('.sf-done').focus?.();
      return;
    }
    box.innerHTML = `<form class="form card-ui flat sf-form" id="sff" novalidate>
      <div class="stack" style="gap:6px"><label class="field" for="sf-text">${esc(tt('Ваш отзыв', 'Your feedback'))}</label>
        <textarea id="sf-text" name="text" rows="6" maxlength="${MAX}" placeholder="${esc(tt('Что вам понравилось? Что можно улучшить?', 'What did you like? What could be better?'))}" aria-describedby="h-sft e-sft">${esc(draft.text)}</textarea>
        <span class="small muted" id="h-sft">${esc(who)}</span><p class="field-error" id="e-sft"></p></div>
      <div class="stack" style="gap:6px"><label class="field" for="sf-name">${esc(tt('Имя', 'Name'))} <span class="hint">${esc(tt('необязательно', 'optional'))}</span></label>
        <input id="sf-name" type="text" name="name" maxlength="80" autocomplete="name" value="${esc(draft.name)}"></div>
      <p class="form-error" role="alert" id="sferr"></p>
      <div><button class="btn yellow" type="submit" ${sending ? 'disabled aria-busy="true"' : ''}>${esc(sending ? tt('Отправляем…', 'Sending…') : tt('Отправить', 'Send'))}</button></div>
      <p class="small muted" style="margin:0">${esc(tt('Регистрация не нужна.', 'No account needed.'))}</p></form>`;
    const f = box.querySelector('#sff');
    f.addEventListener('input', () => { draft.text = f.text.value; draft.name = f.name.value; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (sending) return;
      const errEl = box.querySelector('#e-sft');
      errEl.textContent = ''; f.text.removeAttribute('aria-invalid'); box.querySelector('#sferr').textContent = '';
      if (!f.text.value.trim()) { errEl.textContent = tt('Напишите пару слов.', 'Write a few words.'); f.text.setAttribute('aria-invalid', 'true'); f.text.focus(); return; }
      sending = true; const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = tt('Отправляем…', 'Sending…');
      try {
        await api('/api/site-feedback', { method: 'POST', body: { dateId: meeting ? meeting.dateId : null, name: f.name.value, text: f.text.value } });
        sending = false; done = true; draw(); toast(tt('Отзыв отправлен', 'Feedback sent'));
      } catch (err) {
        sending = false; btn.disabled = false; btn.textContent = tt('Отправить', 'Send');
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
  if (c) c.addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); toast(tt('Ссылка скопирована', 'Link copied')); } catch { const i = root.querySelector('#sf-url'); if (i) { i.focus(); i.select(); } } });
  const q = root.querySelector('[data-sf-qr]');
  if (q) q.addEventListener('click', () => showQr(null, tt('Оставьте отзыв', 'Leave feedback') + ' · ' + title, url, u(`/api/site-feedback/meeting/${dateId}/qr.svg`)));
}
