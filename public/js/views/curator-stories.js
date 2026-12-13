// Кабинет куратора → «Истории» (05.12.2026): общая очередь «Новые», «Жалобы», «Проверенные». Все кураторы видят одно
// состояние (сервер); действия независимы: «Проверено», «Скрыть» (с причиной), «Предупредить участника», «Восстановить».
// Если запись уже обработал другой куратор — показываем это, а не затираем его решение.
import { esc, tt, u, api, actNote, errorText, fmtDate } from '../util.js';
import { session, hasRole, needLogin, noRole, loading, failed, demoPill } from '../ui.js';

const when = (iso) => fmtDate(iso, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const key = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
const ACT = { check: ['Проверено', 'Reviewed'], hide: ['Скрыто', 'Hidden'], restore: ['Восстановлено', 'Restored'], warn: ['Предупреждение', 'Warning'], complaints_closed: ['Жалобы закрыты', 'Complaints closed'] };

export async function page(ctx) {
  if (!session.user) return needLogin(ctx.main, tt('Раздел кураторов.', 'Curators’ section.'));
  if (!hasRole('curator')) return noRole(ctx.main, tt('куратор', 'curator'));
  const tab = ['new', 'complaints', 'checked'].includes(ctx.query.get('tab')) ? ctx.query.get('tab') : 'new';
  const filter = ctx.query.get('filter') === 'hidden' ? 'hidden' : '';
  loading(ctx.main);
  let d;
  const load = async () => { d = await api(`/api/curation/stories?tab=${tab}${filter ? '&filter=hidden' : ''}`); };
  try { await load(); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const open = new Map(); // id → 'hide' | 'warn' (форма причины открыта)
  const itemHtml = (s) => `<article class="st-mod ${s.hidden ? 'hidden' : ''}" id="m-${s.id}">
      <a class="st-mod-thumb" href="${u('/stories/' + s.code + '#s-' + s.id)}" aria-label="${esc(tt('Открыть карту и её истории', 'Open the card and its stories'))}">${s.thumb ? `<img src="${esc(s.thumb)}" alt="" loading="lazy">` : ''}</a>
      <div class="st-mod-body">
        <div class="st-head"><b>${esc(s.author)}</b><span class="small muted">${esc(s.code)} · ${esc(when(s.createdAt))}${s.editedAt ? ` · ${esc(tt('изменено', 'edited'))} ${esc(when(s.editedAt))}` : ''}</span>
          ${s.creation ? `<span class="pill st-creation">${esc(tt('От автора', 'From the author'))}</span>` : s.byCardAuthor ? `<span class="pill">${esc(tt('Автор карты', 'Card author'))}</span>` : ''}${demoPill(s.isDemo)}${s.deleted ? `<span class="pill">${esc(tt('удалена автором', 'deleted by the author'))}</span>` : ''}</div>
        <p class="st-text">${esc(s.text)}</p>
        ${s.complaints.length ? `<div class="st-compl small"><b>${esc(tt(`Жалоб: ${s.complaints.length}`, `Complaints: ${s.complaints.length}`))}</b><ul>${s.complaints.map((k) => `<li>${esc(k.reason || tt('без пояснения', 'no comment'))} <span class="muted">· ${esc(when(k.createdAt))}</span></li>`).join('')}</ul></div>` : ''}
        ${s.hidden ? `<p class="small warn" style="margin:0">${esc(tt('Скрыта', 'Hidden'))}: ${esc(s.hiddenReason || '')} · ${esc(s.hiddenBy || '')} · ${esc(when(s.hiddenAt))}</p>` : ''}
        ${s.checked ? `<p class="small muted" style="margin:0">${esc(tt('Проверил(а)', 'Reviewed by'))} ${esc(s.checkedBy || '')} · ${esc(when(s.checkedAt))}</p>` : ''}
        <div class="row st-mod-acts">
          ${!s.checked && !s.hidden ? `<button class="btn yellow sm" type="button" data-act="check" data-id="${s.id}">${esc(tt('Проверено', 'Reviewed'))}</button>` : ''}
          ${tab === 'complaints' ? `<button class="btn light sm" type="button" data-act="close_complaints" data-id="${s.id}">${esc(tt('Нарушения нет — закрыть жалобы', 'No violation — close complaints'))}</button>` : ''}
          ${s.hidden ? `<button class="btn light sm" type="button" data-act="restore" data-id="${s.id}">${esc(tt('Восстановить', 'Restore'))}</button>` : `<button class="btn light sm" type="button" data-form="hide" data-id="${s.id}">${esc(tt('Скрыть', 'Hide'))}</button>`}
          <button class="btn light sm" type="button" data-form="warn" data-id="${s.id}">${esc(tt('Предупредить участника', 'Warn the participant'))}</button>
          <button class="linkbtn small" type="button" data-log="${s.id}">${esc(tt('Журнал', 'Log'))}</button>
        </div>
        ${open.has(s.id) ? `<form class="stack st-reason" data-reason="${open.get(s.id)}" data-id="${s.id}" style="gap:6px">
          <label class="small" for="r-${s.id}">${esc(open.get(s.id) === 'hide' ? tt('Причина скрытия (видят только кураторы и администрация)', 'Reason for hiding (only curators and administration see it)') : tt('Что увидит участник: что исправить', 'What the participant will see: what to fix'))}</label>
          <textarea id="r-${s.id}" rows="2" maxlength="1000" required></textarea>
          <div class="row"><button class="btn sm ${open.get(s.id) === 'hide' ? 'danger' : ''}" type="submit">${esc(open.get(s.id) === 'hide' ? tt('Скрыть историю', 'Hide the story') : tt('Отправить предупреждение', 'Send the warning'))}</button><button class="btn light sm" type="button" data-cancel="${s.id}">${esc(tt('Отмена', 'Cancel'))}</button></div></form>` : ''}
        <div class="st-log small" data-logbox="${s.id}" hidden></div>
      </div></article>`;
  const draw = () => {
    const T = [['new', 'Новые', 'New', d.counts.new], ['complaints', 'Жалобы', 'Complaints', d.counts.complaints], ['checked', 'Проверенные', 'Reviewed', null]];
    ctx.main.innerHTML = `<div class="wrap page stack">
      <div class="page-head"><p class="eyebrow">${esc(tt('Кабинет куратора', 'Curator space'))}</p><h1>${esc(tt('Истории', 'Stories'))}</h1>
        <p class="sub">${esc(tt('Истории публикуются сразу; здесь — общая проверка для всех кураторов.', 'Stories are published right away; this is the shared review for all curators.'))}</p></div>
      <nav class="cur-tabs" role="tablist">${T.map(([k, ru, en, n]) => `<a role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" href="${u('/curator/stories?tab=' + k)}"><span>${esc(tt(ru, en))}</span>${n ? `<span class="room-badge">${n}</span>` : ''}</a>`).join('')}</nav>
      ${tab === 'checked' ? `<div class="seg" role="radiogroup"><a role="radio" aria-checked="${!filter}" class="${!filter ? 'on' : ''}" href="${u('/curator/stories?tab=checked')}">${esc(tt('Проверенные', 'Reviewed'))}</a><a role="radio" aria-checked="${filter === 'hidden'}" class="${filter === 'hidden' ? 'on' : ''}" href="${u('/curator/stories?tab=checked&filter=hidden')}">${esc(tt('Скрытые', 'Hidden'))}</a></div>` : ''}
      ${d.items.length ? `<div class="st-mods">${d.items.map(itemHtml).join('')}</div>` : `<p class="empty">${esc(tab === 'new' ? tt('Новых историй нет — всё проверено.', 'No new stories — all reviewed.') : tab === 'complaints' ? tt('Жалоб нет.', 'No complaints.') : tt('Пока пусто.', 'Nothing here yet.'))}</p>`}
    </div>`;
  };
  const refresh = async () => { try { await load(); } catch (e) { actNote(errorText(e), { error: true }); } if (ctx.alive()) draw(); };
  const act = async (id, action, reason = '') => {
    const s = d.items.find((x) => x.id === Number(id));
    try {
      const r = await api(`/api/curation/stories/${id}/${action}`, { method: 'POST', body: { reason, key: key(), rev: s ? s.rev : null } });
      if (r.already) actNote(r.by ? tt(`Уже обработано: ${r.by}`, `Already handled by ${r.by}`) : tt('Уже обработано другим куратором', 'Already handled by another curator'));
      else actNote(tt('Готово', 'Done'));
      open.delete(Number(id)); await refresh();
    } catch (x) {
      if (x.code === 'stale') { actNote(tt('Автор изменил текст — перечитайте его.', 'The author changed the text — please read it again.')); await refresh(); return; }
      actNote(errorText(x), { error: true });
    }
  };
  ctx.main.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-act]'); if (a) { a.disabled = true; await act(a.dataset.id, a.dataset.act); return; }
    const f = e.target.closest('[data-form]'); if (f) { open.set(Number(f.dataset.id), f.dataset.form); draw(); const t = ctx.main.querySelector('#r-' + f.dataset.id); if (t) t.focus(); return; }
    const c = e.target.closest('[data-cancel]'); if (c) { open.delete(Number(c.dataset.cancel)); draw(); return; }
    const l = e.target.closest('[data-log]');
    if (l) { const box = ctx.main.querySelector(`[data-logbox="${l.dataset.log}"]`); if (!box.hidden) { box.hidden = true; return; }
      try { const { log } = await api(`/api/curation/stories/${l.dataset.log}/log`); box.innerHTML = log.length ? `<ul>${log.map((x) => `<li>${esc(tt(...(ACT[x.action] || [x.action, x.action])))} · ${esc(x.by)} · ${esc(when(x.at))}${x.reason ? ` — ${esc(x.reason)}` : ''}</li>`).join('')}</ul>` : esc(tt('Решений пока нет.', 'No decisions yet.')); box.hidden = false; }
      catch (x) { actNote(errorText(x), { error: true }); } }
  });
  ctx.main.addEventListener('submit', async (e) => {
    const f = e.target.closest('[data-reason]'); if (!f) return; e.preventDefault();
    const t = f.querySelector('textarea').value.trim(); if (!t) { actNote(tt('Укажите причину', 'Please give a reason')); return; }
    f.querySelector('[type=submit]').disabled = true;
    await act(f.dataset.id, f.dataset.reason, t);
  });
  draw();
}
