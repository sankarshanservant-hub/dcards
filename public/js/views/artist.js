// Кабинет автора: подача работ (согласие → файлы), статусы каждой работы, причины решения, исправление в ту же заявку,
// новая версия опубликованной карты, снятие своей карты.
import { lang } from '../i18n.js';
import { esc, tt, u, api, upload, errorText, actNote, fmtDate } from '../util.js';
import { openViewer } from '../viewer.js';
import { session, needLogin, loading, failed, WORK_STATUS, statusPill, demoPill, timeline, stepsBar, ic, hasRole } from '../ui.js';
import { loadTerms, resetTermsCache, stepHtml, miniHtml, openFull, accept, fullHtml } from '../author-terms.js';
import { inviteHtml } from './workshops.js';
import * as rui from '../reasons-ui.js';
import { mountSections, downloadHtml, wireGuideActions, materialsRowHtml } from './author-guide.js';
import { UPLOAD_HINT, withKindType } from '../author-image.js';
import { prepareImage, recrop } from '../cropper.js';
import { loadSubmit, saveSubmit, clearSubmit } from '../submit-state.js';
import { mountCreation } from './stories.js';

// Причины решения — из единого справочника (03.12.2026): номер, название, пояснение, «Подробнее в гайде».
const reasonsHtml = (d) => (d ? rui.reasonsHtml(d.criteria) + rui.detailsHtml(d.details) : '')
  + (d && d.comment ? `<p class="small" style="margin:6px 0 0">${esc(tt('Комментарий куратора:', 'Curator’s comment:'))} ${esc(d.comment)}</p>` : '');

let termsEd = null; // действующая редакция соглашения (если включена) — для форм новой версии и исправления
function workCard(w) {
  const returned = w.status === 'needs_changes';
  const canWithdraw = ['submitted', 'discussion', 'needs_changes', 'recommended'].includes(w.status);
  return `<div class="work" data-work="${w.id}">
    <a class="thumb" href="${u('/artist/works/' + w.id)}" aria-label="${esc(tt(`Работа №${w.id}`, `Work #${w.id}`))}">${w.version && w.version.thumb ? `<img src="${esc(w.version.thumb)}" alt="" loading="lazy">` : ''}</a>
    <div class="body"><div class="row" style="gap:6px">${statusPill(WORK_STATUS, w.status)}${demoPill(w.isDemo)}
      ${w.kind === 'replacement' ? `<span class="pill">${esc(tt('Новая версия', 'New version'))} ${esc(w.targetCard ? w.targetCard.code : '')}</span>` : ''}</div>
      <a class="small muted" href="${u('/artist/works/' + w.id)}" style="color:inherit">${esc(tt('Работа', 'Work'))} №${w.id} · ${esc(tt('версий', 'versions'))}: ${w.versionsCount} · ${esc(fmtDate(w.updatedAt, { day: 'numeric', month: 'short' }))}</a>
      ${w.card ? `<span class="small">${esc(tt('Карта', 'Card'))} <b>${esc(w.card.code)}</b></span>` : ''}
      ${['needs_changes', 'rejected'].includes(w.status) ? `<div class="small"><b>${esc(returned ? tt('Почему возвращена:', 'Why it was returned:') : tt('Причина решения:', 'Reason:'))}</b></div>${reasonsHtml(w.lastResult)}` : ''}
      ${returned ? `<form class="work-fix" data-fix="${w.id}">
        <label class="field small">${esc(tt('Что исправлено (по желанию)', 'What was fixed (optional)'))}<input type="text" name="note" maxlength="300"></label>
        ${termsEd ? miniHtml(termsEd, `fixterms-${w.id}`) : ''}
        <div class="row"><label class="btn yellow sm sb-pick">${ic.plus} ${esc(tt('Загрузить новую версию', 'Upload a new version'))}<input type="file" name="image" accept="image/jpeg,image/png" class="sr-only" aria-label="${esc(tt(`Загрузить новую версию работы №${w.id}`, `Upload a new version of work #${w.id}`))}"></label></div>
      </form>` : ''}
      ${canWithdraw ? `<button class="linkbtn small" type="button" data-wwithdraw="${w.id}" style="justify-self:start">${esc(tt('Снять с рассмотрения', 'Withdraw from review'))}</button>` : ''}</div></div>`;
}

export async function cabinet(ctx) {
  if (!session.user) return needLogin(ctx.main, tt('Кабинет автора доступен после входа по email.', 'Sign in with email to open the author space.'));
  loading(ctx.main);
  let data;
  try {
    // согласия хранятся на сервере (/api/artist/consents), в кабинете их список не показывается (11.12.2026)
    [data, termsEd] = await Promise.all([api('/api/artist/works'), session.config.authorTerms && session.config.authorTerms.active ? loadTerms().then((x) => x.edition) : null]);
  } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  // Порядок по полезности: «Нужно доработать» → «На рассмотрении» (и на обсуждении) → «В галерее» (карточки карт); отклонённые — ниже, свёрнуто.
  // Одобренные работы показываются как опубликованные карты, без повторного списка.
  const need = data.works.filter((w) => w.status === 'needs_changes');
  const review = data.works.filter((w) => ['submitted', 'discussion', 'recommended'].includes(w.status));
  const other = data.works.filter((w) => !['needs_changes', 'submitted', 'discussion', 'recommended', 'approved'].includes(w.status));
  const showAll = ctx.query.get('all') === '1';
  const group = (title, list, open = true) => (list.length ? `<section class="stack" style="gap:8px"><h2 style="margin:10px 0 0">${esc(title)} <span class="muted" style="font-size:1rem">· ${list.length}</span></h2>${list.map(workCard).join('')}</section>` : '');
  // Порядок (11.12.2026): «Кабинет автора» → «Предложить иллюстрацию» (сразу подача) → «Полный гайд» и «Краткие критерии» в один
  // ряд, как на «Стать автором карты» (12.12.2026; PDF — внутри полного гайда) → приглашение
  // на занятия → «На рассмотрении» (подсказка о причине возврата, затем работы: сначала возвращённые на доработку).
  const active = [...need, ...review];
  ctx.main.innerHTML = `<div class="wrap page stack ac-cab">
    <div class="page-head"><h1>${esc(tt('Кабинет автора', 'Author space'))}</h1><p class="sub">${esc(session.user.publicName)}</p></div>
    <div><a class="btn yellow" href="${u('/artist/submit')}">${ic.plus} ${esc(tt('Предложить иллюстрацию', 'Suggest an illustration'))}</a></div>
    ${materialsRowHtml()}
    <p class="ws-invite small">${esc(tt('Хотите развить творческое мышление и научиться создавать метафорические карты на онлайн-занятиях?', 'Want to develop creative thinking and learn to create metaphorical cards at online workshops?'))} <a href="${u('/workshops')}">${esc(tt('Оставьте заявку.', 'Leave a request.'))}</a></p>
    <section class="stack" style="gap:8px" id="works"><h2 style="margin:10px 0 0">${esc(tt('На рассмотрении', 'Under review'))}${active.length ? ` <span class="muted" style="font-size:1rem">· ${active.length}</span>` : ''}</h2>
      <p class="small muted" style="margin:0">${esc(tt('Если работу вернут на доработку, вы увидите причину.', 'If a work is returned for changes, you will see the reason.'))}</p>
      ${active.length ? active.map(workCard).join('') : `<p class="empty">${esc(!data.works.length && !data.cards.length ? tt('Вы ещё не предлагали иллюстраций.', 'You have not suggested any illustrations yet.') : tt('Сейчас на рассмотрении работ нет.', 'No works are under review now.'))}</p>`}</section>
      ${data.cards.length ? `<h2 style="margin:10px 0 0">${esc(tt('В галерее', 'In the gallery'))} <span class="muted" style="font-size:1rem">· ${data.cards.filter((c) => c.status === 'published').length}</span></h2>` : ''}
      <div class="my-cards" id="mycards">${data.cards.length ? data.cards.map((c) => `<article class="my-card" data-card="${esc(c.code)}">
          <div class="mc-head"><b>${esc(c.code)}</b> · <span>${c.status === 'published' ? esc(tt('В галерее', 'In the gallery')) : esc(tt('Снята с сайта', 'Removed from the site'))}</span>${c.pendingReplacement ? `<span class="small muted"> · ${esc(tt('новая версия на рассмотрении', 'new version in review'))}</span>` : ''}</div>
          ${c.status === 'published' && c.full ? `<button class="mc-img mc-zoom" type="button" data-view-card="${esc(c.code)}" aria-label="${esc(tt(`Посмотреть карту ${c.code}`, `View card ${c.code}`))}"><img src="${esc(c.thumb)}" alt="" loading="lazy"></button>` : `<div class="mc-img"><img src="${esc(c.thumb)}" alt="${esc(c.code)}" loading="lazy"></div>`}
          ${c.status === 'published' ? `<p class="small muted" style="margin:0">${esc(tt('Выбрали для разговора', 'Chosen for a conversation'))}: <b>${c.selectedCount || 0}</b></p>` : ''}
          ${c.status === 'published' ? `<div class="mc-actions"><button class="btn sm" type="button" data-replace-pick="${esc(c.code)}" aria-label="${esc(tt(`Новая версия карты ${c.code}`, `New version of card ${c.code}`))}">${esc(tt('Новая версия', 'New version'))}</button><input type="file" accept="image/jpeg,image/png" data-replace="${esc(c.code)}" hidden tabindex="-1">
            <button class="linkbtn mc-remove" type="button" data-withdraw="${esc(c.code)}">${esc(tt('Убрать', 'Remove'))}</button></div>` : ''}
          ${c.status === 'published' && (c.oldVersions || []).length ? `<div class="mc-vers small"><span class="muted">${esc(tt(`Сейчас в галерее: ${c.version}. Прежние версии:`, `In the gallery now: ${c.version}. Earlier versions:`))}</span>
            ${c.oldVersions.map((v) => (v.revoked ? `<span class="muted">${esc(v.label)} — ${esc(tt('разрешение отозвано', 'permission withdrawn'))}</span>` : `<button class="linkbtn small" type="button" data-revoke="${esc(c.code)}" data-vid="${v.id}" data-vl="${esc(v.label)}">${esc(tt(`Отозвать разрешение на ${v.label}`, `Withdraw permission for ${v.label}`))}</button>`)).join(' ')}</div>` : ''}
          <div class="mc-ask"></div>
        </article>`).join('') : ''}</div>
      ${showAll ? group(tt('Отклонённые и снятые', 'Declined and withdrawn'), other) : other.length ? `<p class="small" style="margin:6px 0 0"><a href="${u('/artist?all=1')}">${esc(tt('Показать все работы, включая отклонённые', 'Show all works, including declined'))}</a></p>` : ''}
      <div id="ask"></div>
    </div>`;
  const ask = ctx.main.querySelector('#ask');
  // полный текст соглашения, снятие работы с рассмотрения, отзыв разрешения на прежнюю версию карты
  ctx.main.addEventListener('click', async (e) => {
    if (e.target.closest('[data-full]') && termsEd) { openFull(termsEd); return; }
    const ww = e.target.closest('[data-wwithdraw]');
    if (ww) {
      if (!confirm(tt('Снять работу с рассмотрения? Кураторы перестанут её видеть, изображение будет удалено.', 'Withdraw the work from review? Curators will no longer see it and the image will be deleted.'))) return;
      try { await api(`/api/artist/works/${ww.dataset.wwithdraw}/withdraw`, { method: 'POST' }); actNote(tt('Работа снята с рассмотрения', 'The work was withdrawn from review')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
      return;
    }
    const rv = e.target.closest('[data-revoke]');
    if (rv) {
      if (!confirm(tt(`Отозвать разрешение на версию ${rv.dataset.vl} карты ${rv.dataset.revoke}? Эта версия больше не будет использоваться, её файлы будут удалены, фасилитаторы получат уведомление. Текущая версия остаётся в галерее.`, `Withdraw permission for version ${rv.dataset.vl} of card ${rv.dataset.revoke}? This version will no longer be used, its files will be deleted and facilitators will be notified. The current version stays in the gallery.`))) return;
      try { await api(`/api/artist/cards/${rv.dataset.revoke}/versions/${rv.dataset.vid}/revoke`, { method: 'POST' }); actNote(tt('Разрешение на прежнюю версию отозвано', 'Permission for the earlier version withdrawn')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
    }
  });
  ctx.main.querySelectorAll('[data-fix]').forEach((f) => f.image.addEventListener('change', async () => {
    if (!f.image.files.length) return;
    const pr = await prepareImage(f.image.files[0]); // пропорции не 7 : 12 — выбор фрагмента (07.12.2026)
    if (!pr || pr.error) { if (pr) actNote(pr.error); f.image.value = ''; return; }
    const fd = new FormData(); fd.append('image', pr.file); fd.append('note', f.note.value);
    if (termsEd) {
      const cb = f.querySelector(`#fixterms-${f.dataset.fix}`);
      if (!cb.checked) { actNote(termsEd.short.check); f.image.value = ''; cb.focus(); return; }
      try { fd.append('consentId', String(await accept(termsEd.id, 'resubmit', 'work:' + f.dataset.fix))); } catch (x) { actNote(errorText(x), { error: true }); return; }
    }
    f.querySelector('label.btn').classList.add('busy');
    try { await api(`/api/artist/works/${f.dataset.fix}/versions`, { method: 'POST', form: fd }); actNote(tt('Исправленная версия отправлена кураторам', 'Corrected version sent to curators')); ctx.rerender(); }
    catch (x) { actNote(errorText(x), { error: true }); f.querySelector('label.btn').classList.remove('busy'); f.image.value = ''; }
  }));
  ctx.main.querySelector('#mycards').addEventListener('click', (e) => {
    // 12.12.2026 (UX-аудит): «Новая версия» — кнопка (фокус с клавиатуры, имя с номером карты); выбор файла — прежний обработчик change
    const rp = e.target.closest('[data-replace-pick]');
    if (rp) { const inp = rp.parentElement.querySelector('[data-replace]'); if (inp) inp.click(); return; }
    // улучшение 12.12.2026: миниатюра опубликованной карты — просмотр действующей версии; закрыли — фокус и прокрутка на месте
    const vc = e.target.closest('[data-view-card]');
    if (vc) { const c = data.cards.find((x) => x.code === vc.dataset.viewCard); if (c) openViewer({ cards: [{ code: c.code, thumb: c.thumb, full: c.full, width: c.width, height: c.height }], index: 0, mode: 'admin' }); return; }
    const w = e.target.closest('[data-withdraw]'); if (!w) return;
    const code = w.dataset.withdraw; // номер — именно той карты, на которой нажали
    const slot = w.closest('.my-card').querySelector('.mc-ask');
    ctx.main.querySelectorAll('.mc-ask').forEach((x) => { if (x !== slot) x.innerHTML = ''; });
    slot.innerHTML = `<div class="notice red stack"><b>${esc(tt(`Убрать карту ${code} с сайта?`, `Remove card ${code} from the site?`))}</b>
      <span>${esc(tt('Вы отзываете разрешение на её использование. Карта сразу исчезнет из галереи, игр и подборок, её файлы будут удалены с сайта. Фасилитаторы получат уведомление с номером карты — без вашего имени и без изображения. Копии, ранее сохранённые или распечатанные другими людьми, могут остаться у них.', 'You withdraw permission to use it. The card will disappear from the gallery, games and collections at once, and its files will be deleted from the site. Facilitators will get a notice with the card number — without your name or the image. Copies saved or printed earlier by other people may remain with them.'))}</span>
      <div class="row"><button class="btn danger" type="button" data-yes>${esc(tt('Да, убрать', 'Yes, remove'))}</button><button class="linkbtn" type="button" data-no>${esc(tt('Отмена', 'Cancel'))}</button></div></div>`;
    slot.scrollIntoView({ behavior: 'smooth', block: 'center' });
    slot.querySelector('[data-no]').onclick = () => { slot.innerHTML = ''; };
    slot.querySelector('[data-yes]').onclick = async () => {
      try { await api(`/api/artist/cards/${code}/withdraw`, { method: 'POST' }); actNote(tt('Карта убрана с сайта', 'Card removed')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
    };
  });
  ctx.main.querySelector('#mycards').addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-replace]'); if (!inp || !inp.files[0]) return;
    const code = inp.dataset.replace;
    const pr = await prepareImage(inp.files[0]); // пропорции не 7 : 12 — выбор фрагмента (07.12.2026)
    if (!pr || pr.error) { if (pr) actNote(pr.error); inp.value = ''; return; }
    const picked = pr.file;
    ask.innerHTML = `<div class="notice stack"><b>${esc(tt(`Новая версия карты ${code}`, `New version of card ${code}`))}</b>
      <span>${esc(tt('Опубликованная версия остаётся видна, пока куратор не одобрит замену. Куратор решит: это исправление той же карты (номер и обсуждение сохранятся) или новая карта (новый номер и своё обсуждение).', 'The published version stays visible until a curator approves the replacement. The curator decides: a fix of the same card (number and discussion kept) or a new card (new number and its own discussion).'))}</span>
      <label class="field">${esc(tt('Что изменилось', 'What changed'))}<input type="text" id="rnote" maxlength="300"></label>
      ${termsEd ? miniHtml(termsEd, 'rterms') : `<label class="check"><input type="checkbox" id="rterms"> <span>${esc(tt('Я принимаю условия публикации', 'I accept the publication terms'))} (<a href="${u('/terms')}" target="_blank">${esc(tt('условия', 'terms'))}</a>)</span></label>`}
      <div class="row"><button class="btn dark" type="button" data-send>${esc(tt('Отправить на рассмотрение', 'Send for review'))}</button><button class="linkbtn" type="button" data-no>${esc(tt('Отмена', 'Cancel'))}</button></div></div>`;
    ask.scrollIntoView({ behavior: 'smooth', block: 'center' });
    ask.querySelector('[data-no]').onclick = () => { ask.innerHTML = ''; inp.value = ''; const b = ctx.main.querySelector(`[data-replace-pick="${code}"]`); if (b) b.focus(); };
    ask.querySelector('[data-send]').onclick = async () => {
      const fd = new FormData();
      fd.append('image', picked); fd.append('note', ask.querySelector('#rnote').value);
      fd.append('termsAccepted', String(ask.querySelector('#rterms').checked)); fd.append('termsVersion', session.config.termsVersion);
      if (termsEd) {
        if (!ask.querySelector('#rterms').checked) { actNote(termsEd.short.check); return; }
        try { fd.append('consentId', String(await accept(termsEd.id, 'replacement', code))); } catch (x) { actNote(errorText(x), { error: true }); return; }
      }
      try { const r = await api(`/api/artist/cards/${code}/replace`, { method: 'POST', form: fd }); actNote(tt('Новая версия отправлена', 'New version sent')); ctx.navigate('/artist/works/' + r.id); } catch (x) { actNote(errorText(x), { error: true }); }
    };
  });
}

// Подача работы — 4 шага (17.11.2026): условия использования → руководство для автора → изображения → отправка.
// Руководства автора владелец пришлёт позже: здесь — явная временная заглушка (содержание не придумываем).
// Отправка показывает ход загрузки и обработку; при сбое файлы остаются, «Повторить» безопасен — у отправки свой ключ,
// и повтор не создаёт вторую подачу.
const TERMS_KEY = 'dc_terms_ok';
// Выбранные файлы подачи в памяти страницы (12.12.2026): ушли в гайд, профиль или по меню — стрелка «Назад» вернёт на тот же
// шаг с теми же файлами, кадрами и рассказами. Только до перезагрузки вкладки и только для того же аккаунта.
let keepFiles = null;
// куда ведёт «Назад» с шага 1, если подача открыта по прямой ссылке
const entryPath = () => (hasRole('artist') ? '/artist' : '/artist/about');
export async function submit(ctx) {
  if (!session.user) { // гостю — вход с возвратом в подачу и ссылка на требования (05.12.2026)
    needLogin(ctx.main, tt('Чтобы подать работу, войдите по email — без пароля.', 'To submit a work, sign in with email — no password.'));
    const box = ctx.main.querySelector('.card-ui'); if (box) box.insertAdjacentHTML('beforeend', `<p class="small" style="margin:0"><a href="${u('/artist/criteria')}">${esc(tt('Посмотреть требования к работе', 'See the requirements for a work'))}</a></p>`);
    return;
  }
  let step = 1; let files = []; let result = null; let fileErrs = [];
  // исходники кадрированных файлов (07.12.2026): crops[i] = { original, rect } — чтобы выбрать кадр заново; null — файл уже 7 : 12
  let crops = [];
  let storyTexts = []; // необязательный рассказ «От автора» к каждому файлу (по порядку) — публикуется вместе с картой
  let storyOpen = false; // шаг 4: поле рассказа раскрыто (08.12.2026: кнопка-переключатель «Рассказ от автора»)
  let accepted = false; try { accepted = localStorage.getItem(TERMS_KEY) === session.config.termsVersion; } catch { /* */ }
  // Новая редакция соглашения (25.11.2026): включается только после публикации администрацией. Администрация видит
  // предпросмотр по ?terms=preview — согласие в предпросмотре не записывается.
  const newTerms = !!(session.config.authorTerms && session.config.authorTerms.active);
  const preview = !newTerms && ctx.query.get('terms') === 'preview' && hasRole('admin');
  let ed = null; let consentId = null; let checked = false; let termsMsg = '';
  // Повторная подача (15.12.2026): была подача, гайд засчитан, действующие условия уже принимались — сразу загрузка, «Шаг 1 из 2».
  // Внутренние номера шагов остаются: 1 — условия, 2 — гайд, 3 — загрузка, 4 — отправка; flow — какие из них показываем.
  // Первая подача и предпросмотр администрации — все четыре. Не загрузилось состояние — тоже все четыре (ничего не пропускаем).
  let st = null;
  if (!preview) { try { st = await api('/api/artist/submit-state'); } catch { st = null; } if (!ctx.alive()) return; }
  let flow = !st || !st.prior ? [1, 2, 3, 4] : [...(st.termsAccepted ? [] : [1]), ...(st.guideDone ? [] : [2]), 3, 4];
  // прежние условия (их текст: «согласие запомнится для следующих подач») — прежнее согласие этого аккаунта, подтверждённое сервером
  if (st && st.mode === 'legacy' && st.termsAccepted) accepted = true;
  // опубликованная редакция: согласие фиксируется для каждой работы — без шага условий галочка стоит на шаге отправки
  const tickOnSend = () => !!(st && st.perWork && ed && !flow.includes(1));
  const pos = () => Math.max(0, flow.indexOf(step));
  const go = (d) => { step = flow[Math.min(flow.length - 1, Math.max(0, pos() + d))]; };
  // возврат из полного гайда или профиля — на то же место (07.12.2026); файлы не сохраняются — после шага 3 вернёмся к загрузке
  const saved = loadSubmit();
  const fit = (n) => { const k = Math.min(Math.max(1, n | 0), 4); return flow.includes(k) ? k : flow.find((x) => x >= k) || flow[0]; };
  step = flow[0];
  if (saved && !ctx.query.get('terms')) { step = fit(Math.min(saved.step | 0, 3)); consentId = saved.consentId || null; checked = !!saved.checked; if (saved.accepted) accepted = true; }
  if (saved && keepFiles && keepFiles.uid === session.user.id && keepFiles.files.length && !ctx.query.get('terms')) {
    files = keepFiles.files.slice(); crops = keepFiles.crops.slice(); storyTexts = keepFiles.storyTexts.slice(); storyOpen = keepFiles.storyOpen;
    step = fit(saved.step);
  } else if (!saved) keepFiles = null;
  if (newTerms || preview) {
    try {
      if (newTerms) ed = (await loadTerms()).edition;
      else { const d = (await api('/api/admin/terms')).drafts; ed = d.find((x) => x.lang === 'ru'); }
    } catch (e) { return failed(ctx.main, e, ctx.rerender); }
    if (!ctx.alive()) return;
  }
  // Отправка по одному файлу (11.12.2026): ключ подачи + номер части у каждого файла. Отправленные файлы уходят из списка,
  // их работы копятся в sent; повтор отправляет только оставшиеся, сервер повтор части не дублирует.
  const send = { state: 'idle', progress: 0, error: '', key: null, n: 0, total: 0, sent: [] }; // idle | uploading | processing | error
  const partNo = new WeakMap(); let nextPart = 0; const partOf = (f) => { if (!partNo.has(f)) partNo.set(f, nextPart++); return partNo.get(f); };
  // ключ подачи меняется только пока ничего не отправлено: после частичной отправки остальные файлы — в ту же подачу
  const resetKey = () => { if (!send.sent.length) { send.key = null; nextPart = 0; } };
  // «Краткие критерии для авторов» (03.12.2026): шаг 2 — ознакомление с 10 разделами (в аккаунте); засчитано — не сбрасывается
  let crit = null; api('/api/author/criteria').then((x) => { crit = x; if (step === 2 && !result) draw(); }).catch(() => {});
  const critDone = () => !!(crit && crit.progress && crit.progress.done);
  const TITLES = [ed ? ed.short.title : tt('Условия использования работы', 'Terms of use of the work'), tt('Руководство для автора', 'Guide for the author'), tt('Загрузите изображение', 'Upload an image'), tt('Отправка', 'Submission')];
  const urls = new Map(); const urlOf = (f) => { if (!urls.has(f)) urls.set(f, URL.createObjectURL(f)); return urls.get(f); };
  // 07.12.2026: без локальной ссылки «Кабинет» — слева «Шаг N из 4»; в кабинет — обычной навигацией
  // 08.12.2026: вверху каждого шага — значок «На главную» (рядом со строкой «Шаг N из 4»); data-home — общая полоса
  // «Назад / На главную» над страницей не рисуется, чтобы значок не повторялся
  // 11.12.2026: слева вверху — домик и стрелка «Назад» (как на других страницах), под ними «Шаг N из 4»; второго домика справа нет.
  // «Назад» — на предыдущий шаг (данные, отметки и файлы остаются), с шага 1 — туда, откуда пришли.
  const navLine = () => `<div class="back-bar sb-nav"><a class="nav-ic" data-home href="${u('/')}" aria-label="${esc(tt('На главную', 'Home'))}" title="${esc(tt('На главную', 'Home'))}">${ic.home}</a><a class="nav-ic" data-sb-back href="${u(pos() > 0 ? '/artist/submit' : entryPath())}" aria-label="${esc(tt('Назад', 'Back'))}" title="${esc(tt('Назад', 'Back'))}">${ic.arrowLeft}</a></div>`;
  const stepLine = () => `${navLine()}<p class="small muted sb-step">${esc(tt(`Шаг ${pos() + 1} из ${flow.length}`, `Step ${pos() + 1} of ${flow.length}`))}</p>${stepsBar(pos() + 1, flow.length)}`;
  const head = () => `${stepLine()}<h1>${esc(TITLES[step - 1])}</h1>`;
  const thumbs = (rm) => `<div class="cells" id="prev">${files.map((f, i) => `<div class="cell"><div class="tile sb-tile" style="cursor:default"><img src="${urlOf(f)}" alt=""></div><small>${esc(crops[i] ? crops[i].original.name : f.name)}</small>${rm ? `<button class="mini-btn r" type="button" data-rm="${i}" aria-label="${esc(tt('Убрать', 'Remove'))} ${esc(f.name)}">${ic.x}</button>` : ''}
    ${rm ? `<button class="linkbtn small sb-recrop" type="button" data-recrop="${i}">${esc(tt('Изменить кадр', 'Change the frame'))}</button>` : ''}</div>`).join('')}</div>`;
  const draw = () => {
    let body;
    if (result) {
      const many = result.ids.length > 1;
      body = `<h1 style="color:var(--on-navy)">${esc(many ? tt('Изображения отправлены', 'Images sent') : tt('Изображение отправлено', 'Image sent'))}</h1>
        ${result.failed && result.failed.length ? `<div class="notice small">${esc(tt('Не удалось принять:', 'Could not be accepted:'))} ${esc(result.failed.join(', '))}</div>` : ''}
        ${timeline([
          { title: many ? tt('Работы отправлены', 'Works sent') : tt('Работа отправлена', 'Work sent'), state: 'done' },
          { title: tt('Проверка кураторами', 'Curators’ review'), state: 'now' },
          { title: tt('Решение', 'Decision'), note: [tt('Работа опубликована', 'The work is published'), tt('Возвращена на доработку с указанием причины', 'Returned for changes with a reason'), tt('Отклонена с указанием причины', 'Declined with a reason')], state: 'todo' },
        ])}
        <p class="small" style="margin:0;color:var(--on-navy)">${esc(tt('Статус каждой работы виден в кабинете автора. Если включены уведомления, вам придёт оповещение.', 'The status of each work is shown in the author space. If notifications are on, you will get an alert.'))}</p>
        <div class="row"><a class="btn yellow" href="${u('/artist')}">${esc(tt('В кабинет', 'To the author space'))}</a></div>`;
    } else if (step === 1 && ed) {
      // шаг 1 по новой редакции: тексты — дословно с сервера; галочка не отмечена; кнопка — после галочки
      body = `${stepLine()}
        ${preview ? `<p class="notice demo small">${esc(tt('Предпросмотр для администрации: новая редакция ещё не включена в приём работ, согласие здесь не записывается.', 'Administration preview: the new version is not yet enabled for submissions; consent is not recorded here.'))}</p>` : ''}
        <div class="at-step">${stepHtml(ed, { checked })}</div>
        ${termsMsg ? `<p class="form-error" role="alert">${esc(termsMsg)}</p>` : ''}
        <div><button class="btn yellow" type="button" id="tnext" ${checked ? '' : 'disabled'}>${esc(ed.short.cta)}</button></div>`;
    } else if (step === 1) {
      body = `${head()}
        <p>${esc(tt('Публикация добровольная. Прочитайте короткое условие и отметьте галочку — согласие запомнится для следующих подач.', 'Publishing is voluntary. Read the short condition and tick the box — your consent is remembered for next submissions.'))}</p>
        <label class="check card-ui flat"><input type="checkbox" id="terms" ${accepted ? 'checked' : ''}>
          <span>${esc(tt('Я принимаю условия публикации и разрешаю бесплатно показывать эту работу в галерее Dialogue Cards и в подборках для встреч Dialogue Flow. Использование работы в печатной колоде согласуется со мной отдельно.', 'I accept the publication terms and allow this work to be shown free of charge in the Dialogue Cards gallery and in selections for Dialogue Flow meetings. Use of the work in a printed deck will be agreed with me separately.'))}
          <a href="${u('/terms')}" target="_blank">${esc(tt('Полные условия', 'Full terms'))}</a></span></label>
        <div><button class="btn yellow" type="button" id="next" ${accepted ? '' : 'disabled'}>${esc(tt('Дальше', 'Next'))}</button></div>`;
    } else if (step === 2) {
      const pr = crit && crit.progress;
      // 07.12.2026: «Открыть гайд» / «Скачать гайд», затем «Краткие критерии» с отметками; строка про имя автора — внутри раздела
      // «Технические требования»; приглашение на занятия — отдельной второстепенной ссылкой после критериев
      body = `${head()}
        ${downloadHtml()}
        <h2 class="sb-h2">${esc(tt('Краткие критерии', 'Short criteria'))}</h2>
        ${!crit ? `<p class="muted">${esc(tt('Загрузка…', 'Loading…'))}</p>`
          : `${pr && pr.done && !pr.allRead && pr.priorSubmissions ? `<p class="small" style="margin:0">${esc(tt('Ты уже подавал(а) работы — ознакомление засчитано. Разделы можно перечитать.', 'You have submitted works before — this step is counted. You can reread the sections.'))}</p>`
            : `<p class="small" style="margin:0">${esc(tt('Перед первой подачей прочитай все разделы. Отметки сохранятся в аккаунте.', 'Before your first submission, read all sections. Your marks will be saved in your account.'))}</p>`}
            <div id="crit" class="stack" style="gap:10px"></div>`}
        ${inviteHtml({ ty: true })}
        <div class="row"><button class="btn light" type="button" id="back">${esc(tt('Назад', 'Back'))}</button><button class="btn yellow" type="button" id="next" ${critDone() ? '' : 'disabled'}>${esc(tt('Дальше', 'Next'))}</button></div>`;
    } else if (step === 3) {
      // 08.12.2026: заголовок, подпись; до выбора — пояснение и «Выбрать изображения»; после — превью, пояснение один раз,
      // «Добавить ещё» и «Отправка» (шаг 4; на рассмотрение работа уходит только по кнопке шага 4)
      const note = `<p class="small" style="margin:0">${esc(tt('Можно добавить несколько изображений. Каждая работа рассматривается отдельно.', 'You can add several images. Each work is reviewed separately.'))}</p>`;
      const pick = (label, cls) => `<label class="btn ${cls} sb-pick">${ic.plus || ''} ${esc(label)}<input type="file" id="files" accept="image/jpeg,image/png" multiple class="sr-only"></label>`;
      const errs = `<div class="form-error" id="err" role="alert">${fileErrs.length ? `<ul class="up-errs">${fileErrs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`;
      // сокращённый путь (15.12.2026): гайд и условия — по ссылкам здесь же
      const docs = flow.includes(1) && flow.includes(2) ? '' : `<p class="small sb-docs" style="margin:0"><a href="${u('/artist/guide')}">${esc(tt('Гайд для автора', 'Guide for authors'))}</a> · ${ed ? `<button class="linkbtn" type="button" data-full>${esc(tt('Условия участия', 'Terms of participation'))}</button>` : `<a href="${u('/terms')}">${esc(tt('Условия участия', 'Terms of participation'))}</a>`}</p>`;
      body = `${head()}${docs}
        ${files.length ? `${thumbs(true)}
          <div class="sb-more">${pick(tt('Добавить ещё', 'Add more'), 'y-line')}</div>
          <p class="small muted" style="margin:0">${esc(tt('Вертикальный формат 7:12, JPEG или PNG, до 10 МБ на файл. Каждая работа рассматривается отдельно.', 'Vertical format 7:12, JPEG or PNG, up to 10 MB per file. Each work is reviewed separately.'))}</p>${errs}
          <div class="row sb-acts"><button class="btn yellow" type="button" id="next">${esc(tt('Отправка', 'Submission'))}</button></div>`
          : `<p class="small muted" style="margin:0">${esc(UPLOAD_HINT())}</p>${note}${errs}<div class="row sb-acts">${pick(tt('Выбрать изображения', 'Choose images'), 'yellow')}</div>`}`;
    } else {
      const busy = send.state === 'uploading' || send.state === 'processing';
      const pct = Math.round(send.progress * 100); // общий ход по всем файлам
      body = `${head()}
        <p style="margin:0">${esc(tt('Отправьте работу и дождитесь решения.', 'Send your work and wait for the decision.'))}</p>
        ${thumbs(false)}
        <p class="small muted" style="margin:0">${esc(tt('Автор в карточке:', 'Author name on cards:'))} <b>${esc(session.user.publicName)}</b></p>
        <button class="btn y-outline sb-story-t" type="button" id="storyT" aria-expanded="${storyOpen}" aria-controls="storyBox" ${busy ? 'disabled' : ''}>${esc(tt('Рассказ от автора', 'A story from the author'))}</button>
        <div class="sb-story stack" id="storyBox" ${storyOpen ? '' : 'hidden'}>
          <p class="small muted" style="margin:0">${esc(tt('По желанию добавьте историю создания', 'If you like, add the story of how it was made'))}</p>
          ${files.map((f, i) => `<label class="field small" for="sst-${i}">${files.length > 1 ? esc(crops[i] ? crops[i].original.name : f.name) : esc(tt('Рассказ', 'Story'))}</label><textarea id="sst-${i}" data-sst="${i}" rows="4" maxlength="6000" ${busy ? 'disabled' : ''}>${esc(storyTexts[i] || '')}</textarea>`).join('')}
        </div>
        ${tickOnSend() ? `<label class="check card-ui flat sb-tick"><input type="checkbox" id="wterms" ${checked ? 'checked' : ''} ${busy ? 'disabled' : ''}>
          <span>${esc(ed.short.check)} <button class="linkbtn" type="button" data-full>${esc(ed.short.link)}</button></span></label>
          ${termsMsg ? `<p class="form-error" role="alert">${esc(termsMsg)}</p>` : ''}` : ''}
        ${send.sent.length ? `<p class="small sb-sent" style="margin:0">${esc(tt(`Уже отправлено: ${send.sent.length}. Осталось: ${files.length}.`, `Already sent: ${send.sent.length}. Left: ${files.length}.`))}</p>` : ''}
        ${busy ? `<div class="upl" role="status" aria-live="polite"><div class="upl-bar"><i style="width:${pct}%"></i></div>
          <span class="small">${esc(send.total > 1 ? tt(`Файл ${send.n} из ${send.total}: `, `File ${send.n} of ${send.total}: `) : '')}${esc(send.state === 'uploading' ? tt(`загрузка ${pct}%`, `uploading ${pct}%`) : tt('сервер сохраняет изображение…', 'the server is saving the image…'))}</span></div>` : ''}
        ${send.state === 'error' ? `<div class="notice small" role="alert"><b>${esc(send.sent.length ? tt('Отправлено не всё.', 'Not everything was sent.') : tt('Не отправлено.', 'Not sent.'))}</b> ${esc(send.error)} ${esc(send.sent.length ? tt('Отправленные работы уже у кураторов. Повторите — уйдут только оставшиеся файлы.', 'The works already sent are with the curators. Retry — only the remaining files will be sent.') : tt('Файлы на месте — можно повторить: вторая подача не создастся.', 'Your files are still here — you can retry: no duplicate submission will be created.'))}</div>` : ''}
        <div class="sb-send-acts"><button class="btn yellow" type="button" id="send" ${busy || !files.length || (tickOnSend() && !checked && !send.sent.length) ? 'disabled' : ''}>${esc(busy ? tt('Отправляем…', 'Sending…') : send.state === 'error' ? tt('Повторить отправку', 'Retry sending') : tt('Отправить на рассмотрение', 'Send for review'))}${!busy && files.length > 1 ? ` (${files.length})` : ''}</button>
          <button class="btn light" type="button" id="back" ${busy ? 'disabled' : ''}>${esc(tt('Назад', 'Back'))}</button></div>`;
    }
    ctx.main.innerHTML = `<div class="wrap page narrow stack"><div class="card-ui ${result ? 'navy' : ''} stack sb-flow">${body}</div></div>`;
    if (result) { clearSubmit(); keepFiles = null; } else if (!preview) { saveSubmit({ step, consentId, checked, accepted }); keepFiles = { uid: session.user.id, files, crops, storyTexts, storyOpen }; }
    wire();
  };
  const wire = () => {
    const $ = (q) => ctx.main.querySelector(q);
    const fl = $('[data-full]'); if (fl && ed) fl.onclick = () => openFull(ed);
    const tn = $('#tnext');
    if (tn) {
      const tc = $('#terms'); tc.onchange = () => { checked = tc.checked; tn.disabled = !checked; };
      tn.onclick = async () => {
        if (!checked) return;
        if (preview) { go(1); draw(); window.scrollTo(0, 0); return; }
        tn.disabled = true;
        try { consentId = await accept(ed.id, 'submit'); termsMsg = ''; go(1); draw(); window.scrollTo(0, 0); }
        catch (x) { tn.disabled = false; termsMsg = errorText(x); if (x.code === 'terms_changed') { resetTermsCache(); ed = (await loadTerms()).edition; checked = false; } draw(); }
      };
      return;
    }
    const t = $('#terms');
    if (t) t.onchange = () => { accepted = t.checked; try { if (accepted) localStorage.setItem(TERMS_KEY, session.config.termsVersion); else localStorage.removeItem(TERMS_KEY); } catch { /* */ } $('#next').disabled = !accepted; };
    const cb = $('#crit'); if (cb && crit) mountSections(cb, crit, { compact: true, onChange: (p) => { crit.progress = p; const n = $('#next'); if (n) n.disabled = !p.done; } });
    // шаг 2 при повторной подаче с засчитанным гайдом не показывается (15.12.2026); прежние отметки прочтения остаются
    const nx = $('#next'); if (nx) nx.onclick = () => { go(1); draw(); window.scrollTo(0, 0); };
    const bk = $('#back'); if (bk) bk.onclick = () => { go(-1); draw(); window.scrollTo(0, 0); };
    const wt = $('#wterms'); if (wt) wt.onchange = () => { checked = wt.checked; termsMsg = ''; const b = $('#send'); if (b) b.disabled = !files.length || !checked; };
    const sb = $('[data-sb-back]');
    if (sb) sb.onclick = (e) => {
      e.preventDefault();
      if (send.state === 'uploading' || send.state === 'processing') return;
      if (pos() > 0) { go(-1); draw(); window.scrollTo(0, 0); return; }
      // с шага 1 — туда, откуда пришли; файлы и отметки этой вкладки помнит saveSubmit
      if (history.state && history.state.depth > 0) history.back(); else ctx.navigate(entryPath());
    };
    wireGuideActions(ctx.main);
    const fi = $('#files');
    if (fi) fi.onchange = async () => {
      // проверка до отправки: тип по содержимому, вес, пропорции (те же правила проверяет сервер). Пропорции не 7 : 12 —
      // окно выбора фрагмента по очереди для каждого такого файла; отправляется подтверждённый кадр.
      const picked = [...fi.files]; fi.value = ''; fileErrs = [];
      for (const f0 of picked) {
        if (files.length >= 20) { fileErrs.push(tt('За одну отправку — не больше 20 файлов.', 'Up to 20 files per submission.')); break; }
        const r = await prepareImage(f0);
        if (!r) continue; // «Отмена» — файл не добавляется
        if (r.error) { fileErrs.push(r.error); continue; }
        files.push(r.file); crops.push(r.original ? { original: r.original, rect: r.rect } : null);
      }
      resetKey(); draw();
    };
    const pv = $('#prev'); if (pv) pv.onclick = async (e) => {
      const r = e.target.closest('[data-rm]');
      if (r) { const k = Number(r.dataset.rm); files.splice(k, 1); crops.splice(k, 1); storyTexts.splice(k, 1); fileErrs = []; resetKey(); draw(); return; }
      const c = e.target.closest('[data-recrop]'); if (!c) return;
      // «Изменить кадр» у каждого файла (11.12.2026): у файла 7 : 12 исходник — он сам
      const k = Number(c.dataset.recrop); const cr = crops[k] || { original: files[k], rect: null };
      const x = await recrop(cr.original, cr.rect);
      if (!x) return; // «Отмена» — прежний кадр остаётся
      if (x.error) { fileErrs = [x.error]; draw(); return; }
      const old = files[k]; if (urls.has(old)) { URL.revokeObjectURL(urls.get(old)); urls.delete(old); }
      files[k] = x.file; crops[k] = x.original ? { original: x.original, rect: x.rect } : null; fileErrs = []; resetKey(); draw();
    };
    ctx.main.querySelectorAll('[data-sst]').forEach((t) => t.addEventListener('input', () => { storyTexts[Number(t.dataset.sst)] = t.value; }));
    const stT = $('#storyT');
    if (stT) stT.onclick = () => {
      storyOpen = !storyOpen; if (keepFiles) keepFiles.storyOpen = storyOpen; stT.setAttribute('aria-expanded', String(storyOpen)); $('#storyBox').hidden = !storyOpen;
      if (storyOpen) { const t0 = $('[data-sst]'); if (t0) t0.focus({ preventScroll: false }); }
    };
    const sd = $('#send');
    if (sd) sd.onclick = async () => {
      if (send.state === 'uploading' || send.state === 'processing') return;
      // согласие на эту отправку — по галочке на шаге отправки (повторная подача при опубликованной редакции)
      if (tickOnSend() && !consentId && !send.sent.length) {
        if (!checked) return;
        try { consentId = await accept(ed.id, 'submit'); termsMsg = ''; }
        catch (x) {
          if (x.code === 'terms_changed') { resetTermsCache(); try { ed = (await loadTerms()).edition; } catch { /* */ } checked = false; if (!flow.includes(1)) flow.unshift(1); step = 1; termsMsg = tt('Условия обновились — ознакомьтесь и подтвердите их ещё раз.', 'The terms have been updated — please read and confirm them again.'); draw(); window.scrollTo(0, 0); return; }
          termsMsg = errorText(x); draw(); return;
        }
      }
      if (!send.key) send.key = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, '');
      const withStory = storyTexts.some((x) => x && x.trim());
      const queue = files.map((f, i) => ({ f, part: partOf(f), story: storyTexts[i] || '' }));
      const totalBytes = queue.reduce((n, x) => n + x.f.size, 0) || 1; let doneBytes = 0;
      Object.assign(send, { state: 'uploading', progress: 0, error: '', n: 0, total: queue.length }); draw();
      let last = 0;
      for (const item of queue) {
        send.n++;
        const fd = new FormData();
        fd.append('images', await withKindType(item.f)); // тип по содержимому, а не по имени файла (08.12.2026)
        if (withStory) fd.append('stories', item.story);
        fd.append('termsAccepted', String(accepted)); fd.append('termsVersion', session.config.termsVersion);
        fd.append('clientKey', send.key); fd.append('part', String(item.part));
        if (consentId) fd.append('consentId', String(consentId));
        send.state = 'uploading'; draw();
        try {
          const r = await upload('/api/artist/works', fd, (p) => {
            send.progress = Math.min(1, (doneBytes + p * item.f.size) / totalBytes);
            if (p >= 1 && send.state === 'uploading') { send.state = 'processing'; draw(); } else if (send.progress - last > 0.04) { last = send.progress; draw(); }
          });
          send.sent.push(...((r && r.ids) || []));
          doneBytes += item.f.size;
          // отправленный файл уходит из списка: при сбое следующего повтор отправит только оставшиеся
          const k = files.indexOf(item.f);
          if (k >= 0) { files.splice(k, 1); crops.splice(k, 1); storyTexts.splice(k, 1); }
        } catch (x) {
          // редакция изменилась или согласие не принято — вернуть к условиям (только пока ничего не отправлено:
          // после первой части подача уже создана и согласие к ней привязано)
          if (ed && !send.sent.length && (x.code === 'terms_changed' || x.code === 'terms_required')) { resetTermsCache(); try { ed = (await loadTerms()).edition; } catch { /* */ } consentId = null; checked = false; if (!flow.includes(1)) flow.unshift(1); step = 1; termsMsg = x.code === 'terms_changed' ? tt('Условия обновились — ознакомьтесь и подтвердите их ещё раз.', 'The terms have been updated — please read and confirm them again.') : errorText(x); Object.assign(send, { state: 'idle', error: '' }); draw(); window.scrollTo(0, 0); return; }
          const nm = crops[files.indexOf(item.f)] ? crops[files.indexOf(item.f)].original.name : item.f.name;
          Object.assign(send, { state: 'error', error: `«${(x.data && x.data.file) || nm}»: ${errorText(x)}` }); draw();
          return;
        }
      }
      result = { ids: send.sent.slice(), failed: [] };
      files = []; crops = []; storyTexts = []; storyOpen = false; consentId = null; checked = false; urls.forEach((x) => URL.revokeObjectURL(x)); urls.clear();
      Object.assign(send, { state: 'idle', key: null, sent: [] }); draw(); window.scrollTo(0, 0);
    };
  };
  draw();
}

export async function work(ctx, id) {
  if (!session.user) return needLogin(ctx.main, '');
  loading(ctx.main);
  let w;
  try { w = await api(`/api/works/${id}`); } catch (e) {
    if (!ctx.alive()) return;
    if (e.status === 404) { ctx.main.innerHTML = `<div class="wrap page narrow"><p class="empty">${esc(tt('Работа не найдена.', 'Work not found.'))}</p></div>`; return; }
    return failed(ctx.main, e, ctx.rerender);
  }
  if (!ctx.alive()) return;
  const r = w.lastResult;
  const steps = [
    { title: tt('Отправлено', 'Sent'), note: fmtDate(w.createdAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), state: 'done' },
    { title: w.status === 'discussion' ? tt('На обсуждении кураторов', 'Curators are discussing') : w.status === 'recommended' ? tt('Кураторы рекомендовали — ждёт решения администратора', 'Recommended by curators — awaiting the administrator') : tt('Проверка куратором', 'Curator review'),
      note: '', state: ['submitted', 'discussion', 'recommended'].includes(w.status) ? 'now' : 'done' },
    { title: w.status === 'published' ? tt('Опубликовано', 'Published') : w.status === 'needs_changes' ? tt('Возвращено на доработку', 'Returned for changes') : w.status === 'rejected' ? tt('Отклонено', 'Declined') : tt('Решение', 'Decision'),
      note: w.status === 'published' && w.card ? `${tt('Карта', 'Card')} ${w.card.code}` : '', href: w.status === 'published' && w.card ? u('/cards/' + w.card.code) : '',
      state: w.status === 'published' ? 'done' : ['needs_changes', 'rejected'].includes(w.status) ? 'bad' : 'todo' },
  ];
  ctx.back = { href: u('/artist'), label: tt('Кабинет автора', 'Author space') };
  ctx.main.innerHTML = `<div class="wrap page stack">
    <div class="row" style="gap:8px">${statusPill(WORK_STATUS, w.status)}${demoPill(w.isDemo)}${w.kind === 'replacement' ? `<span class="pill">${esc(tt('Новая версия карты', 'New version of card'))} ${esc(w.targetCard.code)}</span>` : ''}</div>
    <h1>${esc(tt('Работа', 'Work'))} №${w.id}</h1>
    <div class="cols-2">
      <div class="card-ui stack">${timeline(steps)}
        ${['needs_changes', 'rejected', 'review', 'appeal'].includes(w.status) && r ? `<div><b>${esc(tt('Причины решения', 'Reasons'))}</b>${reasonsHtml(r)}
          <p class="small" style="margin:6px 0 0"><a href="${u('/artist/guide/criteria')}">${esc(tt('Критерии отбора', 'Selection criteria'))}</a></p></div>` : ''}
        ${authorBlock(w)}
        ${['needs_changes', 'submitted'].includes(w.status) && w.artistId === session.user.id ? `<form class="form" id="vf"><b>${esc(w.status === 'needs_changes' ? tt('Отправить исправление в ту же заявку', 'Send a fix in the same submission') : tt('Заменить файл до решения', 'Replace the file before the decision'))}</b>
          <input type="file" name="image" accept="image/jpeg,image/png" required><label class="field">${esc(tt('Что исправлено', 'What was fixed'))}<input type="text" name="note" maxlength="300"></label>
          <button class="btn dark" type="submit">${esc(tt('Отправить новую версию', 'Send new version'))}</button></form>` : ''}
      </div>
      <div class="stack"><h3>${esc(tt('Версии', 'Versions'))}</h3><div class="compare">${w.versions.slice().reverse().map((v) => `<figure><img src="${esc(v.thumb)}" data-full="${esc(v.full)}" data-w="${v.width}" data-h="${v.height}" alt=""><figcaption>${esc(tt('Версия', 'Version'))} ${v.n}${v.note ? ' · ' + esc(v.note) : ''}</figcaption></figure>`).join('')}</div></div>
    </div>
    <div id="st-creation"></div>
    <h3>${esc(tt('История', 'History'))}</h3>
    <div class="list">${w.history.map((h) => historyRow(h)).join('')}</div>
  </div>`;
  // рассказ «От автора» (необязательно): до публикации карты — у работы, после — во вкладке «От автора» у карты
  if (w.artistId === session.user.id && !['rejected', 'withdrawn'].includes(w.status)) { const h = ctx.main.querySelector('#st-creation'); if (h) mountCreation(h, id); }
  ctx.main.querySelectorAll('.compare img').forEach((img) => img.addEventListener('click', () => openViewer({ cards: [{ code: '', thumb: img.src, full: img.dataset.full, width: +img.dataset.w, height: +img.dataset.h }], index: 0, mode: 'admin' })));
  wireAuthor(ctx, id);
  const vf = ctx.main.querySelector('#vf');
  if (vf) vf.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pr = await prepareImage(vf.image.files[0]); // пропорции не 7 : 12 — выбор фрагмента (07.12.2026)
    if (!pr || pr.error) { if (pr) actNote(pr.error); return; }
    const fd = new FormData(vf); fd.set('image', pr.file);
    try { await api(`/api/artist/works/${id}/versions`, { method: 'POST', form: fd }); actNote(tt('Новая версия отправлена', 'New version sent')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
  });
}

// Пересмотр и обращение к администратору — что видит автор (без голосов и внутренних обсуждений кураторов).
const OUTCOME = { accept: ['Работа принята — ждёт публикации администратором', 'Accepted — awaiting publication by the administrator'], return: ['Работа возвращена на доработку', 'Returned for changes'], reject: ['Отказ подтверждён', 'The decline was confirmed'] };
function textForm(id, title, hint, cta) {
  return `<form class="form card-ui flat stack au-form" id="${id}"><b>${esc(title)}</b>${hint ? `<p class="small muted" style="margin:0">${esc(hint)}</p>` : ''}
    <label class="field">${esc(tt('С чем вы не согласны', 'What you disagree with'))}<textarea name="text" rows="4" maxlength="3000" required></textarea></label>
    <label class="field small">${esc(tt('Материалы (изображения, по желанию)', 'Materials (images, optional)'))}<input type="file" name="files" accept="image/jpeg,image/png,image/webp" multiple></label>
    <p class="form-error" role="alert"></p><div><button class="btn yellow" type="submit">${esc(cta)}</button></div></form>`;
}
function authorBlock(w) {
  const a = w.author; if (!a || w.artistId !== session.user.id) return '';
  const rv = a.review; let h = '';
  if (rv && rv.status === 'open') h += `<div class="notice"><b>${esc(tt('На повторной проверке', 'Under re-review'))}</b><p class="small" style="margin:4px 0 0">${esc(tt('Решение пересматривают другие кураторы. Итог и его основания появятся здесь.', 'Other curators are reviewing the decision. The outcome and its grounds will appear here.'))}</p></div>`;
  if (rv && rv.status === 'done') {
    h += `<div class="card-ui flat stack"><b>${esc(tt('Итог пересмотра:', 'Re-review outcome:'))} ${esc(tt(...(OUTCOME[rv.outcome] || ['—', '—'])))}</b>
      ${rv.explanation ? `<p class="small" style="margin:0">${esc(rv.explanation)}</p>` : ''}</div>`;
    if (rv.appeal) h += `<div class="${rv.appeal.status === 'open' ? 'notice' : 'card-ui flat'}"><b>${esc(rv.appeal.status === 'open' ? tt('Обращение у администратора', 'Appeal with the administrator') : tt('Решение администратора:', 'Administrator’s decision:') + ' ' + tt(...(OUTCOME[rv.appeal.outcome] || ['—', '—'])))}</b>
      ${rv.appeal.status === 'open' ? `<p class="small" style="margin:4px 0 0">${esc(tt('Администратор видит всю историю работы и вынесет окончательное решение.', 'The administrator sees the full history and will make the final decision.'))}</p>` : rv.appeal.explanation ? `<p class="small" style="margin:4px 0 0">${esc(rv.appeal.explanation)}</p>` : ''}</div>`;
  }
  if (w.status === 'needs_changes') h += `<form class="form card-ui flat stack au-form" id="replyf"><b>${esc(tt('Ответить на возврат', 'Reply to the return'))}</b>
    <p class="small muted" style="margin:0">${esc(tt('Можно пояснить замысел и приложить исходники — кураторы увидят это вместе с новой версией.', 'You can explain the idea and attach source files — curators will see them with the new version.'))}</p>
    <label class="field">${esc(tt('Ваш ответ', 'Your reply'))}<textarea name="text" rows="3" maxlength="3000"></textarea></label>
    <label class="field small">${esc(tt('Исходники (изображения, по желанию)', 'Source files (images, optional)'))}<input type="file" name="files" accept="image/jpeg,image/png,image/webp" multiple></label>
    <p class="form-error" role="alert"></p><div><button class="btn light" type="submit">${esc(tt('Отправить ответ', 'Send reply'))}</button></div></form>`;
  if (a.canRequest) h += `<details class="au-more"><summary class="btn light">${esc(tt('Попросить пересмотреть решение', 'Ask to review the decision'))}</summary>
    ${textForm('reqf', tt('Попросить пересмотреть решение', 'Ask to review the decision'), tt('Работу посмотрят другие кураторы и проголосуют. Пересмотр одного решения — один раз.', 'Other curators will look at the work and vote. One review per decision.'), tt('Отправить на пересмотр', 'Send for review'))}</details>`;
  if (a.canAppeal) h += `<details class="au-more"><summary class="btn light">${esc(tt('Обратиться к администратору', 'Contact the administrator'))}</summary>
    ${textForm('apf', tt('Обратиться к администратору', 'Contact the administrator'), tt('Администратор увидит всю историю работы и вынесет окончательное решение.', 'The administrator will see the full history and make the final decision.'), tt('Отправить обращение', 'Send the appeal'))}</details>`;
  return h;
}
function wireAuthor(ctx, id) {
  const send = (sel, path, okText) => {
    const f = ctx.main.querySelector(sel); if (!f) return;
    let busy = false;
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); if (busy) return; busy = true; const btn = f.querySelector('button[type=submit]'); btn.disabled = true;
      const err = f.querySelector('.form-error'); err.textContent = '';
      try {
        const fileIds = await rui.uploadFiles(id, f.files.files);
        await api(path, { method: 'POST', body: { text: f.text.value, fileIds } });
        actNote(okText); ctx.rerender();
      } catch (x) { err.textContent = errorText(x); busy = false; btn.disabled = false; }
    });
  };
  send('#replyf', `/api/artist/works/${id}/reply`, tt('Ответ отправлен', 'Reply sent'));
  send('#reqf', `/api/artist/works/${id}/review-request`, tt('Запрос отправлен — работа на повторной проверке', 'Request sent — the work is under re-review'));
  send('#apf', `/api/artist/works/${id}/appeal`, tt('Обращение отправлено администратору', 'The appeal was sent to the administrator'));
}

export const ACTION_LABEL = {
  submitted: ['Отправлено', 'Submitted'], resubmitted: ['Отправлена новая версия', 'New version sent'], approve: ['Опубликовано', 'Published'], recommend: ['Рекомендовано к публикации', 'Recommended for publication'],
  return: ['Возвращено на доработку', 'Returned for changes'], reject: ['Отклонено', 'Declined'], assign: ['Передано куратору', 'Assigned to curator'],
  discuss: ['Вынесено на обсуждение', 'Moved to discussion'], vote: ['Голос куратора', 'Curator vote'],
  withdraw: ['Снята автором с рассмотрения', 'Withdrawn by the author'],
  reply: ['Ответ автора', 'Author’s reply'], review_request: ['Автор просит пересмотреть решение', 'The author asks to review the decision'],
  appeal: ['Обращение к администратору', 'Appeal to the administrator'],
};
export function historyRow(h) {
  const [ru, en] = ACTION_LABEL[h.action] || [h.action, h.action];
  const rt = h.replacementType === 'fix' ? tt(' · новая версия', ' · new version') : h.replacementType === 'new' ? tt(' · новая карта', ' · new card') : '';
  return `<div class="item" style="align-items:flex-start"><span class="body"><b>${esc(tt(ru, en))}${esc(rt)}</b>
    <span class="small">${esc(h.actor)} · ${esc(tt('версия', 'version'))} ${h.versionN} · ${esc(fmtDate(h.createdAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}${h.toUser ? ' → ' + esc(h.toUser) : ''}</span>
    ${rui.reasonsHtml(h.criteria)}${rui.detailsHtml(h.details)}
    ${h.comment ? `<span class="small">${esc(h.comment)}</span>` : ''}</span></div>`;
}

// ---------- вводная страница автора (22.11.2026): открыта всем, перед входом и подачей работы ----------
// Окончательный текст страницы автор проекта пришлёт отдельно. Пока — только то, что уже согласовано и есть в приложении:
// путь работы (условия → руководство → загрузка → решение кураторов и администратора). Место для текста — AUTHOR_INTRO.
// Материалы для страницы (нужны от владельца): вступление от автора проекта; кому подходит (кого ждём); требования к работе
// (формат, размер, права, собственная работа); как проходит отбор и сроки; что получает автор (подпись, статистика выборов);
// 2–4 примера опубликованных карт с согласия их авторов; контакт для вопросов.
const AUTHOR_INTRO = null; // { ru: ['абзац', …], en: [...] } — вставить, когда текст будет готов
export function about(ctx) {
  const intro = AUTHOR_INTRO ? (lang === 'en' ? AUTHOR_INTRO.en : AUTHOR_INTRO.ru).map((p) => `<p>${esc(p)}</p>`).join('') : '';
  // 12.12.2026 (третий пакет, п.1): тексты владельца дословно; порядок рассмотрения и права не меняются (публичный текст —
  // о решениях кураторов, внутренний шаг публикации администратором не описываем).
  ctx.main.innerHTML = `<div class="wrap page narrow stack ab-page">
    <div class="page-head"><p class="eyebrow">Dialogue Cards</p><h1>${esc(tt('Стать автором Карт Диалога', 'Become an author of Dialogue Cards'))}</h1></div>
    <p class="lead" style="margin:0">${esc(tt('Есть иллюстрация, с которой может начаться разговор? Покажите её кураторам.', 'Have an illustration that could start a conversation? Show it to the curators.'))}</p>
    ${intro}
    <h2>${esc(tt('Шаги', 'Steps'))}</h2>
    <ol class="steps">
      <li>${esc(tt('Ознакомьтесь с условиями использования работы и гайдом для автора.', 'Read the terms of use of the work and the guide for authors.'))}</li>
      <li>${esc(tt('Загрузите иллюстрацию (необходимо войти по email).', 'Upload your illustration (you need to sign in with email).'))}</li>
      <li>${esc(tt('После рассмотрения работы кураторы опубликуют её в онлайн-галерее, вернут на доработку или отклонят. В случае возврата или отказа вы увидите причину.', 'After reviewing the work, the curators will publish it in the online gallery, return it for revision or decline it. If it is returned or declined, you will see the reason.'))}</li>
      <li>${esc(tt('Статус каждой работы будет отображён в кабинете автора.', 'The status of each work will be shown in the author space.'))}</li>
    </ol>
    <div class="ab-acts"><a class="btn yellow ab-add" href="${u('/artist/submit')}">${ic.plus}<span>${esc(tt('Добавить работу', 'Add a work'))}</span></a>
      ${materialsRowHtml()}</div>
    <div class="ab-ws stack" style="gap:10px">
      <p style="margin:0">${esc(tt('Хотите узнать больше о метафорическом мышлении и создании карт на онлайн-занятиях? Оставьте заявку.', 'Want to learn more about metaphorical thinking and creating cards at online workshops? Leave a request.'))}</p>
      <div><a class="btn light" href="${u('/workshops')}">${esc(tt('Хочу на онлайн-занятие', 'I want to join an online workshop'))}</a></div>
    </div>
  </div>`;
}
