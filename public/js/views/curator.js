// Кураторы: работы на рассмотрении (общий список), проверка по критериям, сравнение версий, обсуждение с коллегами и голоса, история.
import { esc, tt, u, api, errorText, actNote, fmtDate } from '../util.js';
import { openViewer } from '../viewer.js';
import { session, hasRole, needLogin, noRole, loading, failed, WORK_STATUS, statusPill, demoPill, ic } from '../ui.js';
import { historyRow } from './artist.js';
import * as rui from '../reasons-ui.js';
import { materialsRowHtml } from './author-guide.js';

export async function queue(ctx) {
  if (!session.user) return needLogin(ctx.main, tt('Раздел кураторов.', 'Curators’ section.'));
  if (!hasRole('curator')) return noRole(ctx.main, tt('куратор', 'curator'));
  loading(ctx.main);
  let d;
  try { d = await api('/api/curation/queue'); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const tab = ['all', 'discussion', 'recent'].includes(ctx.query.get('tab')) ? ctx.query.get('tab') : 'all';
  const disc = d.queue.filter((w) => w.status === 'discussion');
  const list = tab === 'discussion' ? disc : tab === 'recent' ? d.recent : d.queue;
  const placeholders = false;
  const rv = d.reviews || [];
  const TABS = [['all', 'На рассмотрении', 'Under review', d.queue.length + rv.length], ['discussion', 'На обсуждении у кураторов', 'Discussed by curators', disc.length], ['recent', 'История рассмотрения', 'Review history', d.recent.length]];
  const head = tab === 'all'
    ? [tt('Работы на рассмотрении', 'Works under review'), tt(`Ожидают решения: ${d.queue.length}`, `Awaiting a decision: ${d.queue.length}`), tt('Список общий для всех кураторов.', 'The list is shared by all curators.')]
    : tab === 'discussion'
      ? [tt('На обсуждении у кураторов', 'Discussed by curators'), tt(`Работ: ${disc.length}`, `Works: ${disc.length}`), tt('Работы, вынесенные в чат кураторов за советом. Окончательного решения по ним ещё нет.', 'Works brought to the curators’ chat for advice. No final decision yet.')]
      : [tt('История рассмотрения', 'Review history'), tt(`За последние 30 дней: ${d.recent.length}`, `In the last 30 days: ${d.recent.length}`), tt('Опубликованные, возвращённые на доработку, отклонённые и снятые автором с рассмотрения работы.', 'Published, returned for changes, declined and withdrawn-by-author works.')];
  const DEC = { withdrawn: tt('Снята автором с рассмотрения', 'Withdrawn by the author'), recommended: tt('Рекомендована к публикации', 'Recommended for publication'), published: tt('Опубликована', 'Published'), approved: tt('Опубликована', 'Published'), needs_changes: tt('Возвращена на доработку', 'Returned for changes'), rejected: tt('Отклонена', 'Declined') };
  ctx.main.innerHTML = `<div class="wrap page stack">
    <div class="page-head"><h1>${esc(tt('Кабинет куратора', 'Curator space'))}</h1></div>
    <div class="row"><a class="btn light sm chat-btn" href="${u('/team/curators')}">${ic.chat}<span>${esc(tt('Чат кураторов', 'Curators’ chat'))}</span></a>
      <a class="btn light sm" href="${u('/curator/stories')}"><span>${esc(tt('Истории', 'Stories'))}</span><span class="room-badge" data-st-count hidden></span></a>
      ${session.user.roles.includes('print') ? `<a class="btn light sm" href="${u('/print-requests')}">${ic.print}<span>${esc(tt('Заявки на печатные колоды', 'Printed deck requests'))}</span></a>` : ''}</div>
    <section class="card-ui flat stack cur-guide" aria-labelledby="cg-h"><h2 id="cg-h" style="margin:0">${esc(tt('Гайд для авторов', 'Guide for authors'))}</h2>${materialsRowHtml()}</section>
    <nav class="cur-tabs" role="tablist" aria-label="${esc(tt('Списки работ', 'Work lists'))}">${TABS.map(([k, ru, en, n]) => `<a role="tab" aria-selected="${tab === k}" class="${tab === k ? 'on' : ''}" href="${u('/curator?tab=' + k)}"><span>${esc(tt(ru, en))}</span><b class="n">${n}</b></a>`).join('')}</nav>
    <div><h2 style="margin:0">${esc(head[0])}</h2><p style="margin:4px 0 0;font-weight:600">${esc(head[1])}</p><p class="small muted" style="margin:2px 0 0">${esc(head[2])}</p></div>
    ${placeholders ? `<div class="notice demo small">${esc(tt('Формулировки критериев ещё не утверждены — их вносит администрация в разделе «Критерии».', 'The criteria wording has not been approved yet — the administration adds it under “Criteria”.'))}</div>` : ''}
    ${tab === 'all' && rv.length ? `<div class="list">${rv.map((x) => `<a class="work rv-item" href="${u('/curator/works/' + x.work.id)}" style="text-decoration:none;color:inherit">
        <div class="thumb">${x.work.version && x.work.version.thumb ? `<img src="${esc(x.work.version.thumb)}" alt="" loading="lazy">` : ''}</div>
        <div class="body"><div class="row" style="gap:6px"><span class="pill yellow">${esc(tt('На повторной проверке', 'Under re-review'))}</span>${demoPill(x.work.isDemo)}${x.status === 'admin' ? `<span class="pill">${esc(tt('ждёт администратора', 'awaiting the administrator'))}</span>` : ''}</div>
          <b>${esc(tt('Работа', 'Work'))} №${x.work.id} · ${esc(x.work.artist)}</b><span class="small muted">${esc(tt('Автор просит пересмотреть решение', 'The author asks to review the decision'))} · ${esc(fmtDate(x.createdAt, { day: 'numeric', month: 'long' }))}</span></div></a>`).join('')}</div>` : ''}
    ${list.length ? `<div class="list">${list.map((w) => `<a class="work" href="${u('/curator/works/' + w.id)}" style="text-decoration:none;color:inherit">
        <div class="thumb">${w.version ? `<img src="${esc(w.version.thumb)}" alt="" loading="lazy">` : ''}</div>
        <div class="body"><div class="row" style="gap:6px">${tab === 'recent' ? `<span class="pill">${esc(DEC[w.status] || w.status)}</span>` : statusPill(WORK_STATUS, w.status)}${demoPill(w.isDemo)}${w.kind === 'replacement' ? `<span class="pill">${esc(tt('Новая версия', 'New version'))} ${esc(w.targetCard.code)}</span>` : ''}</div>
          <b>${esc(tt('Работа', 'Work'))} №${w.id} · ${esc(w.artist)}</b><span class="small muted">${esc(tt('версия', 'version'))} ${w.versionsCount} · ${esc(tab === 'recent' ? (w.status === 'withdrawn' ? tt('снята', 'withdrawn') : tt('решение', 'decided')) : tt('обновлено', 'updated'))} ${esc(fmtDate(tab === 'recent' && w.status === 'withdrawn' && w.withdrawnAt ? w.withdrawnAt : w.updatedAt, { day: 'numeric', month: 'long', year: 'numeric' }))}</span></div></a>`).join('')}</div>`
      : tab === 'all' && rv.length ? '' : `<p class="empty">${esc(tab === 'all' ? tt('Сейчас работ на рассмотрении нет.', 'No works are waiting now.') : tab === 'discussion' ? tt('На обсуждении работ нет.', 'No works under discussion.') : tt('За последние 30 дней рассмотренных работ нет.', 'No reviewed works in the last 30 days.'))}</p>`}
  </div>`;
  // «Истории»: новых на проверку + историй с жалобами (общий серверный счёт)
  api('/api/curation/stories/counts').then((c) => { const b = ctx.main.querySelector('[data-st-count]'); const n = (c.new || 0) + (c.complaints || 0); if (b && n) { b.hidden = false; b.textContent = String(n); } }).catch(() => {});
}

export async function review(ctx, id) {
  if (!session.user) return needLogin(ctx.main, '');
  if (!hasRole('curator')) return noRole(ctx.main, tt('куратор', 'curator'));
  loading(ctx.main);
  let w; let q;
  let R;
  try { [w, q, R] = await Promise.all([api(`/api/works/${id}`), api('/api/curation/queue'), rui.loadReasons()]); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  // свою работу куратор не рассматривает — решение, обсуждение и голос у других кураторов
  const own = w.artistId === session.user.id;
  const inReview = ['submitted', 'discussion'].includes(w.status) && !own;
  const versions = w.versions;
  const cur = versions[versions.length - 1];
  const prev = versions.length > 1 ? versions[versions.length - 2] : null;
  const compareA = w.kind === 'replacement' ? { label: tt(`Сейчас опубликовано (${w.targetCard.code})`, `Currently published (${w.targetCard.code})`), thumb: w.targetCard.thumb, full: w.targetCard.full, width: w.targetCard.width, height: w.targetCard.height }
    : prev ? { label: tt(`Предыдущая версия (${prev.n})`, `Previous version (${prev.n})`), ...prev } : null;
  const tally = ['approve', 'return', 'reject'].map((v) => [v, w.votes.filter((x) => x.vote === v).length]);
  const VOTE = { approve: tt('одобрить', 'approve'), return: tt('вернуть', 'return'), reject: tt('отклонить', 'decline') };
  ctx.back = { href: u('/curator'), label: tt('К работам', 'To works') };
  ctx.main.innerHTML = `<div class="wrap page stack">
    <div class="page-head"><h1>${esc(tt('Работа', 'Work'))} №${w.id}</h1><p class="sub">${esc(w.artist)} · ${esc(tt('версия', 'version'))} ${cur.n} · ${esc(tt('подана', 'submitted'))} ${esc(fmtDate(cur.createdAt || w.createdAt, { day: 'numeric', month: 'long', year: 'numeric' }))}${w.targetCard ? ` · ${esc(tt('карта', 'card'))} ${esc(w.targetCard.code)}` : ''}</p></div>
    ${(() => { const ret = (w.history || []).filter((h) => h.action === 'return').pop(); return ret && versions.length > 1 ? `<div class="notice small"><b>${esc(tt(`Повторная подача. Причины прошлого возврата (версия ${ret.versionN}):`, `Resubmission. Reasons for the previous return (version ${ret.versionN}):`))}</b>${rui.reasonsHtml(ret.criteria)}${ret.comment ? `<p style="margin:6px 0 0">${esc(tt('Комментарий:', 'Comment:'))} ${esc(ret.comment)}</p>` : ''}</div>` : ''; })()}
    <div class="row" style="gap:8px">${statusPill(WORK_STATUS, w.status)}${demoPill(w.isDemo)}${w.kind === 'replacement' ? `<span class="pill navy">${esc(tt('Новая версия опубликованной карты', 'New version of a published card'))}</span>` : ''}</div>
    ${w.status === 'recommended' ? `<div class="notice small">${esc(tt(`Рекомендована к публикации (${w.recommendedBy || 'куратор'}). Окончательное решение — за администратором; до него работа не в галерее.`, `Recommended for publication (${w.recommendedBy || 'curator'}). The administrator makes the final decision; until then the work is not in the gallery.`))}</div>` : ''}
    <div class="review-layout"><div class="stack">
    ${compareA ? `<div class="seg ba-toggle" role="group" aria-label="${esc(tt('Сравнение версий', 'Compare versions'))}">
        <button type="button" class="on" data-ba="a" aria-pressed="true">${esc(tt('Было', 'Before'))}</button><button type="button" data-ba="b" aria-pressed="false">${esc(tt('Стало', 'After'))}</button></div>` : ''}
    <div class="compare same-scale cur-cmp ${compareA ? 'pair show-a' : ''}" id="cmp">
      ${compareA ? `<figure class="ba-a"><div class="frame"><img src="${esc(compareA.full)}" data-full="${esc(compareA.full)}" data-w="${compareA.width}" data-h="${compareA.height}" alt="" role="button" tabindex="0" aria-label="${esc(tt(`Увеличить: ${compareA.label}`, `Enlarge: ${compareA.label}`))}"></div><figcaption><b>${esc(tt('Было', 'Before'))}:</b> ${esc(compareA.label)}</figcaption></figure>` : ''}
      <figure class="ba-b"><div class="frame"><img src="${esc(cur.full)}" data-full="${esc(cur.full)}" data-w="${cur.width}" data-h="${cur.height}" alt="" role="button" tabindex="0" aria-label="${esc(tt(`Увеличить работу №${w.id}, версия ${cur.n}`, `Enlarge work No. ${w.id}, version ${cur.n}`))}"></div><figcaption>${compareA ? `<b>${esc(tt('Стало', 'After'))}:</b> ` : ''}${esc(tt(`Новая версия (${cur.n})`, `New version (${cur.n})`))}${cur.note ? ' · ' + esc(cur.note) : ''}</figcaption></figure>
    </div>
    <p class="cur-crit-link" style="margin:0"><a href="${u('/artist/guide/criteria')}">${esc(tt('Критерии отбора', 'Selection criteria'))}</a></p>
    </div><div class="decide stack">
    ${reviewBlock(w, R)}
    ${inReview ? `<form class="card-ui stack" id="df">
      <h2>${esc(tt('Решение', 'Decision'))}</h2>
      <div class="dec-choice" id="acts" role="radiogroup" aria-label="${esc(tt('Решение', 'Decision'))}">${[['approve', 'Рекомендовать к публикации', 'Recommend for publication'], ['return', 'Вернуть на доработку', 'Return for changes'], ['reject', 'Отклонить', 'Decline']].map(([k, ru, en], i) => `<label class="dec-opt ${i === 0 ? 'on' : ''}"><input type="radio" name="action" value="${k}" ${i === 0 ? 'checked' : ''}><span>${esc(tt(ru, en))}</span></label>`).join('')}</div>
      ${w.kind === 'replacement' ? `<fieldset class="stack" id="rtype" style="border:0;padding:0;margin:0"><b>${esc(tt('Тип изменения', 'Type of change'))}</b>
        <p class="small muted" style="margin:0">${esc(tt('При небольших доработках изображения номер карты сохраняется. Новая работа получает новый номер.', 'Small refinements of the image keep the card number. A new work gets a new number.'))}</p>
        <label class="check"><input type="radio" name="rt" value="fix"> <span><b>${esc(tt('Новая версия', 'New version'))}</b> — ${esc(tt('доработка цвета, деталей, качества; сюжет и основная метафора те же. Номер карты сохраняется, прежняя версия уходит в историю', 'refined colour, details or quality; the same subject and core metaphor. The card number is kept, the previous version goes to history'))}</span></label>
        <label class="check"><input type="radio" name="rt" value="new"> <span><b>${esc(tt('Новая карта', 'New card'))}</b> — ${esc(tt('другая работа, изменён сюжет или основная метафора. Новый номер; прежняя карта остаётся в коллекции, пока её не снимут отдельно', 'a different work, or the subject or core metaphor changed. A new number; the previous card stays in the collection unless it is removed separately'))}</span></label></fieldset>` : ''}
      <div id="crit-wrap" class="stack" style="gap:6px" hidden><b>${esc(tt('Причины решения', 'Decision reasons'))}</b>
        <p class="small muted" style="margin:0">${esc(tt('Выберите одну или несколько причин. Автор увидит номер, название и пояснение к каждой причине, а также ссылку на соответствующий раздел гайда.', 'Choose one or more reasons. The author will see the number, title and explanation of each reason, and a link to the matching section of the guide.'))}</p>
        ${rui.pickerHtml(R)}
        <div class="stack" id="x-sim" hidden style="gap:6px"><b class="small">${esc(tt('Источник сходства (№ 2, 3)', 'Source of the similarity (No. 2, 3)'))}</b>
          <input type="url" name="sourceUrl" maxlength="500" placeholder="https://…">
          <label class="small">${esc(tt('или изображение источника', 'or an image of the source'))} <input type="file" name="sourceFile" accept="image/jpeg,image/png,image/webp"></label></div>
        <label class="field" id="x-vis" hidden>${esc(tt('Что не так визуально (№ 13, коротко)', 'What is wrong visually (No. 13, briefly)'))}<input type="text" name="visualNote" maxlength="500"></label></div>
      <label class="field">${esc(tt('Комментарий для автора', 'Comment for the author'))} <span class="hint" id="chint">${esc(tt('по желанию', 'optional'))}</span><textarea name="comment" maxlength="2000"></textarea></label>
      <p class="form-error" id="err" role="alert"></p>
      <div id="dhint" class="small muted"><p style="margin:0">${esc(tt('Рекомендация к публикации рассматривается администратором. Работа появится в галерее после его решения.', 'A recommendation for publication is reviewed by the administrator. The work appears in the gallery after their decision.'))}</p>
        <p style="margin:4px 0 0">${esc(tt('Возврат и отклонение сразу отправляются автору с указанием причины.', 'A return or a decline goes to the author at once, with the reason.'))}</p></div>
      <button class="btn yellow" type="submit" id="dsubmit">${esc(tt('Отправить рекомендацию', 'Send the recommendation'))}</button>
    </form>
    <div class="card-ui flat stack" id="disc"><h3>${esc(tt('Обсуждение с коллегами', 'Discussion with colleagues'))}</h3>
        ${w.status === 'submitted' ? `<p class="small muted" style="margin:0">${esc(tt('Спорную работу можно обсудить с коллегами.', 'A disputable work can be discussed with colleagues.'))}</p>
          <div id="dbox"><button class="btn" type="button" id="dopen">${esc(tt('Вынести на обсуждение', 'Bring to discussion'))}</button></div>`
        : `<p class="small" style="margin:0">${tally.map(([v, n]) => `${esc(VOTE[v])}: <b>${n}</b>`).join(' · ')}</p>
          <a class="small" href="${u('/team/curators?work=' + w.id)}">${esc(tt('Открыть обсуждение в чате кураторов', 'Open the discussion in the curators’ chat'))}</a>
          <p class="small muted" style="margin:0">${esc(tt('Коллеги открывают работу по ссылке и оставляют голоса и комментарии здесь. Пороги голосования не согласованы: голоса видны всем кураторам, окончательное решение принимает куратор.', 'Colleagues open the work from the link and leave votes and comments here. Voting thresholds are not agreed: votes are visible to all curators; a curator makes the final decision.'))}</p>
          <div class="chips">${['approve', 'return', 'reject'].map((v) => `<button class="chip" type="button" data-vote="${v}">${esc(VOTE[v])}</button>`).join('')}</div>
          <input type="text" id="vcomment" placeholder="${esc(tt('Комментарий к голосу', 'Comment on your vote'))}">`}
    </div>
` : own && ['submitted', 'discussion'].includes(w.status) ? `<div class="notice">${esc(tt('Это ваша работа: её рассматривают другие кураторы.', 'This is your own work: other curators review it.'))}</div>` : `<div class="notice" id="decided" role="status">${esc(['needs_changes', 'rejected'].includes(w.status) ? tt('Решение отправлено автору — он видит его и причины. Подробности — в истории ниже.', 'The decision has been sent to the author, who sees it with the reasons. Details are in the history below.') : tt('Решение по работе уже принято — см. историю.', 'A decision has been made — see the history.'))}${w.card ? ` <a href="${u('/cards/' + w.card.code)}">${esc(w.card.code)}</a>` : ''}</div>`}
    </div></div>
    <h2>${esc(tt('История решений', 'Decision history'))}</h2>
    <div class="list">${w.history.map(historyRow).join('')}</div>
    ${w.targetCardOldVersions && w.targetCardOldVersions.length ? `<h3>${esc(tt('Прежние изображения карты', 'Previous images of the card'))}</h3><div class="cells">${w.targetCardOldVersions.map((v) => `<div class="cell"><div class="tile"><img src="${esc(v.thumb)}" alt=""></div><small>${esc(fmtDate(v.replacedAt))}</small></div>`).join('')}</div>` : ''}
  </div>`;
  const cmp = ctx.main.querySelector('#cmp');
  ctx.main.querySelectorAll('[data-ba]').forEach((b) => b.addEventListener('click', () => {
    cmp.classList.toggle('show-a', b.dataset.ba === 'a'); cmp.classList.toggle('show-b', b.dataset.ba === 'b');
    ctx.main.querySelectorAll('[data-ba]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
  }));
  ctx.main.querySelectorAll('.compare img').forEach(zoomable);
  wireReview(ctx, w);
  const df = ctx.main.querySelector('#df');
  if (!df) return;
  const sync = () => {
    const a = df.action.value;
    df.querySelectorAll('#acts .dec-opt').forEach((c) => c.classList.toggle('on', c.querySelector('input').checked));
    ctx.main.querySelector('#crit-wrap').hidden = a === 'approve';
    const rt = ctx.main.querySelector('#rtype'); if (rt) rt.hidden = a !== 'approve';
    // Кнопка называет выбранное действие; решение применяется только по нажатию, не от смены переключателя.
    const btn = ctx.main.querySelector('#dsubmit');
    // Выбор решения — переключатель с круглой отметкой; жёлтая заливка — только у этой кнопки (11.12.2026).
    btn.textContent = a === 'approve' ? tt('Отправить рекомендацию', 'Send the recommendation') : tt('Отправить решение', 'Send the decision');
    ctx.main.querySelector('#chint').textContent = a === 'approve' ? tt('по желанию', 'optional') : tt('Достаточно выбрать причины. Комментарий — по желанию.', 'Choosing the reasons is enough. A comment is optional.');
  };
  const extras = () => { const n = rui.pickedNumbers(df); ctx.main.querySelector('#x-sim').hidden = !n.some((x) => x === 2 || x === 3); ctx.main.querySelector('#x-vis').hidden = !n.includes(13); };
  // Черновик решения (11.12.2026): переход в гайд по ссылке «В гайде …» или «Критерии отбора» и возврат «Назад» сохраняют
  // выбранное решение, причины и комментарий. Хранится только в этой вкладке и стирается после отправки.
  const DKEY = 'dc_cur_draft_' + id;
  const saveDraft = () => { try { sessionStorage.setItem(DKEY, JSON.stringify({ action: df.action.value, reasons: rui.pickedNumbers(df), comment: df.comment.value, sourceUrl: df.sourceUrl.value, visualNote: df.visualNote.value, rt: (df.querySelector('input[name=rt]:checked') || {}).value || '' })); } catch { /* приватный режим */ } };
  try {
    const dr = JSON.parse(sessionStorage.getItem(DKEY) || 'null');
    if (dr) {
      const a = df.querySelector(`input[name=action][value="${String(dr.action).replace(/[^a-z]/g, '')}"]`); if (a) a.checked = true;
      for (const n of dr.reasons || []) { const c = df.querySelector(`input[name=reason][value="${Number(n)}"]`); if (c) c.checked = true; }
      df.comment.value = String(dr.comment || ''); df.sourceUrl.value = String(dr.sourceUrl || ''); df.visualNote.value = String(dr.visualNote || '');
      if (dr.rt) { const r = df.querySelector(`input[name=rt][value="${String(dr.rt).replace(/[^a-z]/g, '')}"]`); if (r) r.checked = true; }
    }
  } catch { /* испорченный черновик — с чистой формы */ }
  df.addEventListener('change', () => { sync(); extras(); saveDraft(); }); df.addEventListener('input', saveDraft); sync(); extras();
  df.addEventListener('submit', async (e) => {
    e.preventDefault();
    const action = df.action.value;
    const reasons = rui.pickedNumbers(df);
    const replacementType = df.rt ? (df.querySelector('input[name=rt]:checked') || {}).value : undefined;
    try {
      const details = {};
      if (reasons.some((n) => n === 2 || n === 3)) { details.sourceUrl = df.sourceUrl.value; const ids = await rui.uploadFiles(id, df.sourceFile.files); if (ids.length) details.sourceFileId = ids[0]; }
      if (reasons.includes(13)) details.visualNote = df.visualNote.value;
      const r = await api(`/api/curation/works/${id}/decide`, { method: 'POST', body: { action, reasons, details, comment: df.comment.value, replacementType } });
      try { sessionStorage.removeItem(DKEY); } catch { /* */ }
      // итог виден на самой странице (статус, «Решение отправлено автору», история) — без всплывающего сообщения (12.12.2026)
      ctx.rerender();
    } catch (x) { ctx.main.querySelector('#err').textContent = errorText(x); }
  });
  const dopen = ctx.main.querySelector('#dopen');
  if (dopen) dopen.addEventListener('click', () => {
    const box = ctx.main.querySelector('#dbox');
    box.innerHTML = `<label class="field">${esc(tt('Что хотите обсудить с коллегами?', 'What would you like to discuss with colleagues?'))}<textarea id="dq" maxlength="2000" rows="3"></textarea></label>
      <p class="form-error" id="derr" role="alert"></p>
      <div class="row"><button class="btn dark" type="button" id="dsend">${esc(tt('Опубликовать в чате кураторов', 'Post to the curators’ chat'))}</button><button class="linkbtn" type="button" id="dcancel">${esc(tt('Отмена', 'Cancel'))}</button></div>`;
    box.querySelector('#dq').focus();
    box.querySelector('#dcancel').onclick = () => ctx.rerender();
    box.querySelector('#dsend').onclick = async () => {
      const text = box.querySelector('#dq').value.trim();
      if (!text) { box.querySelector('#derr').textContent = tt('Напишите вопрос для коллег.', 'Write a question for your colleagues.'); return; }
      try { await api(`/api/curation/works/${id}/discuss`, { method: 'POST', body: { question: text } }); actNote(tt('Вопрос опубликован в чате кураторов', 'Question posted in the curators’ chat')); ctx.rerender(); } catch (x) { box.querySelector('#derr').textContent = errorText(x); }
    };
  });
  ctx.main.querySelectorAll('[data-vote]').forEach((b) => b.addEventListener('click', async () => {
    try { await api(`/api/curation/works/${id}/vote`, { method: 'POST', body: { vote: b.dataset.vote, comment: ctx.main.querySelector('#vcomment').value } }); actNote(tt('Голос учтён', 'Vote recorded')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
  }));
}

// ---------- повторная проверка (03.12.2026): коллективное голосование в карточке работы ----------
const RV_VOTE = { accept: ['Принять работу', 'Accept the work'], return: ['Вернуть на доработку', 'Return for changes'], reject: ['Подтвердить отказ', 'Confirm the decline'] };
const RV_DEC = { return: ['Возврат на доработку', 'Return for changes'], reject: ['Отказ', 'Decline'] };
function reviewBlock(w, R) {
  const r = w.review; if (!r || r.status === 'done') return '';
  const byN = new Map(R.map((x) => [x.n, x]));
  const asList = (nums) => (nums || []).map((n) => byN.get(n)).filter(Boolean).map((x) => ({ number: x.n, title: x.title, text: x.text, guide: x.guide }));
  const mine = r.votes.find((v) => v.mine);
  const tally = ['accept', 'return', 'reject'].map((k) => `${esc(tt(...RV_VOTE[k]))}: <b>${r.votes.filter((v) => v.vote === k).length}</b>`).join(' · ');
  return `<section class="card-ui stack rv-box" id="rv">
    <div class="row" style="gap:6px"><span class="pill yellow">${esc(tt('На повторной проверке', 'Under re-review'))}</span>${r.status === 'admin' ? `<span class="pill">${esc(tt('ждёт администратора', 'awaiting the administrator'))}</span>` : ''}</div>
    <h2 style="margin:0">${esc(tt('Автор просит пересмотреть решение', 'The author asks to review the decision'))}</h2>
    <p style="margin:0;white-space:pre-wrap">${esc(r.authorText)}</p>${rui.filesHtml(r.files)}
    <div class="small"><b>${esc(tt(...(RV_DEC[r.decision.action] || ['Решение', 'Decision'])))}</b> · ${esc(r.originalCurator)} · ${esc(tt('версия', 'version'))} ${r.versionN}</div>
    ${rui.reasonsHtml(asList(r.decision.reasons))}${rui.detailsHtml(r.decision.details)}${r.decision.comment ? `<p class="small" style="margin:0">${esc(r.decision.comment)}</p>` : ''}
    ${r.version && r.version.thumb ? `<figure class="rv-ver"><img src="${esc(r.version.thumb)}" data-full="${esc(r.version.full)}" data-w="${r.version.width}" data-h="${r.version.height}" alt="" role="button" tabindex="0" aria-label="${esc(tt(`Увеличить работу №${w.id}, версия ${r.versionN}`, `Enlarge work No. ${w.id}, version ${r.versionN}`))}"><figcaption class="small muted">${esc(tt(`Голосование — по версии ${r.versionN}`, `Voting is on version ${r.versionN}`))}</figcaption></figure>` : ''}
    <p class="small" style="margin:0">${tally} · ${esc(tt(`могут голосовать: ${r.eligible}`, `eligible: ${r.eligible}`))}</p>
    <p class="small muted" style="margin:0">${esc(r.rules.auto ? tt(`Итог — по большинству, когда проголосуют ${r.rules.threshold}; без большинства решает администратор.`, `The outcome is by majority once ${r.rules.threshold} have voted; without a majority the administrator decides.`) : tt('Правила завершения ещё не утверждены: голоса видит администратор и выносит итог.', 'The completion rules are not approved yet: the administrator sees the votes and decides.'))}</p>
    ${r.votes.length ? `<ul class="rv-votes small">${r.votes.map((v) => `<li><b>${esc(v.curator)}</b> — ${esc(tt(...RV_VOTE[v.vote]))}${v.reasons.length ? ` (${v.reasons.join(', ')})` : ''}${v.comment ? `: ${esc(v.comment)}` : ''}</li>`).join('')}</ul>` : ''}
    ${r.notes.length ? `<div class="small"><b>${esc(tt('Пояснения', 'Notes'))}</b>${r.notes.map((n) => `<p style="margin:4px 0 0"><b>${esc(n.author)}:</b> ${esc(n.text)}</p>`).join('')}</div>` : ''}
    ${r.canVote ? `<form class="stack" id="rvf" style="gap:8px"><b>${esc(mine ? tt('Ваш голос (можно изменить до итога)', 'Your vote (can be changed until the outcome)') : tt('Ваш голос', 'Your vote'))}</b>
      <div class="chips">${['accept', 'return', 'reject'].map((k) => `<label class="chip ${mine && mine.vote === k ? 'on' : ''}"><input type="radio" name="rvv" value="${k}" ${mine && mine.vote === k ? 'checked' : ''} hidden>${esc(tt(...RV_VOTE[k]))}</label>`).join('')}</div>
      ${w.kind === 'replacement' ? `<div class="row small" id="rvrt" hidden><label><input type="radio" name="rvrt" value="fix"> ${esc(tt('Новая версия', 'New version'))}</label> <label><input type="radio" name="rvrt" value="new"> ${esc(tt('Новая карта', 'New card'))}</label></div>` : ''}
      <div id="rvr" hidden><b class="small">${esc(tt('Причины', 'Reasons'))}</b>${rui.pickerHtml(R, 'rvreason')}</div>
      <input type="text" name="comment" maxlength="1000" placeholder="${esc(tt('Комментарий к голосу (по желанию)', 'Comment on your vote (optional)'))}" value="${esc(mine ? mine.comment : '')}">
      <p class="form-error" role="alert"></p><div><button class="btn yellow" type="submit">${esc(tt('Проголосовать', 'Vote'))}</button></div></form>`
    : r.isOriginal ? `<p class="small muted" style="margin:0">${esc(tt('Это ваше решение: голосуют другие кураторы. Вы можете пояснить его.', 'This is your decision: other curators vote. You can explain it.'))}</p>`
      : w.artistId === session.user.id || r.status === 'admin' ? '' : `<p class="small muted" style="margin:0">${esc(tt('Голосование для вас недоступно.', 'Voting is not available to you.'))}</p>`}
    ${w.artistId !== session.user.id ? `<form class="row" id="rvn" style="gap:8px"><input type="text" name="text" maxlength="2000" placeholder="${esc(r.isOriginal ? tt('Пояснить своё решение', 'Explain your decision') : tt('Пояснение для коллег', 'A note for colleagues'))}" style="flex:1;min-width:0"><button class="btn light sm" type="submit">${esc(tt('Добавить', 'Add'))}</button></form>` : ''}
  </section>`;
}
// 12.12.2026 (UX-аудит): иллюстрация работы — действие «Увеличить…» для мыши, Enter и пробела; просмотрщик тот же,
// после закрытия фокус возвращается на изображение (openViewer запоминает активный элемент)
function zoomable(img) {
  const open = () => { img.focus({ preventScroll: true }); openViewer({ cards: [{ code: '', thumb: img.src, full: img.dataset.full, width: +img.dataset.w, height: +img.dataset.h }], index: 0, mode: 'admin' }); };
  img.addEventListener('click', open);
  img.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
}
function wireReview(ctx, w) {
  const r = w.review; if (!r) return;
  const img = ctx.main.querySelector('.rv-ver img');
  if (img) zoomable(img);
  const f = ctx.main.querySelector('#rvf');
  if (f) {
    const sync = () => { const v = (f.querySelector('input[name=rvv]:checked') || {}).value; f.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.querySelector('input').checked)); f.querySelector('#rvr').hidden = !v || v === 'accept'; const rt = f.querySelector('#rvrt'); if (rt) rt.hidden = v !== 'accept'; };
    const mine = r.votes.find((v) => v.mine);
    if (mine) for (const n of mine.reasons) { const c = f.querySelector(`input[name=rvreason][value="${n}"]`); if (c) c.checked = true; }
    f.addEventListener('change', sync); sync();
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
      const vote = (f.querySelector('input[name=rvv]:checked') || {}).value;
      try {
        const res = await api(`/api/curation/reviews/${r.id}/vote`, { method: 'POST', body: { vote, reasons: rui.pickedNumbers(f, 'rvreason'), comment: f.comment.value, replacementType: (f.querySelector('input[name=rvrt]:checked') || {}).value } });
        actNote(res.finished ? tt('Голос учтён — пересмотр завершён', 'Vote recorded — the review is complete') : res.escalated ? tt('Голос учтён — без большинства, решает администратор', 'Vote recorded — no majority, the administrator decides') : tt('Голос учтён', 'Vote recorded'));
        ctx.rerender();
      } catch (x) { btn.disabled = false; f.querySelector('.form-error').textContent = errorText(x); }
    });
  }
  const n = ctx.main.querySelector('#rvn');
  if (n) n.addEventListener('submit', async (e) => {
    e.preventDefault(); if (!n.text.value.trim()) return;
    try { await api(`/api/curation/reviews/${r.id}/note`, { method: 'POST', body: { text: n.text.value } }); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
  });
}
