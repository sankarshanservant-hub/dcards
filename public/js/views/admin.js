// Администрирование: обзор состояний, роли, заявки фасилитаторов, встречи (снятие), карты и статистика,
// модерация обсуждений, критерии кураторов, журнал писем, демо-данные.
import { esc, tt, u, api, errorText, actNote, fmtDate, storage, ruPlural } from '../util.js';
import { openViewer } from '../viewer.js';
import { session, hasRole, needLogin, noRole, loading, failed, ROLE_LABEL, rolesText, demoPill, WORK_STATUS, statusPill, refreshSession, ic } from '../ui.js';
import { prepareImage, recrop } from '../cropper.js';
import { langName, whereText } from './meetings.js';
import * as rui from '../reasons-ui.js';
import { staffListHtml, bindQuotes } from './print-request.js';

// Разделы кабинета (28.11.2026, согласовано с владельцем; 13.12.2026 — «Обзор» стартовым, «Требует внимания» — его блок): Обзор
// (обзор и подробная статистика за период), Карты, Участники, Встречи, Общение, Настройки. На компьютере — меню слева, на телефоне —
// строка разделов и подразделов сверху.
const TABS = [['', 'Обзор', 'Overview'], ['stats', 'Статистика', 'Statistics'],
  ['works', 'Работы', 'Works'], ['reviews', 'Пересмотры', 'Re-reviews'], ['cards', 'Карты и статистика', 'Cards & statistics'], ['decks', 'Печатные колоды', 'Printed decks'], ['removals', 'Удаления карт', 'Card removals'], ['criteria', 'Причины решений', 'Decision reasons'], ['terms', 'Условия для авторов', 'Author terms'],
  ['users', 'Люди и роли', 'People & roles'], ['curators', 'Кураторы', 'Curators'], ['applications', 'Заявки на роли', 'Role applications'], ['workshops', 'Онлайн-занятия', 'Online workshops'],
  ['meetings', 'Встречи', 'Meetings'],
  ['messages', 'Сообщения', 'Messages'], ['comments', 'Обсуждения и модерация', 'Discussions & moderation'], ['feedback', 'Отзывы', 'Feedback'], ['announcements', 'Объявления', 'Announcements'],
  ['settings', 'Подключения и данные', 'Connections & data'], ['guide', 'Материалы', 'Materials'], ['letters', 'Письма', 'Letters']];
const GROUPS = [
  ['Обзор', 'Overview', ['', 'stats']], // 13.12.2026: стартовый, вход в кабинет — сюда
  ['Карты', 'Cards', ['works', 'reviews', 'cards', 'decks', 'removals', 'criteria', 'terms']],
  ['Участники', 'People', ['users', 'curators', 'applications', 'workshops']],
  ['Встречи', 'Meetings', ['meetings']],
  ['Общение', 'Communication', ['messages', 'comments', 'feedback', 'announcements']],
  ['Настройки', 'Settings', ['settings', 'guide', 'letters']],
];
// Счётчики «ждёт решения» у разделов (обновляются при каждом открытии раздела).
const BADGE = { '': (a) => (a.works + a.facApps + a.facManual + a.curApps + a.decks + a.messages + a.workshops + (a.reviews || 0)), works: (a) => a.works, reviews: (a) => a.reviews || 0, applications: (a) => a.facApps + a.facManual + a.curApps, decks: (a) => a.decks, messages: (a) => a.messages, workshops: (a) => a.workshops };
const groupOf = (k) => GROUPS.find((g) => g[2].includes(k)) || GROUPS[0];
const tabs = (cur) => {
  const g = groupOf(cur); const lbl = (k) => { const t = TABS.find((x) => x[0] === k); return tt(t[1], t[2]); };
  const href = (k) => u('/admin' + (k ? '/' + k : ''));
  return `<nav class="adm-side" aria-label="${esc(tt('Разделы администрирования', 'Administration sections'))}">
    <div class="adm-groups">${GROUPS.map(([ru, en, keys]) => `<a class="adm-gl ${g[2] === keys ? 'on' : ''}" ${g[2] === keys ? 'aria-current="true"' : ''} href="${href(keys[0])}">${esc(tt(ru, en))}<span class="adm-badge" data-badge-group="${keys.join(',')}" hidden></span></a>
      ${keys.length > 1 ? `<div class="adm-subs ${g[2] === keys ? 'open' : ''}">${keys.map((k) => `<a class="${cur === k ? 'on' : ''}" ${cur === k ? 'aria-current="page"' : ''} href="${href(k)}">${esc(lbl(k))}<span class="adm-badge" data-badge="${k}" hidden></span></a>`).join('')}</div>` : ''}`).join('')}</div></nav>`;
};
async function fillBadges(root) {
  let a; try { a = await api('/api/admin/attention'); } catch { return; }
  root.querySelectorAll('[data-badge]').forEach((b) => { const n = BADGE[b.dataset.badge] ? BADGE[b.dataset.badge](a) : 0; b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n); });
  root.querySelectorAll('[data-badge-group]').forEach((b) => { const keys = b.dataset.badgeGroup.split(','); const n = keys[0] === '' ? BADGE[''](a) : keys.reduce((s, k) => s + (BADGE[k] ? BADGE[k](a) : 0), 0); b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n); });
  return a;
}
const guard = (ctx) => {
  if (!session.user) { needLogin(ctx.main, tt('Раздел администратора.', 'Administrator section.')); return false; }
  if (!hasRole('admin') || !session.user.roles.includes('admin')) { noRole(ctx.main, ROLE_LABEL.admin()); return false; }
  return true;
};
let staffOpen = false; // «Ответственные» в «Печатных колодах» остаются раскрытыми после добавления и отзыва
const shell = (ctx, cur, title, inner) => {
  ctx.main.innerHTML = `<div class="wrap page adm-page"><p class="eyebrow">${esc(tt('Кабинет администратора', 'Admin space'))}</p>
    <div class="adm-layout">${tabs(cur)}<div class="adm-main"><h1>${esc(title)}</h1><div id="sec">${inner}</div></div></div></div>`;
  fillBadges(ctx.main);
  return ctx.main.querySelector('#sec');
};

// «Обзор» (13.12.2026) — стартовая страница кабинета. Каркас сразу, каждый блок грузится сам и при ошибке предлагает повторить
// только себя. Цифры — из тех же запросов, что и подробные разделы: /overview (итоги), /exchange-stats (обмены),
// /top-cards (та же выборка, что «Карты и статистика»), /attention (очереди).
const pctOf = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const blockErr = (box, e, retry) => {
  box.innerHTML = `<p class="form-error" role="alert" style="margin:0">${esc(tt('Не удалось загрузить.', 'Could not load.'))} ${esc(errorText(e))}</p>
    <button class="btn sm light" type="button" data-retry>${esc(tt('Повторить', 'Retry'))}</button>`;
  box.querySelector('[data-retry]').addEventListener('click', retry);
};
async function loadBlock(ctx, box, url, draw) {
  box.innerHTML = `<p class="small muted" style="margin:0">${esc(tt('Загружаем…', 'Loading…'))}</p>`;
  let d; try { d = await api(url); } catch (e) { if (ctx.alive()) blockErr(box, e, () => loadBlock(ctx, box, url, draw)); return; }
  if (ctx.alive()) draw(box, d);
}
function drawTotals(box, o) {
  box.innerHTML = `<a class="ov-total" href="${u('/admin/users')}"><b>${o.users ?? 0}</b><span>${esc(tt('Зарегистрировано участников', 'Registered members'))}</span></a>
    <a class="ov-total" href="${u('/library')}"><b>${(o.cards && o.cards.published) || 0}</b><span>${esc(tt('Карт в галерее', 'Cards in the gallery'))}</span></a>`;
}
function drawExchanges(box, x) {
  const p = x.personal.all;
  // все ступени — приглашения, созданные за 30 дней; доля — рядом со своим основанием
  const step = (n, ru, en, note) => `<li class="ov-step"><b>${n}</b><span>${esc(tt(ru, en))}</span>${note ? `<span class="small muted">${esc(note)}</span>` : ''}</li>`;
  const share = (a, b, ru, en) => (b ? tt(`${a} из ${b} ${ru} · ${pctOf(a, b)}`, `${a} of ${b} ${en} · ${pctOf(a, b)}`) : tt(`из 0 ${ru} · —`, `of 0 ${en} · —`));
  const row = (t0, v) => `<tr><td>${esc(t0)}</td><td><b>${esc(String(v))}</b></td></tr>`;
  const of = (v, d, ru, en) => (d ? tt(`${v} из ${d} ${ru}`, `${v} of ${d} ${en}`) + ` (${pctOf(v, d)})` : tt(`${v} из 0 ${ru} — —`, `${v} of 0 ${en} — —`));
  box.innerHTML = `<ol class="ov-steps">
      ${step(p.created, 'Создано приглашений', 'Invitations created')}
      ${step(p.sent, 'Поделились или скопировали ссылку', 'Shared or copied the link', share(p.sent, p.created, 'созданных', 'created'))}
      ${step(p.opened, 'Открыли получатели', 'Opened by recipients', share(p.opened, p.sent, 'отправленных', 'sent'))}
      ${step(p.answered, 'Получили ответ', 'Got an answer', p.opened ? tt(`ответили на ${p.answered} из ${p.opened} открытых · ${pctOf(p.answered, p.opened)}`, `answered ${p.answered} of ${p.opened} opened · ${pctOf(p.answered, p.opened)}`) : tt('из 0 открытых · —', 'of 0 opened · —'))}
    </ol>
    <p class="small" style="margin:0">${esc(tt(`Ответивших (уникальных): ${x.responders}; из них отправили свою карту: ${x.onwardAny}`, `Unique responders: ${x.responders}; of them sent their own card: ${x.onwardAny}`))}${x.responders ? ` (${pctOf(x.onwardAny, x.responders)})` : ''}</p>
    <details class="ov-more"><summary>${esc(tt('Подробнее', 'More'))}</summary>
      <table class="small"><tbody>${row(tt('Создано приглашений', 'Invitations created'), p.created)}
      ${row(tt('Поделились или скопировали ссылку', 'Shared or copied the link'), of(p.sent, p.created, 'созданных', 'created'))}
      ${row(tt('Открыли', 'Opened'), of(p.opened, p.sent, 'отправленных приглашений', 'sent invitations'))}
      ${row(tt('Ответили', 'Answered'), of(p.answered, p.opened, 'открытых', 'opened'))}
      ${row(tt('Ответивших (уникальных людей)', 'Responders (unique people)'), x.responders)}
      ${row(tt('…из них отправили свою карту', '…of them sent their own card'), of(x.onwardAny, x.responders, 'ответивших', 'responders'))}
      ${row(tt('— ответной картой в той же переписке', '— a reply card in the same conversation'), of(x.onwardReply, x.responders, 'ответивших', 'responders'))}
      ${row(tt('— в отдельном обмене', '— in a separate exchange'), of(x.onwardNew, x.responders, 'ответивших', 'responders'))}</tbody></table>
      <p class="small muted" style="margin:0">${esc(tt('Две последние строки могут пересекаться: один человек мог ответить картой и в той же переписке, и в отдельном обмене.', 'The last two rows can overlap: one person may have replied with a card both in the same conversation and in a separate exchange.'))}</p>
      <p class="small muted" style="margin:0">${esc(tt('Считаются приглашения, созданные за 30 дней. «Поделились или скопировали» — ссылку отправили или скопировали; доставку это не подтверждает. «Открыли» — открыл человек по ссылке, не автор приглашения.', 'Counts invitations created in the last 30 days. “Shared or copied” means the link was sent or copied; it does not confirm delivery. “Opened” means a person other than the sender opened the link.'))}</p>
      <p class="small muted" style="margin:0">${esc(tt('Ориентиры «ответили больше половины», «каждый третий отправил свою» — гипотезы. Гость на разных устройствах считается разными людьми; отдельный обмен не доказывает нового человека. Групповые ссылки считаются отдельно.', 'Targets “over half answered”, “one in three sent their own” are hypotheses. A guest on different devices counts as different people; a separate exchange does not prove a new person. Group links are counted separately.'))}</p>
    </details>`;
}
function drawTop(box, d) {
  const all = `<a href="${u('/admin/cards?sort=popular')}">${esc(tt('Статистика всех карт', 'Statistics for all cards'))}</a>`;
  if (!d.top.length) { box.innerHTML = `<p style="margin:0">${esc(tt('Пока ни одну карту не выбрали.', 'No card has been chosen yet.'))}</p><p class="small" style="margin:0">${all}</p>`; return; }
  box.innerHTML = `<ol class="ov-top">${d.top.map((c) => `<li><img src="${esc(c.thumb)}" alt="" width="42" height="72" loading="lazy">
      <span class="body"><b>${esc(c.code)}</b>${c.author ? `<span class="small muted">${esc(c.author)}</span>` : ''}${c.status === 'removed' ? `<span class="small muted">${esc(tt('снята с публикации', 'taken down'))}</span>` : ''}</span>
      <span class="ov-num"><b>${c.selections}</b><span class="small muted">${esc(tt(ruPlural(c.selections, 'выбор', 'выбора', 'выборов'), c.selections === 1 ? 'choice' : 'choices'))}</span></span></li>`).join('')}</ol>
    <p class="small" style="margin:0">${all}</p>`;
}
function drawAttention(box, a) {
  const items = [
    [a.reviews, '/admin/reviews', 'Пересмотры и обращения авторов', 'Re-reviews and author appeals'],
    [a.works, '/admin/works', 'Работы к публикации', 'Works to publish'],
    [a.messages, '/admin/messages', 'Новые сообщения', 'New messages'],
    [a.facApps, '/admin/applications?type=fac', 'Заявки фасилитаторов', 'Facilitator applications'],
    [a.facManual, '/admin/applications?type=fac-manual', 'Заявки на ручной проверке ответов', 'Applications for manual review'],
    [a.curApps, '/admin/applications?type=cur', 'Заявки кураторов', 'Curator applications'],
    [a.workshops, '/admin/workshops', 'Заявки на онлайн-занятия', 'Online workshop requests'],
    [a.decks, '/admin/decks', 'Необработанные заявки на печатные колоды', 'Unprocessed printed deck requests'],
  ].filter((x) => x[0] > 0);
  box.innerHTML = items.length
    ? `<div class="list adm-rows">${items.map(([n, href, ru, en]) => `<a class="item" href="${u(href)}"><span class="adm-count">${n}</span><span class="body"><b>${esc(tt(ru, en))}</b></span></a>`).join('')}</div>`
    : `<p style="margin:0">${esc(tt('Сейчас всё разобрано.', 'Everything is handled right now.'))}</p>`;
}
export async function overview(ctx) {
  if (!guard(ctx)) return;
  const h = (id, ru, en, extra = '') => `<section class="card-ui flat stack ov-block" id="ov-${id}" aria-labelledby="ov-${id}-h"><h2 class="h3" id="ov-${id}-h" style="margin:0">${esc(tt(ru, en))}</h2>${extra}<div data-box></div></section>`;
  const sec = shell(ctx, '', tt('Обзор', 'Overview'), `<div class="ov-totals" id="ov-totals" aria-label="${esc(tt('Итоги на сегодня', 'Totals today'))}"></div>
    <div class="ov-grid">
      ${h('x', 'Обмены за 30 дней', 'Exchanges, last 30 days')}
      ${h('top', 'Выбор карт', 'Card choices', `<p class="small muted" style="margin:0">${esc(tt('За всё время, без тестовых выборов', 'All time, test choices excluded'))}</p>`)}
      ${h('att', 'Требуют внимания', 'Need attention')}
    </div>`);
  const box = (id) => sec.querySelector(`#ov-${id} [data-box]`);
  loadBlock(ctx, sec.querySelector('#ov-totals'), '/api/admin/overview', drawTotals);
  loadBlock(ctx, box('x'), '/api/admin/exchange-stats?days=30', drawExchanges);
  loadBlock(ctx, box('top'), '/api/admin/top-cards', drawTop);
  loadBlock(ctx, box('att'), '/api/admin/attention', drawAttention);
  if (location.hash === '#ov-x') { const t = sec.querySelector('#ov-x'); if (t) t.scrollIntoView(); }
}

// «Добавить иллюстрацию» (13.12.2026): прямая публикация администратором. Загрузка и кадр 7 : 12 — те же, что у авторской
// подачи (cropper.js), публикация — server/direct-publish.js. Повтор отправки — с тем же ключом операции: одна карта.
const DP_PRINT = () => ({ not_set: tt('Нет разрешения (как у новых карт)', 'No permission (as for new cards)'), allowed: tt('Разрешена', 'Allowed'), denied: tt('Запрещена', 'Denied') });
const openUsers = new Set(); // «Участники»: какие карточки раскрыты (на время открытой вкладки)
const opKey = () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));
export async function cardNew(ctx) {
  if (!guard(ctx)) return;
  loading(ctx.main);
  let artists;
  try { artists = (await api('/api/admin/cards/artists')).artists; } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  ctx.back = { href: u('/admin/cards'), label: tt('Карты и статистика', 'Cards & statistics') };
  const sec = shell(ctx, 'cards', tt('Добавить иллюстрацию', 'Add an illustration'), '');
  const st = { file: null, original: null, rect: null, url: '', key: opKey(), artistId: '', author: '', print: 'not_set', busy: false, err: '', done: null };
  const setFile = (r) => {
    if (st.url) URL.revokeObjectURL(st.url);
    st.file = r.file; st.original = r.original || null; st.rect = r.rect || null; st.url = URL.createObjectURL(r.file); st.key = opKey(); st.err = '';
  };
  const artistName = (id) => { const a = artists.find((x) => String(x.id) === String(id)); return a ? a.name : ''; };
  const draw = (focusSel) => {
    if (st.done) {
      sec.innerHTML = `<div class="card-ui flat stack dp-done" role="status">
        <h2 style="margin:0">${esc(tt(`Карта ${st.done} опубликована в галерее`, `Card ${st.done} is published in the gallery`))}</h2>
        <p class="small muted" style="margin:0">${esc(tt('Её уже видят все — в галерее, подборках и играх. Фасилитаторы увидят её в «Изменениях в коллекции».', 'Everyone can see it now — in the gallery, selections and games. Facilitators will see it in “Collection changes”.'))}</p>
        <div class="row"><a class="btn yellow" id="dp-open" href="${u('/cards/' + encodeURIComponent(st.done))}">${esc(tt(`Открыть карту ${st.done}`, `Open card ${st.done}`))}</a>
          <button class="btn light" type="button" id="dp-more">${ic.plus}<span>${esc(tt('Добавить ещё иллюстрацию', 'Add another illustration'))}</span></button></div>
        <a href="${u('/admin/cards')}">${esc(tt('Карты и статистика', 'Cards & statistics'))}</a></div>`;
      sec.querySelector('#dp-more').onclick = () => { if (st.url) URL.revokeObjectURL(st.url); Object.assign(st, { file: null, original: null, rect: null, url: '', key: opKey(), artistId: '', author: '', print: 'not_set', err: '', done: null }); draw('#dp-pick'); };
      sec.querySelector('#dp-open').focus({ preventScroll: true });
      return;
    }
    const byAccount = !!st.artistId;
    sec.innerHTML = `<form class="card-ui flat form dp-form" id="dp" novalidate>
      <p class="small muted" style="margin:0">${esc(tt('Карта публикуется сразу, без заявки и рассмотрения кураторами. Авторская подача по-прежнему проходит рассмотрение.', 'The card is published immediately, without a submission or curator review. Author submissions still go through review.'))}</p>
      <div class="stack" style="gap:8px"><b id="dp-file-l">${esc(tt('Иллюстрация', 'Illustration'))}</b>
        <span class="small muted">${esc(tt('JPEG или PNG до 10 МБ. Если пропорции не 7 : 12 — выберите фрагмент.', 'JPEG or PNG up to 10 MB. If the proportions are not 7 : 12, choose the part.'))}</span>
        <input type="file" id="dp-file" class="sr-only" accept="image/jpeg,image/png" tabindex="-1" aria-hidden="true">
        ${st.file ? `<div class="dp-prev"><img src="${esc(st.url)}" alt="${esc(tt('Предпросмотр карты', 'Card preview'))}"></div>
          <div class="row">${st.original ? `<button class="btn light sm" type="button" id="dp-recrop" ${st.busy ? 'disabled' : ''}>${esc(tt('Изменить кадр', 'Change the frame'))}</button>` : ''}
            <button class="btn light sm" type="button" id="dp-pick" ${st.busy ? 'disabled' : ''}>${esc(tt('Выбрать другой файл', 'Choose another file'))}</button></div>`
        : `<div class="row"><button class="btn light" type="button" id="dp-pick" aria-describedby="dp-file-l">${ic.plus}<span>${esc(tt('Выбрать файл', 'Choose a file'))}</span></button></div>`}</div>
      <label class="field" for="dp-artist">${esc(tt('Аккаунт автора', 'Author account'))}
        <select id="dp-artist" ${st.busy ? 'disabled' : ''}><option value="">${esc(tt('— без аккаунта: имя ниже —', '— no account: name below —'))}</option>${artists.map((a) => `<option value="${a.id}" ${String(st.artistId) === String(a.id) ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="field" for="dp-author">${esc(tt('Имя автора для подписи', 'Author name for the caption'))}
        <input type="text" id="dp-author" maxlength="200" autocomplete="off" value="${esc(byAccount ? artistName(st.artistId) : st.author)}" ${byAccount || st.busy ? 'disabled' : ''}>
        <span class="small muted">${esc(byAccount ? tt('Подпись — имя из аккаунта автора; карта появится в его кабинете.', 'The caption is the name from the author’s account; the card will appear in their space.') : tt('Так подпись увидят под картой.', 'This is the caption shown under the card.'))}</span></label>
      <label class="field" for="dp-print">${esc(tt('Разрешение на печать', 'Print permission'))}
        <select id="dp-print" ${st.busy ? 'disabled' : ''}>${Object.entries(DP_PRINT()).map(([v, l]) => `<option value="${v}" ${st.print === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
      <p class="form-error" id="dp-err" role="alert">${esc(st.err)}</p>
      <div class="row"><button class="btn yellow" type="submit" id="dp-go" ${st.busy ? 'disabled aria-busy="true"' : ''}>${esc(st.busy ? tt('Публикуем…', 'Publishing…') : st.err ? tt('Повторить публикацию', 'Try publishing again') : tt('Опубликовать в галерее', 'Publish in the gallery'))}</button></div>
    </form>`;
    const fi = sec.querySelector('#dp-file');
    const pick = sec.querySelector('#dp-pick');
    pick.onclick = () => fi.click();
    fi.onchange = async () => {
      const f = fi.files && fi.files[0]; fi.value = ''; if (!f) return;
      const r = await prepareImage(f);
      if (!ctx.alive()) return;
      if (!r) { draw('#dp-pick'); return; }
      if (r.error) { st.err = r.error; draw('#dp-pick'); return; }
      setFile(r); draw('#dp-go');
    };
    const rc = sec.querySelector('#dp-recrop');
    if (rc) rc.onclick = async () => {
      const r = await recrop(st.original, st.rect);
      if (!ctx.alive()) return;
      if (r && r.error) { st.err = r.error; } else if (r) setFile(r);
      draw('#dp-recrop');
    };
    sec.querySelector('#dp-artist').onchange = (e) => { st.artistId = e.target.value; st.key = opKey(); draw('#dp-artist'); };
    sec.querySelector('#dp-author').oninput = (e) => { st.author = e.target.value; st.key = opKey(); };
    sec.querySelector('#dp-print').onchange = (e) => { st.print = e.target.value; st.key = opKey(); };
    sec.querySelector('#dp').onsubmit = async (e) => {
      e.preventDefault();
      if (st.busy) return;
      if (!st.file) { st.err = tt('Выберите файл иллюстрации.', 'Choose an illustration file.'); draw('#dp-pick'); return; }
      if (!st.artistId && !st.author.trim()) { st.err = errorText({ code: 'author_required' }); draw('#dp-author'); return; }
      st.busy = true; st.err = ''; draw();
      const form = new FormData();
      form.append('image', st.file, st.file.name || 'card.jpg');
      form.append('clientKey', st.key); form.append('artistId', st.artistId); form.append('author', st.author.trim()); form.append('printPermission', st.print);
      try {
        const r = await api('/api/admin/cards/direct', { method: 'POST', form });
        if (!ctx.alive()) return;
        st.busy = false; st.done = r.cardCode; draw();
      } catch (x) {
        if (!ctx.alive()) return;
        // файл, кадр, автор и ключ операции остаются: «Повторить» не создаст вторую карту, если первая всё же записалась
        st.busy = false; st.err = errorText(x); draw('#dp-go');
      }
    };
    if (focusSel) { const el = sec.querySelector(focusSel); if (el) el.focus({ preventScroll: false }); }
  };
  draw();
}

async function settingsSection(ctx) {
  let o;
  try { o = await api('/api/admin/overview'); } catch (e) { throw e; }
  if (!ctx.alive()) return;
  const k = (n, ru, en, href) => (href ? `<a class="kpi" href="${u(href)}"><b>${n ?? 0}</b><span>${esc(tt(ru, en))}</span></a>` : `<div class="kpi"><b>${n ?? 0}</b><span>${esc(tt(ru, en))}</span></div>`);
  const sec = shell(ctx, 'settings', tt('Подключения и данные', 'Connections & data'), `
    <p class="small muted" style="margin:0 0 8px">${esc(o.demoScope === false ? tt('Без демо-данных — так же, как в списках разделов.', 'Without demo data — the same as the section lists.') : o.demoScope === 'only' ? tt('Только демо-данные (демо-роль).', 'Demo data only (demo role).') : tt('Включая демо-данные — так же, как в списках разделов.', 'Including demo data — the same as the section lists.'))}</p>
    <div class="kpis">${k(o.cards.published, 'карт в галерее', 'cards in the gallery', '/library')}${k(o.cards.removed, 'карт снято с публикации', 'cards taken down', '/admin/cards')}
      ${k(o.worksCurators, 'работ у кураторов', 'works with curators', '/curator')}${k(o.worksToPublish, 'работ ждут публикации', 'works awaiting publication', '/admin/works')}${k(o.works.needs_changes, 'возвращено на доработку', 'returned for changes')}
      ${k(o.meetings.published, 'встреч опубликовано', 'meetings published', '/admin/meetings')}${k(o.meetings.removed, 'встреч снято администратором', 'meetings taken down by an admin', '/admin/meetings')}
      ${k(o.registrations, 'активных записей на встречи', 'active meeting sign-ups')}${k(o.pendingApplications, 'заявок на роли ждут решения', 'role applications awaiting a decision', '/admin/applications')}
      ${k(o.users, 'пользователей', 'users', '/admin/users')}${k(o.comments, 'сообщений в обсуждениях карт', 'card discussion messages', '/admin/comments')}</div>
    <div class="cols-2" style="margin-top:16px">
      <div class="card-ui flat stack"><h3>${esc(tt('Подключения', 'Connections'))}</h3>
        <p style="margin:0">${esc(tt('Почта:', 'Email:'))} <b class="${o.mailConnected ? 'ok' : 'warn'}">${esc(o.mailConnected ? tt('подключена (SMTP)', 'connected (SMTP)') : tt('не подключена — письма показываются на экране (демо)', 'not connected — letters are shown on screen (demo)'))}</b></p>
        <p style="margin:0">${esc(tt('Перевод сообщений:', 'Message translation:'))} <b class="warn">${esc(tt('не подключён — ссылка на внешний переводчик', 'not connected — link to an external translator'))}</b></p>
        <p style="margin:0">${esc(tt('Оплата:', 'Payments:'))} <b>${esc(tt('не принимается на сайте', 'not taken on the site'))}</b></p></div>
      ${o.demoMode ? `<div class="card-ui flat stack"><h3>${esc(tt('Демо-данные', 'Demo data'))}</h3>
        <p class="small muted" style="margin:0">${esc(tt('Демо-работы, встречи, подборка, сообщения и заявка. Помечены «демо», видны только в демо-режиме и не смешиваются с реальной статистикой.', 'Demo works, meetings, a selection, messages and an application. Labelled “demo”, visible only in demo mode and kept apart from real statistics.'))}</p>
        <div class="row"><button class="btn dark sm" type="button" id="seed">${esc(tt('Заполнить демо-данными', 'Fill with demo data'))}</button><button class="btn sm danger" type="button" id="clear">${esc(tt('Удалить демо-данные', 'Delete demo data'))}</button></div></div>` : ''}
    </div>`);
  // обмены за 30 дней с разбивкой и пояснениями — в «Обзоре» (13.12.2026), здесь — ссылка
  sec.insertAdjacentHTML('beforeend', `<p class="small" style="margin-top:16px"><a href="${u('/admin#ov-x')}">${esc(tt('Обмены за 30 дней — в обзоре', 'Exchanges for the last 30 days — in the overview'))}</a></p>`);
  const sd = sec.querySelector('#seed');
  if (sd) {
    sd.addEventListener('click', async () => { sd.disabled = true; try { const r = await api('/api/admin/demo/seed', { method: 'POST' }); actNote(r.already ? tt('Демо-данные уже есть', 'Demo data already exists') : tt('Демо-данные добавлены', 'Demo data added')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); sd.disabled = false; } });
    sec.querySelector('#clear').addEventListener('click', async () => { try { await api('/api/admin/demo/clear', { method: 'POST' }); actNote(tt('Демо-данные удалены', 'Demo data deleted')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); } });
  }
}


export async function section(ctx, name, arg) {
  if (!guard(ctx)) return;
  loading(ctx.main);
  try { await SECTIONS[name](ctx, arg); } catch (e) { if (ctx.alive()) failed(ctx.main, e, ctx.rerender); }
}

const ACTION_LABEL = { withdraw: () => tt('Снята автором с рассмотрения', 'Withdrawn by the author'), recommend: () => tt('Рекомендована кураторами', 'Recommended by curators'), approve: () => tt('Опубликована', 'Published'), return: () => tt('Возвращена на доработку', 'Returned for changes'), reject: () => tt('Отклонена', 'Declined') };
// Кураторы (11.12.2026): приглашение по email, состояние приглашений, действующие кураторы и снятие роли.
const INVITE_ST = { pending: ['Ожидает', 'Pending', 'yellow'], accepted: ['Принято', 'Accepted', 'mint'], cancelled: ['Отменено', 'Cancelled', ''], expired: ['Срок истёк', 'Expired', ''] };
async function curatorsSection(ctx) {
  const d = await api('/api/admin/curator-invites');
  if (!ctx.alive()) return;
  const day = (iso) => (iso ? fmtDate(iso, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
  const inv = (x) => {
    const st = INVITE_ST[x.status] || INVITE_ST.pending;
    const when = x.status === 'accepted' ? tt(`принято ${day(x.acceptedAt)}`, `accepted ${day(x.acceptedAt)}`)
      : x.status === 'cancelled' ? tt(`отменено ${day(x.cancelledAt)}`, `cancelled ${day(x.cancelledAt)}`)
        : tt(`отправлено ${day(x.sentAt)}${x.sendCount > 1 ? ` (раз: ${x.sendCount})` : ''}`, `sent ${day(x.sentAt)}${x.sendCount > 1 ? ` (times: ${x.sendCount})` : ''}`);
    const open = x.status === 'pending' || x.status === 'expired';
    return `<div class="item" style="align-items:flex-start"><span class="body"><b>${esc(x.email)}</b>
      <span class="small"><span class="pill ${st[2]}">${esc(tt(st[0], st[1]))}</span> ${esc(when)}</span>
      ${open ? `<div class="row" style="margin-top:6px"><button class="btn sm" type="button" data-resend="${x.id}">${esc(tt('Выслать заново', 'Send again'))}</button><button class="btn sm light" type="button" data-cancel="${x.id}">${esc(tt('Отменить', 'Cancel'))}</button></div>` : ''}</span></div>`;
  };
  const sec = shell(ctx, 'curators', tt('Кураторы', 'Curators'), `<section class="stack" aria-labelledby="ci-h">
      <h3 id="ci-h" style="margin:0">${esc(tt('Пригласить куратора', 'Invite a curator'))}</h3>
      <p class="small muted" style="margin:0">${esc(tt('На адрес придёт письмо с кнопкой «Принять приглашение». Принять его можно, войдя с этим адресом; роль куратора добавится к остальным ролям человека.', 'The address gets an email with an “Accept the invitation” button. It can be accepted by signing in with this address; the curator role is added to the person’s other roles.'))}</p>
      <form class="row" id="ci-form"><input type="email" name="email" required maxlength="254" placeholder="email" aria-label="email" style="max-width:300px"><button class="btn yellow sm" type="submit">${esc(tt('Пригласить', 'Invite'))}</button></form>
      <div id="ci-demo"></div></section>
    <section class="stack" aria-labelledby="ci-l" style="margin-top:18px"><h3 id="ci-l" style="margin:0">${esc(tt('Приглашения', 'Invitations'))}</h3>
      ${d.invites.length ? `<div class="list">${d.invites.map(inv).join('')}</div>` : `<p class="empty">${esc(tt('Приглашений пока нет.', 'No invitations yet.'))}</p>`}</section>
    <section class="stack" aria-labelledby="ci-c" style="margin-top:18px"><h3 id="ci-c" style="margin:0">${esc(tt('Кураторы', 'Curators'))} · ${d.curators.length}</h3>
      ${d.curators.length ? `<div class="list">${d.curators.map((c) => `<div class="item"><span class="body"><b>${esc(c.name)}</b><span class="small">${esc(c.email || tt('без email', 'no email'))}</span></span><button class="btn sm light" type="button" data-unrole="${c.id}" data-name="${esc(c.name)}">${esc(tt('Снять роль', 'Remove role'))}</button></div>`).join('')}</div>` : `<p class="empty">${esc(tt('Кураторов пока нет.', 'No curators yet.'))}</p>`}</section>`);
  // почта не подключена (демо): письмо не уходит — показываем ссылку из письма, чтобы пройти путь приглашения
  const showDemoAfter = (r) => {
    const box = r && r.demoLink && ctx.main.querySelector('#ci-demo');
    if (box) box.innerHTML = `<p class="notice small" style="margin:0">${esc(tt('Почта не подключена — письмо не отправлено. Ссылка из письма:', 'Email is not connected — nothing was sent. The link from the email:'))} <a href="${esc(r.demoLink)}">${esc(r.demoLink)}</a></p>`;
  };
  sec.querySelector('#ci-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.currentTarget; const b = f.querySelector('button'); b.disabled = true;
    try {
      const r = await api('/api/admin/curator-invites', { method: 'POST', body: { email: f.email.value } });
      actNote(r.failed ? tt('Письмо не отправилось — попробуйте «Выслать заново»', 'The email failed — try “Send again”') : tt('Приглашение отправлено', 'Invitation sent'));
      await ctx.rerender(); showDemoAfter(r);
    } catch (x) { actNote(errorText(x), { error: true }); b.disabled = false; }
  });
    sec.addEventListener('click', async (e) => {
    const rs = e.target.closest('[data-resend]'); const cn = e.target.closest('[data-cancel]'); const ur = e.target.closest('[data-unrole]');
    try {
      if (rs) { const r = await api(`/api/admin/curator-invites/${rs.dataset.resend}/resend`, { method: 'POST' }); actNote(tt('Приглашение отправлено заново', 'Invitation sent again')); await ctx.rerender(); showDemoAfter(r); }
      else if (cn) { if (!confirm(tt('Отменить приглашение? Ссылка из письма перестанет действовать.', 'Cancel the invitation? The link in the email will stop working.'))) return; await api(`/api/admin/curator-invites/${cn.dataset.cancel}/cancel`, { method: 'POST' }); actNote(tt('Приглашение отменено', 'Invitation cancelled')); ctx.rerender(); }
      else if (ur) { if (!confirm(tt(`Снять роль куратора — ${ur.dataset.name}? Доступ к кабинету куратора пропадёт сразу, остальные роли останутся.`, `Remove the curator role from ${ur.dataset.name}? Access to the curator space ends immediately; other roles stay.`))) return; await api(`/api/admin/users/${ur.dataset.unrole}/roles`, { method: 'POST', body: { role: 'curator', grant: false } }); actNote(tt('Роль снята', 'Role removed')); ctx.rerender(); }
    } catch (x) { actNote(errorText(x), { error: true }); }
  });
}

const SECTIONS = {
  stats: statsSection,
  curators: curatorsSection,
  settings: settingsSection,
  reviews: reviewsSection,
  // Личные переписки участников с администрацией: список и переписка с одним человеком (/admin/messages/<id>)
  async messages(ctx, uid) {
    const msgs = await import('./messages.js');
    const sec = shell(ctx, 'messages', tt('Сообщения', 'Messages'), `<p class="muted">${esc(tt('Загрузка…', 'Loading…'))}</p>`);
    if (uid) await msgs.adminThread(ctx, sec, uid); else await msgs.adminList(ctx, sec);
    fillBadges(ctx.main);
  },
  // Объявления проекта (13.12.2026): заголовок обязателен, текст — по желанию. Одна публикация — одна запись в «Объявлениях»
  // общего чата и одно уведомление в колокольчике каждого участника. Ключ операции живёт до успеха: повтор после сбоя или
  // двойное нажатие не создают вторую запись (сервер отвечает той же).
  async announcements(ctx) {
    const sec = shell(ctx, 'announcements', tt('Объявления', 'Announcements'), `<p class="muted">${esc(tt('Загрузка…', 'Loading…'))}</p>`);
    const draft = { title: '', body: '', key: '' };
    const newKey = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));
    let done = null;
    const draw = (items) => {
      sec.innerHTML = `<form class="card-ui flat stack ann-form" id="annf" novalidate>
          <p class="small muted" style="margin:0">${esc(tt('Объявление появится в разделе «Объявления» общего чата и в колокольчике у каждого участника.', 'The announcement appears in “Announcements” in the general chat and in every participant’s bell.'))}</p>
          <label class="field"><span>${esc(tt('Заголовок', 'Title'))}</span><input name="title" maxlength="200" required aria-describedby="ann-err" value="${esc(draft.title)}"></label>
          <label class="field"><span>${esc(tt('Текст объявления', 'Announcement text'))} <span class="hint">${esc(tt('необязательно', 'optional'))}</span></span><textarea name="body" rows="5" maxlength="10000">${esc(draft.body)}</textarea></label>
          <p class="form-error" id="ann-err" role="alert"></p>
          <div class="row"><button class="btn yellow" type="submit" id="ann-go">${esc(tt('Опубликовать', 'Publish'))}</button></div>
          ${done ? `<p class="ann-done" role="status"><b>${esc(tt('Опубликовано', 'Published'))}:</b> ${esc(done.title)} · ${esc(tt(`получателей: ${done.recipients}`, `recipients: ${done.recipients}`))} · <a href="${u(done.url)}">${esc(tt('Открыть запись', 'Open the post'))}</a></p>` : ''}
        </form>
        <h2 class="h3">${esc(tt('Опубликованные', 'Published'))}</h2>
        ${items.length ? `<div class="list adm-rows ann-adm">${items.map((a) => `<a class="item" href="${u(a.url)}"><span class="body"><b>${esc(a.title)}</b><span class="small muted">${esc(fmtDate(a.createdAt, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))} · ${esc(tt(`получателей: ${a.recipients}`, `recipients: ${a.recipients}`))}</span></span></a>`).join('')}</div>`
          : `<p class="empty">${esc(tt('Объявлений пока нет.', 'No announcements yet.'))}</p>`}`;
      const f = sec.querySelector('#annf'); const fe = f.elements; const err = sec.querySelector('#ann-err'); const go = sec.querySelector('#ann-go');
      fe.title.addEventListener('input', () => { draft.title = fe.title.value; });
      fe.body.addEventListener('input', () => { draft.body = fe.body.value; });
      f.addEventListener('submit', async (e) => {
        e.preventDefault(); if (go.disabled) return;
        err.textContent = ''; done = null; const dn = sec.querySelector('.ann-done'); if (dn) dn.remove(); // прежний итог — не путать с новой публикацией
        draft.title = fe.title.value; draft.body = fe.body.value;
        if (!draft.title.trim()) { err.textContent = tt('Укажите заголовок.', 'Enter a title.'); fe.title.focus(); return; }
        if (!draft.key) draft.key = newKey();
        go.disabled = true; go.textContent = tt('Публикуем…', 'Publishing…');
        let r;
        try { r = await api('/api/admin/announcements', { method: 'POST', body: { title: draft.title, body: draft.body, key: draft.key } }); }
        catch (x) { go.disabled = false; go.textContent = tt('Опубликовать', 'Publish'); err.textContent = `${errorText(x)} ${tt('Текст сохранён — нажмите «Опубликовать» ещё раз.', 'Your text is kept — press “Publish” again.')}`; return; }
        if (!ctx.alive()) return;
        done = r.announcement; draft.title = ''; draft.body = ''; draft.key = '';
        await load();
      });
    };
    const load = async () => { const d = await api('/api/admin/announcements'); if (ctx.alive()) draw(d.items); };
    await load();
  },
  // Отзывы о проекте и о прошедших встречах (12.12.2026). Отзыв о проекте с разрешением участника можно опубликовать в «Отзывы» (/feedback).
  async feedback(ctx) {
    let kind = new URLSearchParams(location.search).get('kind') === 'meeting' ? 'meeting' : 'project';
    const sec = shell(ctx, 'feedback', tt('Отзывы', 'Feedback'), `<p class="muted">${esc(tt('Загрузка…', 'Loading…'))}</p>`);
    const load = async () => {
      const d = await api('/api/admin/site-feedback?kind=' + kind); if (!ctx.alive()) return;
      const tab = (k, ru, en) => `<button class="chip ${kind === k ? 'on' : ''}" type="button" data-kind="${k}" aria-pressed="${kind === k}">${esc(tt(ru, en))} · ${d.counts[k]}</button>`;
      sec.innerHTML = `<div class="chips" role="group" aria-label="${esc(tt('Какие отзывы', 'Which feedback'))}">${tab('project', 'О проекте', 'About the project')}${tab('meeting', 'О встречах', 'About meetings')}</div>
        <p class="small muted">${esc(kind === 'meeting' ? tt('Отзывы о встрече видят её фасилитатор и администратор.', 'Meeting feedback is seen by its facilitator and the administrator.') : tt('Отзывы о проекте приходят из раздела «Отзывы» (главное меню). Опубликовать можно только отзыв, для которого участник дал разрешение.', 'Project feedback comes from the “Feedback” section (main menu). Only feedback the participant allowed to be made public can be published.'))}</p>
        ${d.items.length ? `<div class="list adm-rows sf-admin">${d.items.map((x) => `<div class="item" style="align-items:flex-start"><span class="body">
          <b>${esc(x.name || tt('Без имени', 'No name'))} ${demoPill(x.isDemo)}</b>
          <span class="small">${esc(fmtDate(x.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }))}${x.dateId ? ` · <a href="${u('/m/' + x.dateId)}">${esc(x.meetingTitle || '')}</a>` : ''}</span>
          <p class="sf-text">${esc(x.text)}</p>
          ${x.kind === 'project' ? `<span class="row sf-pubrow" style="gap:8px;flex-wrap:wrap;align-items:center">${x.publishedAt
            ? `<span class="pill yellow">${esc(tt('Опубликован', 'Published'))}</span><button class="linkbtn small" type="button" data-sfpub="${x.id}" data-on="0">${esc(tt('Снять с публикации', 'Unpublish'))}</button>`
            : x.publicOk ? `<span class="pill">${esc(tt('Участник разрешил публикацию', 'Participant allowed publishing'))}</span><button class="btn sm yellow" type="button" data-sfpub="${x.id}" data-on="1">${esc(tt('Опубликовать', 'Publish'))}</button>`
              : `<span class="small muted">${esc(tt('Без разрешения на публикацию — виден только администратору', 'No permission to publish — visible to the administrator only'))}</span>`}</span>` : ''}</span></div>`).join('')}</div>` : `<p class="empty">${esc(tt('Отзывов пока нет.', 'No feedback yet.'))}</p>`}`;
      sec.querySelectorAll('[data-sfpub]').forEach((b) => b.addEventListener('click', async () => {
        b.disabled = true; const on = b.dataset.on === '1';
        try { await api(`/api/admin/site-feedback/${b.dataset.sfpub}/publish`, { method: 'POST', body: { on } }); await load(); } // итог — метка «Опубликован» у отзыва
        catch (x) { b.disabled = false; actNote(errorText(x), { error: true }); }
      }));
      sec.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => {
        kind = b.dataset.kind; history.replaceState(history.state, '', u('/admin/feedback' + (kind === 'meeting' ? '?kind=meeting' : ''))); load().catch((e) => actNote(errorText(e), { error: true }));
      }));
    };
    await load();
    fillBadges(ctx.main);
  },
  // Предварительные заявки на онлайн-занятия: число уникальных, новых; статусы «Новая» / «Просмотрена»
  async workshops(ctx) {
    const d = await api('/api/admin/workshops'); if (!ctx.alive()) return;
    const ST = { new: tt('Новая', 'New'), seen: tt('Просмотрена', 'Reviewed') };
    const sec = shell(ctx, 'workshops', tt('Заявки на онлайн-занятия', 'Online workshop requests'), `
      <p class="muted" style="margin-top:0">${esc(tt(`Заявок: ${d.total} · новых: ${d.fresh}`, `Requests: ${d.total} · new: ${d.fresh}`))}</p>
      <p class="small muted">${esc(tt('Предварительные заявки: дат и программы ещё нет. Рассылки заявителям нет — о расписании сообщите сами по указанному контакту.', 'Preliminary requests: no dates or programme yet. Nothing is sent to applicants automatically — contact them yourself when the schedule is ready.'))}</p>
      ${d.requests.length ? `<div class="list adm-rows">${d.requests.map((r) => `<div class="item ${r.status === 'new' ? 'unread' : ''}" style="align-items:flex-start"><span class="body">
        <b>${esc(r.name)} ${demoPill(r.isDemo)} <span class="pill ${r.status === 'new' ? 'yellow' : ''}">${esc(ST[r.status])}</span></b>
        <span class="small">${esc(fmtDate(r.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }))} · ${r.contactKind === 'email' ? `<a href="mailto:${esc(r.contact)}">${esc(r.contact)}</a>` : `<a href="https://t.me/${esc(r.contact.slice(1))}" target="_blank" rel="noopener">${esc(r.contact)}</a>`}
          ${r.userId ? ` · <a href="${u('/admin/messages/' + r.userId)}">${esc(tt('аккаунт', 'account'))}: ${esc(r.account || '')}</a>` : ` · ${esc(tt('без аккаунта', 'no account'))}`}</span>
        ${r.interest ? `<p class="small" style="margin:4px 0 0;white-space:pre-wrap">${esc(r.interest)}</p>` : ''}</span>
        <button class="btn light sm" type="button" data-ws="${r.id}" data-to="${r.status === 'new' ? 'seen' : 'new'}">${esc(r.status === 'new' ? tt('Просмотрена', 'Mark reviewed') : tt('Вернуть в новые', 'Mark as new'))}</button></div>`).join('')}</div>`
      : `<p class="empty">${esc(tt('Заявок пока нет.', 'No requests yet.'))}</p>`}`);
    sec.addEventListener('click', async (e) => { const b = e.target.closest('[data-ws]'); if (!b) return; b.disabled = true;
      try { await api(`/api/admin/workshops/${b.dataset.ws}/status`, { method: 'POST', body: { status: b.dataset.to } }); ctx.rerender(); } catch (x) { b.disabled = false; actNote(errorText(x), { error: true }); } });
  },
  // Предварительные заявки на печатные колоды (общая страница /print-request). 15.12.2026: расчёт заказа (цена за колоду, доставка,
  // «Опубликовать расчёт» → уведомление заявителю), статусы и суммы; «Ответственные» — назначение роли print по email
  // подтверждённого аккаунта и отзыв. Тот же список (только чтение) видят ответственные на /print-requests — staffListHtml.
  async decks(ctx) {
    const [{ requests }, { people }] = await Promise.all([api('/api/print-requests'), api('/api/admin/print-staff')]); if (!ctx.alive()) return;
    const staffHtml = `<details class="card-ui flat pr-staff" ${staffOpen ? 'open' : ''}><summary><b>${esc(tt('Ответственные', 'Responsible people'))}</b> <span class="muted">${esc(people.length ? String(people.length) : tt('не назначены', 'none assigned'))}</span></summary>
      <p class="small muted">${esc(tt('Видят заявки и контакты заявителей, ничего не меняют.', 'They see the requests and requesters’ contacts and change nothing.'))}</p>
      ${people.length ? `<ul class="pr-staff-list">${people.map((x) => `<li data-staff="${x.id}"><span><b>${esc(x.name || '—')}</b> <span class="small muted">${esc(x.email)}</span></span>
        <button class="btn light sm" type="button" data-revoke="${x.id}">${esc(tt('Отозвать', 'Revoke'))}</button></li>`).join('')}</ul>` : ''}
      <form class="form pr-staff-add" id="pr-staff-add" novalidate><label class="field">${esc(tt('Добавить по email', 'Add by email'))}<input name="email" type="email" autocomplete="off" maxlength="200" required></label>
        <p class="small err" id="pr-staff-err" role="alert" hidden></p>
        <button class="btn light sm" type="submit">${esc(tt('Добавить', 'Add'))}</button></form>
      <p class="small muted" style="margin:6px 0 0">${esc(tt('Только аккаунт, который хотя бы раз вошёл в приложение по коду на свою почту.', 'Only an account that has signed in to the app with a code to its email at least once.'))}</p></details>`;
    const sec = shell(ctx, 'decks', tt('Заявки на печатные колоды', 'Printed deck requests'), `<div class="row" style="margin:0 0 12px"><a class="btn light" href="${u('/print-request?from=admin')}">${ic.print} ${esc(tt('Запросить печатную колоду', 'Request a printed deck'))}</a></div>${staffHtml}${staffListHtml(requests, { canMark: true })}`);
    bindQuotes(sec, ctx.rerender);
    const reopen = () => { staffOpen = true; ctx.rerender(); };
    sec.querySelector('.pr-staff').addEventListener('toggle', (e) => { staffOpen = e.target.open; });
    const add = sec.querySelector('#pr-staff-add'); const aerr = sec.querySelector('#pr-staff-err');
    add.addEventListener('submit', async (e) => {
      e.preventDefault(); const b = add.querySelector('button'); if (b.disabled) return;
      if (!add.email.value.trim()) { aerr.textContent = tt('Укажите email.', 'Enter an email.'); aerr.hidden = false; add.email.focus(); return; }
      b.disabled = true; aerr.hidden = true;
      try { await api('/api/admin/print-staff', { method: 'POST', body: { email: add.email.value } }); reopen(); }
      catch (x) { b.disabled = false; aerr.textContent = errorText(x); aerr.hidden = false; add.email.focus(); }
    });
    sec.addEventListener('click', async (e) => {
      const rv = e.target.closest('[data-revoke]');
      if (rv) { rv.disabled = true; try { await api(`/api/admin/print-staff/${rv.dataset.revoke}/revoke`, { method: 'POST' }); reopen(); } catch (x) { rv.disabled = false; actNote(errorText(x), { error: true }); } return; }
      const pd = e.target.closest('[data-pdone]'); if (!pd) return;
      pd.disabled = true;
      try { await api(`/api/admin/print-requests/${pd.dataset.pdone}/done`, { method: 'POST' }); ctx.rerender(); } catch (x) { pd.disabled = false; actNote(errorText(x), { error: true }); } });
  },
  // Условия для авторов (25.11.2026): черновик → предпросмотр → публикация по явному решению администрации
  async terms(ctx) {
    const d = await api('/api/admin/terms'); if (!ctx.alive()) return;
    const ru = d.drafts.find((x) => x.lang === 'ru'); const en = d.drafts.find((x) => x.lang === 'en');
    const n = (e) => (d.stats.find((x) => x.lang === e.lang && x.version === e.version) || {}).n || 0;
    const row = (e, label) => `<div class="item"><span class="body"><b>${esc(label)} · ${esc(tt('редакция', 'version'))} ${esc(e.version)}</b>
      <span class="small">${e.status === 'published' ? esc(tt(`опубликована ${fmtDate(e.publishedAt, { day: 'numeric', month: 'long', year: 'numeric' })} · согласий: ${n(e)}`, `published ${fmtDate(e.publishedAt, { day: 'numeric', month: 'long', year: 'numeric' })} · consents: ${n(e)}`)) : esc(tt('черновик — не показывается авторам', 'draft — not shown to authors'))}</span>
      <span class="row" style="gap:10px"><a class="small" href="${u('/terms/authors/' + e.id)}">${esc(tt('Читать текст', 'Read the text'))}</a>
        ${e.status !== 'published' ? `<button class="btn sm ${e.lang === 'ru' ? 'yellow' : 'light'}" type="button" data-pub="${e.lang}">${esc(tt('Опубликовать и включить', 'Publish and enable'))}</button>` : ''}</span></span></div>`;
    const sec = shell(ctx, 'terms', tt('Условия для авторов', 'Author terms'), `<div class="stack">
      <p class="small muted" style="margin:0">${esc(d.active ? tt('Новая редакция включена: авторы принимают её на первом шаге подачи работы.', 'The new version is enabled: authors accept it at the first step of submission.') : tt('Сейчас действуют прежние условия. Новая редакция включится только после вашей публикации.', 'The previous terms apply now. The new version is enabled only after you publish it.'))}</p>
      <div class="row"><a class="btn light sm" href="${u('/artist/submit?terms=preview')}">${esc(tt('Предпросмотр первого шага', 'Preview the first step'))}</a></div>
      <div class="list">${row(ru, 'Русский')}${row(en, 'English')}</div>
      <p class="small muted" style="margin:0">${esc(tt('Английский перевод — для проверки. Пока он не опубликован, автор с английским интерфейсом видит русский оригинал с пометкой.', 'The English translation is for review. Until it is published, an author with the English interface sees the Russian original with a note.'))}</p>
      <div id="ask"></div></div>`);
    sec.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-pub]'); if (!b) return;
      const ask = sec.querySelector('#ask');
      ask.innerHTML = `<div class="notice stack"><b>${esc(b.dataset.pub === 'ru' ? tt('Опубликовать русскую редакцию 1.0?', 'Publish Russian version 1.0?') : tt('Опубликовать английский перевод?', 'Publish the English translation?'))}</b>
        <span class="small">${esc(tt('С этого момента новые работы принимаются только с согласием по этой редакции. В текст подставится сегодняшняя дата, после публикации текст не меняется. Прежние согласия сохраняются.', 'From now on new works are accepted only with consent to this version. Today’s date is added to the text; it does not change after publishing. Earlier consents are kept.'))}</span>
        <div class="row"><button class="btn yellow sm" type="button" id="pubyes">${esc(tt('Опубликовать', 'Publish'))}</button><button class="linkbtn" type="button" id="pubno">${esc(tt('Отмена', 'Cancel'))}</button></div></div>`;
      ask.querySelector('#pubno').onclick = () => { ask.innerHTML = ''; };
      ask.querySelector('#pubyes').onclick = async () => { try { await api('/api/admin/terms/publish', { method: 'POST', body: { lang: b.dataset.pub, confirm: true } }); await refreshSession(); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); } };
    });
  },
  // Удаления карт: письма фасилитаторам и внешние материалы (соцсети, презентации, реклама) — срок 30 дней
  async removals(ctx) {
    const d = await api('/api/admin/removals'); if (!ctx.alive()) return;
    const ITEM = { site: tt('Файлы на сайте', 'Files on the site'), social: tt('Публикации в соцсетях', 'Social media posts'), presentations: tt('Презентации', 'Presentations'), ads: tt('Реклама', 'Advertising') };
    const MAIL = { sent: tt('отправлено', 'sent'), queued: tt('в очереди', 'queued'), failed: tt('ошибка, повтор', 'failed, retrying'), not_connected: tt('почта не подключена', 'mail not connected') };
    const sec = shell(ctx, 'removals', tt('Удаления карт', 'Card removals'), `<div class="stack">
      ${d.mailConnected ? '' : `<p class="notice small">${esc(tt('Почта на сервере не подключена: письма фасилитаторам ждут в очереди и уйдут после подключения. Уведомления в приложении доставлены.', 'Mail is not connected on the server: emails to facilitators wait in the queue and go out once it is connected. In-app notices are delivered.'))}</p>`}
      ${d.removals.length ? d.removals.map((r) => `<div class="card-ui flat stack" style="gap:6px"><b>${esc(r.code)}${r.version ? ' · ' + esc(r.version) : ''} · ${esc(r.kind === 'removed' ? tt('удалена', 'removed') : tt('версия отозвана', 'version withdrawn'))} · ${esc(fmtDate(r.at, { day: 'numeric', month: 'long' }))}</b>
        <span class="small muted">${esc(tt('Письма фасилитаторам', 'Emails to facilitators'))}: ${Object.entries(r.mail).map(([k, v]) => `${esc(MAIL[k] || k)} — ${v}`).join(', ') || '—'}</span>
        <ul class="rm-tasks">${r.tasks.map((t) => `<li><label class="check"><input type="checkbox" data-task="${t.id}" ${t.status !== 'open' ? 'checked' : ''} ${t.item === 'site' ? 'disabled' : ''}> <span>${esc(ITEM[t.item])}${t.status === 'open' ? ` · <span class="muted">${esc(tt('до', 'by'))} ${esc(fmtDate(t.dueAt, { day: 'numeric', month: 'long' }))}</span>` : ''}</span></label></li>`).join('')}</ul></div>`).join('') : `<p class="empty">${esc(tt('Удалений не было.', 'No removals yet.'))}</p>`}
      ${d.mailConnected ? `<button class="btn light sm" type="button" id="retry">${esc(tt('Повторить отправку писем', 'Retry sending emails'))}</button>` : ''}</div>`);
    sec.addEventListener('change', async (e) => { const t = e.target.closest('[data-task]'); if (!t) return; try { await api(`/api/admin/removal-tasks/${t.dataset.task}`, { method: 'POST', body: { status: t.checked ? 'done' : 'open' } }); actNote(tt('Отмечено', 'Saved')); } catch (x) { actNote(errorText(x), { error: true }); } });
    const rt = sec.querySelector('#retry'); if (rt) rt.onclick = async () => { await api('/api/admin/removals/retry-mail', { method: 'POST' }); ctx.rerender(); };
  },
  // Работы: «Одобрено кураторами» — только рекомендации, окончательное решение здесь; ниже — все решения (автор, дата, причины).
  async works(ctx) {
    const d = await api('/api/admin/works');
    if (!ctx.alive()) return;
    const when = (x) => fmtDate(x, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const sec = shell(ctx, 'works', tt('Работы', 'Works'), `
      <h2 style="margin:0">${esc(tt('Одобрено кураторами', 'Approved by curators'))} · ${d.recommended.length}</h2>
      <p class="small muted" style="margin:4px 0 12px">${esc(tt('Кураторы рекомендовали эти работы к публикации. В галерее работа (или новая версия карты) появится только после вашего решения, тогда же автор получит уведомление.', 'Curators recommended these works for publication. A work (or a new card version) appears in the gallery only after your decision; the author is notified then.'))}</p>
      ${d.recommended.length ? `<div class="list">${d.recommended.map((w) => `<div class="work" data-w="${w.id}">
        <div class="thumb">${w.version ? `<img src="${esc(w.version.thumb)}" alt="" loading="lazy">` : ''}</div>
        <div class="body stack" style="gap:6px"><div class="row" style="gap:6px">${demoPill(w.isDemo)}${w.kind === 'replacement' ? `<span class="pill">${esc(tt('Новая версия', 'New version'))} ${esc(w.targetCard.code)} · ${esc(w.recommendedType === 'fix' ? tt('исправление той же карты', 'fix of the same card') : tt('новая карта', 'new card'))}</span>` : ''}</div>
          <b>${esc(tt('Работа', 'Work'))} №${w.id} · ${esc(w.artist)}</b>
          <span class="small muted">${esc(tt('рекомендовал(а)', 'recommended by'))} ${esc(w.recommendedBy || '—')} · ${esc(when(w.recommendedAt))}</span>
          <div class="row"><button class="btn yellow sm" type="button" data-publish="${w.id}">${esc(tt('Опубликовать', 'Publish'))}</button>
            <a class="btn light sm" href="${u('/curator/works/' + w.id)}">${esc(tt('Открыть работу и обсуждение', 'Open the work and discussion'))}</a></div></div></div>`).join('')}</div>`
        : `<p class="empty">${esc(tt('Рекомендаций, ждущих решения, нет.', 'No recommendations are waiting.'))}</p>`}
      <h2 style="margin:26px 0 0">${esc(tt('Решения по работам', 'Decisions on works'))}</h2>
      <p class="small muted" style="margin:4px 0 12px">${esc(tt('Рекомендации, публикации, возвраты и отклонения — последние 100. Возвраты и отклонения кураторы делают сами, подтверждать их не нужно.', 'Recommendations, publications, returns and declines — the last 100. Curators return and decline on their own; no confirmation is needed.'))}</p>
      ${d.decisions.length ? `<div class="list">${d.decisions.map((x) => `<a class="work" href="${u('/curator/works/' + x.workId)}" style="text-decoration:none;color:inherit">
        <div class="thumb">${x.thumb ? `<img src="${esc(x.thumb)}" alt="" loading="lazy">` : ''}</div>
        <div class="body"><div class="row" style="gap:6px"><span class="pill ${x.action === 'approve' ? 'mint' : x.action === 'recommend' ? 'yellow' : 'red'}">${esc((ACTION_LABEL[x.action] || (() => x.action))())}</span>${demoPill(x.isDemo)}</div>
          <b>${esc(tt('Работа', 'Work'))} №${x.workId} · ${esc(x.artist)}</b>
          <span class="small muted">${esc(x.actor)} · ${esc(when(x.createdAt))} · ${esc(tt('версия', 'version'))} ${x.versionN}</span>
          ${x.criteria.length ? `<ul class="reasons small">${x.criteria.map((c) => `<li><b>${c.number}.</b> ${esc(c.text)}</li>`).join('')}</ul>` : ''}
          ${x.comment ? `<span class="small">${esc(x.comment)}</span>` : ''}</div></a>`).join('')}</div>` : `<p class="empty">${esc(tt('Решений пока нет.', 'No decisions yet.'))}</p>`}`);
    sec.querySelectorAll('[data-publish]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { const r = await api(`/api/admin/works/${b.dataset.publish}/decide`, { method: 'POST', body: { action: 'publish' } }); actNote(tt(`Опубликовано: ${r.cardCode}`, `Published: ${r.cardCode}`)); ctx.rerender(); }
      catch (x) { b.disabled = false; actNote(errorText(x), { error: true }); }
    }));
  },
  async users(ctx) {
    let [{ users }, { deletions }] = await Promise.all([api('/api/admin/users'), api('/api/admin/user-deletions').catch(() => ({ deletions: [] }))]);
    if (!ctx.alive()) return;
    // «Участники» (15.12.2026): строка — имя, email, роли; раскрытая карточка — роли, передача карт, email и внизу «Удалить аккаунт».
    // Роль «Печатные колоды» здесь не переключается (выдаётся в разделе «Печатные колоды»; на сервере выдача по-прежнему работает).
    const ROLES = ['artist', 'curator', 'facilitator', 'admin'];
    // раскрытые карточки остаются раскрытыми после смены роли, передачи карт, сохранения email (перерисовка раздела)
    const meId = String(session.user && session.user.id);
    const nameOf = (x) => `${esc(x.publicName)}${x.publicName !== x.name ? ` <span class="small muted">(${esc(x.name)})</span>` : ''}`;
    const row = (x) => `<details class="adm-user" data-user="${x.id}"${openUsers.has(String(x.id)) ? ' open' : ''}><summary class="adm-user-s">
        <span class="au-t"><b>${nameOf(x)} ${demoPill(x.isDemo)}</b>
        ${x.isOwner ? `<span class="small" data-owner-label>${esc(tt('Служебная запись владельца', 'Owner service record'))}</span>` : ''}
        ${x.email ? `<span class="small au-mail">${esc(x.email)}</span>` : ''}
        <span class="small muted">${esc(x.roles.length ? rolesText(x.roles) : tt('Без ролей', 'No roles'))}</span></span></summary>
      <div class="adm-user-b">
        ${x.isOwner ? `<p class="small muted" style="margin:0 0 8px">${esc(tt('Запись входа по паролю владельца. Она создаётся заново при каждом входе по паролю, поэтому не удаляется.', 'The owner-password sign-in record. It is recreated at every password sign-in, so it cannot be deleted.'))}</p>` : ''}
        <span class="small muted">${esc(tt('Роли', 'Roles'))}</span>
        <div class="chips" style="margin-top:4px">${ROLES.map((r) => `<button class="chip ${x.roles.includes(r) ? 'on' : ''}" type="button" aria-pressed="${x.roles.includes(r)}" data-u="${x.id}" data-r="${r}" data-g="${x.roles.includes(r) ? 0 : 1}">${esc(ROLE_LABEL[r]())}</button>`).join('')}</div>
        ${x.cardCount && !x.isDemo ? `<form class="row" data-transfer="${x.id}" style="margin-top:10px"><span class="small">${esc(tt(`Автор карт: ${x.cardCount}. Передать карты аккаунту:`, `Author of ${x.cardCount} cards. Transfer them to:`))}</span>
          <select name="to" style="max-width:240px" aria-label="${esc(tt('Кому передать карты', 'Who receives the cards'))}"><option value="">${esc(tt('Выберите автора', 'Choose an author'))}</option>${users.filter((y) => y.id !== x.id && !y.isDemo).map((y) => `<option value="${y.id}">${esc(y.publicName)}${y.email ? ' · ' + esc(y.email) : ''}</option>`).join('')}</select><button class="btn sm" type="submit">${esc(tt('Передать карты выбранному автору', 'Transfer the cards to the selected author'))}</button></form>` : ''}
        ${!x.email && !x.isOwner ? `<form class="row" data-email="${x.id}" style="margin-top:10px"><input type="email" name="email" aria-label="${esc(tt('Email для входа', 'Sign-in email'))}" placeholder="${esc(tt('Указать email для входа', 'Set an email for sign-in'))}" style="max-width:280px"><button class="btn sm" type="submit">${esc(tt('Сохранить email', 'Save email'))}</button></form>` : ''}
        ${x.isDemo ? '' : `<div class="small muted" style="margin-top:8px">#${x.id}${x.siteLinked ? ' · ' + esc(tt('привязан аккаунт портала', 'portal account linked')) : ''}${String(x.id) === meId ? ' · ' + esc(tt('это вы', 'this is you')) : ''}</div>`}
        ${x.isDemo || x.isOwner ? '' : `<div class="adm-user-del"><button class="btn sm danger" type="button" data-delprev="${x.id}" aria-expanded="false">${esc(tt('Удалить аккаунт', 'Delete account'))}</button>
          <div data-delpanel="${x.id}" hidden></div></div>`}
      </div></details>`;
    const sec = shell(ctx, 'users', tt('Люди и роли', 'People & roles'), `<div class="list" data-users>${users.map(row).join('')}</div>
      ${deletions.length ? `<details style="margin-top:18px"><summary>${esc(tt('Журнал удалений', 'Deletion log'))} · ${deletions.length}</summary><ul class="small">${deletions.map((d) => `<li>${esc(fmtDate(d.createdAt))} — ${esc(d.name || '—')} (#${d.userId}) · ${esc(tt('удалил', 'by'))}: ${esc(d.byName || '—')}</li>`).join('')}</ul></details>` : ''}`);
    const WORK_ST = { submitted: tt('отправлена', 'submitted'), discussion: tt('обсуждение', 'discussion'), needs_changes: tt('на доработке', 'needs changes'), rejected: tt('отклонена', 'rejected'), withdrawn: tt('отозвана', 'withdrawn'), published: tt('опубликована', 'published') };
    // Подписи к шагам плана удаления (server/user-delete.js → willChange): что удаляется и что остаётся без ссылки на человека.
    const GONE = {
      workStories: ['истории у работ', 'work stories'], appeals: ['обжалования работ', 'work appeals'], reviews: ['пересмотры решений по работам', 'decision reviews'],
      works: ['неопубликованные работы с версиями и файлами', 'unpublished works with versions and files'], submissions: ['отправки работ', 'work submissions'],
      chatAttachments: ['вложения в сообщениях', 'message attachments'], chatModLog: ['отметки модерации сообщений', 'message moderation entries'],
      messages: ['свои сообщения и личная переписка с администрацией', 'own messages and the private thread with the team'], chatReads: ['отметки о прочтении', 'read markers'], chatNotify: ['настройки уведомлений чата', 'chat notification settings'],
      storyLog: ['журнал модерации историй', 'story moderation log'], storyComplaints: ['жалобы на эти истории', 'complaints about these stories'], stories: ['свои истории у карт', 'own card stories'],
      ownComplaints: ['свои жалобы', 'own complaints'], comments: ['комментарии', 'comments'], userCollections: ['личные подборки', 'personal collections'], userNotes: ['заметки', 'notes'],
      userImages: ['свои изображения', 'own images'], userPostcards: ['открытки', 'postcards'], hidden: ['скрытое', 'hidden items'], notifications: ['уведомления', 'notifications'],
      notifyPrefs: ['настройки уведомлений', 'notification settings'], push: ['подписки на push', 'push subscriptions'], pushLog: ['журнал push', 'push log'], pushWorkLog: ['журнал push о работах', 'work push log'],
      terms: ['согласия с условиями', 'terms consents'], printRequests: ['заявки на печать', 'print requests'], facApplication: ['заявка фасилитатора', 'facilitator application'],
      curatorApplication: ['заявка куратора', 'curator application'], facMail: ['письма фасилитатору', 'facilitator mail'], collectionSeen: ['отметки просмотра подборок', 'collection views'], registrationRequests: ['заявки на регистрацию', 'registration requests'],
    };
    const KEPT = {
      workMessagesUnlinked: ['сообщения о работах', 'messages about works'], cardsUnlinked: ['неопубликованные карты', 'unpublished cards'], collectionsUnlinked: ['подборки', 'collections'],
      selectionsUnlinked: ['выборы карт', 'card choices'], libraryUnlinked: ['выборы в библиотеке', 'library choices'], talkUnlinked: ['выборы для разговора', 'talk choices'],
      exchangesAUnlinked: ['обмены (начатые им)', 'exchanges (started)'], exchangesBUnlinked: ['обмены (ответы)', 'exchanges (replies)'], exchangesTargetUnlinked: ['обмены, адресованные ему', 'exchanges addressed to them'],
      groupsUnlinked: ['группы', 'groups'], groupMembersUnlinked: ['участие в группах', 'group membership'], eagleUnlinked: ['сообщения «с высоты»', 'eagle messages'], eagleRepliesUnlinked: ['ответы «с высоты»', 'eagle replies'],
      liveMembersUnlinked: ['участие во встречах в живом режиме', 'live meeting participation'], registrationsUnlinked: ['записи на встречи', 'meeting registrations'], sharedPostcardsUnlinked: ['отправленные открытки', 'shared postcards'],
      workshopUnlinked: ['заявки на мастерские', 'workshop requests'], feedbackUnlinked: ['отзывы', 'feedback'], feedbackPublisherUnlinked: ['опубликованные им отзывы', 'feedback published by them'],
      worksRecommenderUnlinked: ['рекомендации к работам других авторов', 'recommendations on others’ works'], worksAssigneeUnlinked: ['назначения работ', 'work assignments'], decisionsToUnlinked: ['решения, адресованные ему', 'decisions addressed to them'],
    };
    const BLOCK_EN = { self: 'This is your current record — you cannot delete yourself.', owner_account: 'This is the owner-password sign-in record; it is recreated at every password sign-in.', demo_account: 'This is a demo record — “Clear demo data” removes it.', last_admin: 'This is the last administrator — grant the admin role to another record first.' };
    const blockText = (b) => (BLOCK_EN[b.code] ? tt(b.text, BLOCK_EN[b.code]) : b.text);
    const lab = (m, k) => (m[k] ? tt(m[k][0], m[k][1]) : k);
    const li = (s) => `<li>${esc(s)}</li>`;
    const delPanel = (x, p) => {
      const f = p.facts; const ws = Object.entries(f.works); const w = p.willChange || {};
      const have = [
        [tt('Роли', 'Roles'), f.roles.length ? rolesText(f.roles) : tt('нет', 'none')],
        [tt('Активные сессии', 'Active sessions'), f.sessions],
        [tt('Работы', 'Works'), ws.length ? ws.map(([k, n]) => `${WORK_ST[k] || k}: ${n}`).join(', ') : 0],
        [tt('Опубликованные карты', 'Published cards'), f.publishedCards],
        [tt('Истории у карт', 'Card stories'), f.stories],
        [tt('Сообщения', 'Messages'), f.messages],
        [tt('Обмены', 'Exchanges'), f.exchanges],
        [tt('Подборки', 'Collections'), f.collections],
        [tt('Встречи', 'Meetings'), f.meetings],
        [tt('Аккаунт портала', 'Portal account'), f.portal ? tt('привязан', 'linked') : tt('нет', 'no')],
      ];
      const gone = [tt('запись участника и вход в неё', 'the participant record and its sign-in')];
      if (f.roles.length) gone.push(tt(`роли: ${rolesText(f.roles)}`, `roles: ${rolesText(f.roles)}`));
      if (f.sessions) gone.push(tt(`активные сессии: ${f.sessions}`, `active sessions: ${f.sessions}`));
      Object.keys(w).filter((k) => !k.endsWith('Unlinked')).forEach((k) => gone.push(`${lab(GONE, k)}: ${w[k]}`));
      const kept = Object.keys(w).filter((k) => k.endsWith('Unlinked')).map((k) => `${lab(KEPT, k)}: ${w[k]} — ${tt('без ссылки на эту запись', 'without a link to this record')}`);
      if (f.portal) kept.push(tt('аккаунт на портале — удаляется только связь с ним', 'the portal account — only the link to it is removed'));
      kept.push(tt('строка в журнале удалений: имя, номер записи, кто и когда удалил (без email)', 'a line in the deletion log: name, record number, who deleted it and when (no email)'));
      const name = x.publicName;
      return `<div class="card-ui flat adm-del" role="group" aria-label="${esc(tt(`Удаление аккаунта «${name}»`, `Deleting the account “${name}”`))}" data-delbox="${x.id}">
        <h3 style="margin:0 0 6px;overflow-wrap:anywhere">${esc(tt(`Удалить аккаунт «${name}»?`, `Delete the account “${name}”?`))}</h3>
        <dl class="small adm-facts">${have.map(([k, v]) => `<dt class="muted">${esc(k)}</dt><dd>${esc(String(v))}</dd>`).join('')}</dl>
        ${p.blockers.length ? `<div role="alert" style="margin-top:10px"><b class="small warn">${esc(tt('Удалить нельзя:', 'Cannot delete:'))}</b><ul class="small warn" style="margin:4px 0 0;padding-left:1.2em">${p.blockers.map((b) => `<li data-blocker="${esc(b.code)}">${esc(blockText(b))}</li>`).join('')}</ul></div>
          <div class="row" style="margin-top:10px"><button class="btn sm" type="button" data-delcancel="${x.id}">${esc(tt('Закрыть', 'Close'))}</button></div>`
          : `<b class="small" style="display:block;margin-top:10px">${esc(tt('Будет удалено безвозвратно', 'Will be permanently deleted'))}</b><ul class="small" data-willdel style="margin:4px 0 0;padding-left:1.2em">${gone.map(li).join('')}</ul>
          <b class="small" style="display:block;margin-top:8px">${esc(tt('Останется', 'Will stay'))}</b><ul class="small" data-willkeep style="margin:4px 0 0;padding-left:1.2em">${kept.map(li).join('')}</ul>
          <label class="adm-del-ok small"><input type="checkbox" data-delok="${x.id}"> ${esc(tt(`Понимаю: аккаунт «${name}» и перечисленное будут удалены, вернуть нельзя`, `I understand: the account “${name}” and everything listed will be deleted and cannot be restored`))}</label>
          <div class="row" style="margin-top:8px"><button class="btn sm danger" type="button" data-deldo="${x.id}" disabled>${esc(tt('Удалить аккаунт безвозвратно', 'Delete the account permanently'))}</button><button class="btn sm" type="button" data-delcancel="${x.id}">${esc(tt('Отмена', 'Cancel'))}</button></div>`}
        <p class="small warn" data-delerr="${x.id}" role="status" style="margin:6px 0 0"></p></div>`;
    };
    sec.addEventListener('toggle', (e) => {
      const d = e.target; if (!d.matches || !d.matches('.adm-user')) return;
      if (d.open) openUsers.add(d.dataset.user); else openUsers.delete(d.dataset.user);
    }, true);
    const closePanel = (id) => {
      const box = sec.querySelector(`[data-delpanel="${id}"]`); const pv = sec.querySelector(`[data-delprev="${id}"]`);
      if (box) { box.hidden = true; box.innerHTML = ''; } if (pv) { pv.hidden = false; pv.setAttribute('aria-expanded', 'false'); pv.focus(); }
    };
    sec.addEventListener('change', (e) => {
      const ok = e.target.closest('[data-delok]'); if (!ok) return;
      const b = sec.querySelector(`[data-deldo="${ok.dataset.delok}"]`); if (b) b.disabled = !ok.checked;
    });
    sec.addEventListener('click', async (e) => {
      const pv = e.target.closest('[data-delprev]');
      if (pv) {
        const id = pv.dataset.delprev; const box = sec.querySelector(`[data-delpanel="${id}"]`); const x = users.find((y) => String(y.id) === id);
        pv.disabled = true;
        try { box.innerHTML = delPanel(x, await api(`/api/admin/users/${id}/delete-preview`)); } catch (er) { box.innerHTML = `<p class="small warn">${esc(errorText(er))}</p>`; }
        pv.disabled = false; pv.hidden = true; pv.setAttribute('aria-expanded', 'true'); box.hidden = false;
        const h = box.querySelector('h3'); if (h) { h.tabIndex = -1; h.focus(); }
        return;
      }
      const cn = e.target.closest('[data-delcancel]'); if (cn) { closePanel(cn.dataset.delcancel); return; }
      const dd = e.target.closest('[data-deldo]');
      if (dd) {
        const id = dd.dataset.deldo; const x = users.find((y) => String(y.id) === id);
        const ok = sec.querySelector(`[data-delok="${id}"]`); if (!ok || !ok.checked) return;
        dd.disabled = true; const err = sec.querySelector(`[data-delerr="${id}"]`);
        try {
          await api(`/api/admin/users/${id}/delete`, { method: 'POST', body: { confirmName: x.publicName } });
          const item = dd.closest('.adm-user');
          const st = document.createElement('div'); st.className = 'item'; st.setAttribute('role', 'status'); st.dataset.deleted = id;
          st.innerHTML = `<span class="body"><b>${esc(x.publicName)}</b><span class="small">${esc(tt(`Аккаунт #${id} удалён. Отметка — в журнале удалений.`, `Account #${id} deleted. It is recorded in the deletion log.`))}</span></span>`;
          item.replaceWith(st); st.tabIndex = -1; st.focus();
          users = users.filter((y) => y !== x);
        } catch (er) {
          dd.disabled = false;
          const bl = er && er.data && er.data.blockers;
          err.textContent = bl && bl.length ? bl.map(blockText).join(' ') : errorText(er);
        }
        return;
      }
      const b = e.target.closest('[data-r]'); if (!b) return;
      const who = (users.find((y) => String(y.id) === b.dataset.u) || {}).publicName || '';
      const rl = ROLE_LABEL[b.dataset.r]();
      if (!confirm(b.dataset.g === '1' ? tt(`Выдать роль «${rl}» — ${who}? Доступ появится сразу.`, `Grant the “${rl}” role to ${who}? Access starts immediately.`) : tt(`Снять роль «${rl}» — ${who}? Доступ пропадёт сразу.`, `Remove the “${rl}” role from ${who}? Access ends immediately.`))) return;
      try { await api(`/api/admin/users/${b.dataset.u}/roles`, { method: 'POST', body: { role: b.dataset.r, grant: b.dataset.g === '1' } }); actNote(tt('Роли обновлены', 'Roles updated')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
    });
    sec.querySelectorAll('[data-transfer]').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault(); if (!f.to.value) { actNote(tt('Выберите автора, которому передать карты', 'Choose the author to receive the cards')); return; }
      const from = users.find((y) => String(y.id) === f.dataset.transfer) || {}; const to = users.find((y) => String(y.id) === f.to.value) || {};
      if (!confirm(tt(`Передать карты автора «${from.publicName}» (${from.cardCount}) аккаунту «${to.publicName}»${to.email ? ` (${to.email})` : ''}?`, `Transfer ${from.cardCount} card(s) by “${from.publicName}” to the account “${to.publicName}”${to.email ? ` (${to.email})` : ''}?`))) return;
      try { const r = await api(`/api/admin/users/${f.dataset.transfer}/transfer-cards`, { method: 'POST', body: { to: Number(f.to.value) } }); actNote(tt(`Карт передано: ${r.moved}`, `Cards transferred: ${r.moved}`)); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
    }));
    sec.querySelectorAll('[data-email]').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault(); try { await api(`/api/admin/users/${f.dataset.email}`, { method: 'PATCH', body: { email: f.email.value } }); actNote(tt('Email сохранён', 'Email saved')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
    }));
  },

  async applications(ctx) {
    let [{ applications }, { applications: curApps }] = await Promise.all([api('/api/admin/applications'), api('/api/admin/curator-applications')]);
    if (!ctx.alive()) return;
    // фильтр по типу заявки (аудит 28.11, п.39): из «Требует внимания» приходят ?type=fac | fac-manual | cur
    const type = ['fac', 'fac-manual', 'cur'].includes(ctx.query.get('type')) ? ctx.query.get('type') : '';
    // счётчики совпадают с «Требует внимания»: ждут решения; «Все» — вся история заявок
    const nF = applications.filter((x) => x.status === 'submitted' && !x.manualReview).length; const nM = applications.filter((x) => x.status === 'submitted' && x.manualReview).length;
    const nC = curApps.filter((x) => x.status === 'submitted').length;
    if (type === 'fac-manual') applications = applications.filter((x) => x.manualReview && x.status === 'submitted');
    if (type === 'fac') applications = applications.filter((x) => !x.manualReview && x.status === 'submitted');
    if (type === 'cur') curApps = curApps.filter((x) => x.status === 'submitted');
    const showCur = !type || type === 'cur'; const showFac = !type || type !== 'cur';
    const chip = (k, ru, en, n) => `<a class="chip ${type === k ? 'on' : ''}" ${type === k ? 'aria-current="true"' : ''} href="${u('/admin/applications' + (k ? '?type=' + k : ''))}">${esc(tt(ru, en))}${n != null ? ` · ${n}` : ''}</a>`;

    const filters = `<nav class="chips" aria-label="${esc(tt('Тип заявок', 'Application type'))}" style="margin-bottom:12px">${chip('', 'Все', 'All')}${chip('fac', 'Фасилитаторы', 'Facilitators', nF)}${chip('fac-manual', 'Ручная проверка ответов', 'Manual review', nM)}${chip('cur', 'Кураторы', 'Curators', nC)}</nav>
      <p class="small muted" style="margin:0 0 10px">${esc(tt('Фильтры показывают заявки, ждущие решения; «Все» — всю историю.', 'Filters show applications awaiting a decision; “All” shows the full history.'))}</p>`;
    const ST = { in_progress: tt('проходит курс', 'taking the course'), submitted: tt('ждёт решения', 'awaiting decision'), approved: tt('одобрена', 'approved'), rejected: tt('не одобрена', 'not approved') };
    const decide = (kind, a, grant) => `${a.status === 'submitted' ? `<div class="row" style="margin-top:8px"><input type="text" placeholder="${esc(tt('Комментарий (по желанию)', 'Note (optional)'))}" data-note="${kind}${a.userId}" style="max-width:280px">
          <button class="btn dark sm" type="button" data-ok="${kind}${a.userId}">${esc(grant)}</button><button class="btn sm danger" type="button" data-no="${kind}${a.userId}">${esc(tt('Отклонить', 'Decline'))}</button></div>` : ''}`;
    const sec = shell(ctx, 'applications', tt('Заявки на роли', 'Role applications'), `${filters}
      ${showCur ? `<h3>${esc(tt('Заявки на роль куратора', 'Curator applications'))}</h3>
      ${curApps.length ? `<div class="list">${curApps.map((a) => `<div class="item" style="align-items:flex-start"><span class="body">
        <b>${esc(a.name)} ${demoPill(a.isDemo)}</b><span class="small">${esc(ST[a.status])} · ${esc(a.contact)}${a.accountName !== a.name ? ' · ' + esc(tt('аккаунт', 'account')) + ': ' + esc(a.accountName) : ''}</span>
        <p class="small" style="margin:4px 0 0;white-space:pre-wrap">${esc(a.motivation)}</p>
        ${decide('c', a, tt('Одобрить и выдать роль куратора', 'Approve and grant the curator role'))}</span></div>`).join('')}</div>` : `<p class="empty">${esc(tt('Заявок на роль куратора нет.', 'No curator applications.'))}</p>`}
      ` : ''}${showFac ? `<h3 style="margin-top:${showCur ? 22 : 0}px">${esc(tt(type === 'fac-manual' ? 'Заявки фасилитаторов на ручной проверке ответов' : 'Заявки на роль фасилитатора', type === 'fac-manual' ? 'Facilitator applications for manual review' : 'Facilitator applications'))}</h3>
      ${applications.length ? `<div class="list">${applications.map((a) => `<div class="item" style="align-items:flex-start"><span class="body">
        <b>${esc(a.name)} ${demoPill(a.isDemo)}</b><span class="small">${esc(ST[a.status])} · ${esc(a.city || '—')} · ${esc(tt('глав', 'chapters'))}: ${a.courseDone}/8 · ${esc(tt('проверка', 'quiz'))}: ${a.quizPassed ? '✓' : '—'}${a.quizAttempts ? ` · ${esc(tt('попыток', 'attempts'))}: ${a.quizAttempts}` : ''}</span>
        ${a.manualReview ? `<span class="pill demo" style="justify-self:start;margin-top:4px">${esc(tt('ручная проверка ответов', 'manual review of answers'))}</span>
          <ol class="small" style="margin:6px 0 0;padding-left:1.3em">${(a.answers || []).map((x) => `<li>${esc(x.text)}<br><span class="${x.right ? '' : 'warn'}">${x.right ? '✓' : '✗'} ${esc(x.chosen || tt('нет ответа', 'no answer'))}</span></li>`).join('')}</ol>` : ''}
        ${a.about ? `<p class="small" style="margin:4px 0 0">${esc(a.about)}</p>` : ''}
        ${decide('f', a, tt('Одобрить и выдать роль', 'Approve and grant role'))}</span></div>`).join('')}</div>` : `<p class="empty">${esc(tt('Заявок на роль фасилитатора нет.', 'No facilitator applications.'))}</p>`}` : ''}`);
    sec.addEventListener('click', async (e) => {
      const ok = e.target.closest('[data-ok]'); const no = e.target.closest('[data-no]'); const key = (ok || no)?.dataset.ok || (ok || no)?.dataset.no;
      if (!key) return;
      const kind = key[0]; const id = key.slice(1);
      const note = sec.querySelector(`[data-note="${key}"]`).value;
      const path = kind === 'c' ? 'curator-applications' : 'applications';
      try { await api(`/api/admin/${path}/${id}/decide`, { method: 'POST', body: { approve: !!ok, note } }); actNote(ok ? (kind === 'c' ? tt('Роль куратора выдана', 'Curator role granted') : tt('Роль фасилитатора выдана', 'Facilitator role granted')) : tt('Заявка отклонена', 'Application declined')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
    });
  },

  async meetings(ctx) {
    const { meetings } = await api('/api/admin/meetings');
    if (!ctx.alive()) return;
    const sec = shell(ctx, 'meetings', tt('Встречи', 'Meetings'), `<p class="small muted">${esc(tt('Администратор может снять встречу, если формат не соответствует проекту. Снятая встреча исчезает из поиска; фасилитатор видит причину.', 'An administrator can take a meeting down if it does not fit the project. It disappears from search; the facilitator sees the reason.'))}</p>
      <div class="list">${meetings.map((m) => `<div class="item" style="align-items:flex-start"><span class="body"><b>${esc(m.title)} ${demoPill(m.isDemo)}</b>
        <span class="small">${esc(m.facilitator)} · ${esc(whereText(m))} · ${esc(langName(m.language))} · ${esc(tt('ближайших дат', 'upcoming dates'))}: ${m.dates.length}</span>
        ${m.status === 'removed' ? `<span class="small warn">${esc(tt('Снята:', 'Taken down:'))} ${esc(m.removedReason || '—')}</span> <button class="linkbtn" type="button" data-restore="${m.id}">${esc(tt('Вернуть', 'Restore'))}</button>`
          : `<div class="row" style="margin-top:6px"><input type="text" placeholder="${esc(tt('Причина снятия', 'Reason'))}" data-reason="${m.id}" style="max-width:300px"><button class="btn sm danger" type="button" data-remove="${m.id}">${esc(tt('Снять с публикации', 'Take down'))}</button>
            ${m.dates[0] ? `<a class="btn sm" href="${u('/m/' + m.dates[0].id)}">${esc(tt('Страница', 'Page'))}</a>` : ''}</div>`}</span>
        <span class="pill ${m.status === 'published' ? 'mint' : m.status === 'removed' ? 'red' : ''}">${esc(m.status)}</span></div>`).join('') || `<p class="empty">${esc(tt('Встреч нет.', 'No meetings.'))}</p>`}</div>`);
    sec.addEventListener('click', async (e) => {
      const rm = e.target.closest('[data-remove]'); const rs = e.target.closest('[data-restore]');
      try {
        if (rm) { await api(`/api/admin/meetings/${rm.dataset.remove}/remove`, { method: 'POST', body: { reason: sec.querySelector(`[data-reason="${rm.dataset.remove}"]`).value } }); actNote(tt('Встреча снята', 'Meeting taken down')); ctx.rerender(); }
        if (rs) { await api(`/api/admin/meetings/${rs.dataset.restore}/restore`, { method: 'POST' }); ctx.rerender(); }
      } catch (x) { actNote(errorText(x), { error: true }); }
    });
  },

  async cards(ctx) {
    const { cards } = await api('/api/admin/cards');
    if (!ctx.alive()) return;
    const qs = ctx.query && ctx.query.get('sort'); const sortKey = ['number', 'popular', 'rate'].includes(qs) ? qs : (storage.get('dc_admin_sort') || 'number');
    const rate = (c) => (c.offers ? (c.colSelections ?? c.selections) / c.offers : 0);
    const sec = shell(ctx, 'cards', tt('Карты и статистика', 'Cards & statistics'), `
      <div class="cols-2"><div class="card-ui flat stack"><h3 style="margin:0">${esc(tt('Добавить иллюстрацию', 'Add an illustration'))}</h3>
          <p class="small muted" style="margin:0">${esc(tt('Прямая публикация администратором: загрузка, кадр 7 : 12, автор и разрешение на печать — и карта сразу в галерее, без рассмотрения кураторами.', 'Direct publication by an administrator: upload, 7 : 12 frame, author and print permission — and the card goes straight to the gallery, without curator review.'))}</p>
          <div class="row"><a class="btn yellow" href="${u('/admin/cards/new')}">${ic.plus}<span>${esc(tt('Добавить иллюстрацию', 'Add an illustration'))}</span></a></div></div>
        <div class="card-ui flat stack"><h3>${esc(tt('Как считается статистика', 'How statistics are counted'))}</h3>
          <p class="small muted" style="margin:0">${esc(tt('«Выбрали» — общее число выборов для обсуждения: в подборках и в библиотеке, без отменённых, без выбора автором своей карты. «Предложена» — сколько участников открыли подборку с этой картой; процент — выборы в подборках к предложениям. Без регистрации участник = браузер. Тестовые и демо-подборки считаются отдельно. Правила раундов ещё согласуются.', '“Chosen” — the total number of choices for discussion: in selections and in the library, cancelled and the author’s own choices excluded. “Offered” — how many participants opened a selection with this card; the percentage is selection choices to offers. Without sign-up a participant = a browser. Test and demo selections are counted separately. Round rules are still being agreed.'))}</p>
          <label class="field">${esc(tt('Сортировка', 'Sort'))}<select id="sort"><option value="number">${esc(tt('по номеру', 'by number'))}</option><option value="popular">${esc(tt('по числу выборов', 'by choices'))}</option><option value="rate">${esc(tt('по доле выборов', 'by choice rate'))}</option></select></label></div></div>
      <div class="list" id="rows" style="margin-top:14px"></div><div id="ask"></div>`);
    const sortSel = sec.querySelector('#sort'); sortSel.value = sortKey;
    let sorted = [];
    const PRINT = { not_set: tt('печать: нет разрешения', 'print: no permission'), allowed: tt('печать: разрешена', 'print: allowed'), denied: tt('печать: запрещена', 'print: denied') };
    const draw = () => {
      const k = sortSel.value;
      sorted = [...cards].sort((a, b) => (k === 'popular' ? b.selections - a.selections || a.number - b.number : k === 'rate' ? rate(b) - rate(a) || b.selections - a.selections : a.number - b.number));
      sec.querySelector('#rows').innerHTML = sorted.map((c, i) => `<div class="item" style="align-items:flex-start;${c.status === 'removed' ? 'opacity:.7' : ''}">
        ${c.purged ? `<span class="thumb" aria-hidden="true"></span>` : `<button class="thumb" type="button" data-i="${i}" aria-label="${esc(tt(`Открыть карту ${c.code}`, `Open card ${c.code}`))}" style="border:0;padding:0;cursor:zoom-in"><img src="${esc(c.thumb)}" alt="" loading="lazy"></button>`}
        <span class="body"><b>${esc(c.code)} ${demoPill(c.isDemo)} ${c.status === 'removed' ? `<span class="pill red">${esc(tt('снята', 'removed'))}${c.removedBy ? ' · ' + esc(c.removedBy) : ''}</span>` : ''}</b>
          <input type="text" value="${esc(c.author)}" data-author="${esc(c.code)}" aria-label="${esc(tt(`Автор карты ${c.code}`, `Author of card ${c.code}`))}" placeholder="${esc(tt('Автор не указан', 'No author'))}" style="min-height:38px;padding:6px 10px;max-width:320px">
          <span class="small">${esc(tt(`выбрали ${c.selections} · предложена ${c.offers}`, `chosen ${c.selections} · offered ${c.offers}`))}${c.offers ? ` · ${Math.round(rate(c) * 100)}%` : ''}${c.testSelections ? ` · +${c.testSelections} ${esc(tt('в тестовых', 'in test'))}` : ''} · ${esc(tt('в подборках', 'in selections'))}: ${c.inCollections} · ${esc(tt('сообщений', 'messages'))}: ${c.comments}</span>
          <span class="row" style="gap:8px"><select data-print="${esc(c.code)}" aria-label="${esc(tt(`Разрешение на печать для ${c.code}`, `Print permission for ${c.code}`))}" style="min-height:36px;padding:4px 8px;max-width:240px">${Object.entries(PRINT).map(([v, l]) => `<option value="${v}" ${c.printPermission === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          ${!c.purged ? `<button class="linkbtn danger" type="button" data-exclude="${esc(c.code)}">${esc(tt('Исключить окончательно', 'Exclude permanently'))}</button>` : `<span class="small muted">${esc(tt('удалена окончательно', 'removed permanently'))}</span>`}
          ${c.purged ? '' : c.status === 'removed' ? `<button class="linkbtn" type="button" data-restore="${esc(c.code)}">${esc(tt('Вернуть в библиотеку', 'Restore'))}</button>` : `<button class="linkbtn danger" type="button" data-remove="${esc(c.code)}">${esc(tt('Снять с публикации', 'Remove'))}</button>`}</span></span></div>`).join('');
    };
    draw();
    sortSel.addEventListener('change', () => { storage.set('dc_admin_sort', sortSel.value); draw(); });
    const ask = sec.querySelector('#ask');
    sec.querySelector('#rows').addEventListener('click', async (e) => {
      const t = e.target.closest('[data-i]'); if (t) { openViewer({ cards: sorted, index: Number(t.dataset.i), mode: 'admin' }); return; }
      const rm = e.target.closest('[data-remove]'); const rs = e.target.closest('[data-restore]'); const ex = e.target.closest('[data-exclude]');
      if (ex) {
        // последствия — до действия: окончательно, без возврата; всем фасилитаторам уведомление и письмо
        ask.innerHTML = `<div class="notice red stack" style="position:sticky;bottom:12px"><b>${esc(tt(`Исключить ${ex.dataset.exclude} из коллекции окончательно?`, `Exclude ${ex.dataset.exclude} from the collection permanently?`))}</b>
          <span class="small">${esc(tt('Карта исчезнет из галереи, игр и подборок, её файлы будут удалены — вернуть её будет нельзя. Всем фасилитаторам уйдёт уведомление и письмо с номером карты. Автору сообщите отдельно. Для временного скрытия используйте «Снять с публикации».', 'The card will disappear from the gallery, games and collections and its files will be deleted — it cannot be restored. All facilitators will get a notice and an email with the card number. Tell the author separately. To hide it temporarily, use “Remove”.'))}</span>
          <div class="row"><button class="btn danger sm" type="button" id="exyes">${esc(tt('Исключить окончательно', 'Exclude permanently'))}</button><button class="linkbtn" type="button" id="exno">${esc(tt('Отмена', 'Cancel'))}</button></div></div>`;
        ask.querySelector('#exno').onclick = () => { ask.innerHTML = ''; };
        ask.querySelector('#exyes').onclick = async () => { try { await api(`/api/admin/cards/${ex.dataset.exclude}/exclude`, { method: 'POST', body: { confirm: true } }); actNote(tt('Карта исключена, фасилитаторы уведомлены', 'Card excluded, facilitators notified')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); } };
        return;
      }
      if (rm) {
        ask.innerHTML = `<div class="notice red row" style="position:sticky;bottom:12px"><span class="grow">${esc(tt(`Снять ${rm.dataset.remove}? Карта исчезнет из библиотеки и всех подборок.`, `Remove ${rm.dataset.remove}? It disappears from the library and all selections.`))}</span><button class="btn danger sm" type="button" id="yes">${esc(tt('Снять', 'Remove'))}</button><button class="linkbtn" type="button" id="no">${esc(tt('Отмена', 'Cancel'))}</button></div>`;
        ask.querySelector('#no').onclick = () => { ask.innerHTML = ''; };
        ask.querySelector('#yes').onclick = async () => { try { await api(`/api/admin/cards/${rm.dataset.remove}/remove`, { method: 'POST' }); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); } };
      }
      if (rs) { try { await api(`/api/admin/cards/${rs.dataset.restore}/restore`, { method: 'POST' }); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); } }
    });
    sec.querySelector('#rows').addEventListener('change', async (e) => {
      const a = e.target.closest('[data-author]'); const p = e.target.closest('[data-print]');
      try {
        if (a) { await api(`/api/admin/cards/${a.dataset.author}`, { method: 'PATCH', body: { author: a.value } }); actNote(tt('Автор сохранён', 'Author saved')); }
        if (p) { await api(`/api/admin/cards/${p.dataset.print}/print`, { method: 'PATCH', body: { permission: p.value } }); actNote(tt('Сохранено', 'Saved')); }
      } catch (x) { actNote(errorText(x), { error: true }); }
    });
  },

  async comments(ctx) {
    const [{ comments }, { log }] = await Promise.all([api('/api/admin/comments'), api('/api/admin/chat-log')]);
    if (!ctx.alive()) return;
    const ROOM = { general: tt('Общий чат', 'General chat'), curators: tt('Чат кураторов', 'Curators’ chat'), facilitators: tt('Чат фасилитаторов', 'Facilitators’ chat') };
    const logHtml = `<h2 style="margin:22px 0 6px;font-size:1.15rem">${esc(tt('Журнал модерации чатов', 'Chat moderation log'))}</h2>
      <p class="small muted">${esc(tt('Скрыть чужое сообщение можно в самом чате («Скрыть (модерация)»); там же — «Восстановить». Текст не переписывается, автор и время сохраняются.', 'Hide someone’s message in the chat itself (“Hide (moderation)”); restore it there too. Text is never rewritten; author and time are kept.'))}</p>
      ${log.length ? `<div class="list">${log.map((l) => `<div class="comment"><header><b>${esc(l.action === 'hide' ? tt('Скрыто', 'Hidden') : tt('Восстановлено', 'Restored'))}</b><a href="${esc(u('/team/' + encodeURIComponent(l.room) + '?m=' + encodeURIComponent(l.messageId)))}">${esc(ROOM[l.room] || l.room)} · №${l.messageId}</a><span>${esc(fmtDate(l.at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span></header>
        <p class="small">${esc(tt('Автор сообщения', 'Message author'))}: ${esc(l.author)} · ${esc(tt('модератор', 'moderator'))}: ${esc(l.by)}${l.reason ? ` · ${esc(tt('причина', 'reason'))}: ${esc(l.reason)}` : ''}</p></div>`).join('')}</div>` : `<p class="empty">${esc(tt('Действий модерации пока не было.', 'No moderation actions yet.'))}</p>`}`;
    const sec = shell(ctx, 'comments', tt('Обсуждения и модерация', 'Discussions & moderation'), `<p class="small muted">${esc(tt('Последние сообщения под картами. Жалобы и правила модерации ещё уточняются; удалять может администратор и сам автор сообщения.', 'Latest messages under cards. Reports and moderation rules are being agreed; an admin or the author can delete a message.'))}</p>
      <div class="list">${comments.map((c) => `<div class="comment"><header><b>${esc(c.author)}</b><a href="${u('/cards/' + c.code)}">${esc(c.code)}</a><span>${esc(fmtDate(c.createdAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</span>${demoPill(c.isDemo)}
        <button class="linkbtn danger" type="button" data-del="${c.id}">${esc(tt('Удалить', 'Delete'))}</button></header><p>${esc(c.text)}</p></div>`).join('') || `<p class="empty">${esc(tt('Сообщений нет.', 'No messages.'))}</p>`}</div>${logHtml}`);
    sec.addEventListener('click', async (e) => { const d = e.target.closest('[data-del]'); if (!d) return; try { await api(`/api/comments/${d.dataset.del}`, { method: 'DELETE' }); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); } });
  },

  async guide(ctx) {
    const g = await api('/api/admin/guide');
    if (!ctx.alive()) return;
    const course = g.chapters.filter((c) => c.course);
    const sec = shell(ctx, 'guide', tt('Руководство фасилитатора', 'Facilitator guide'), `
      <p class="small muted">${esc(tt('Текст глав вводного курса берётся из документа Word (.docx): заголовки первого уровня «Глава 1…» — главы курса, остальные заголовки первого уровня (например, «Приложения») — дополнительное чтение. Файл хранится на сервере, не в открытом репозитории. Загрузка нового файла заменяет прежний; отметки «прочитано» у будущих фасилитаторов сохраняются.', 'Chapter texts come from a Word document (.docx): level-1 headings “Глава 1…” are course chapters, other level-1 headings (e.g. appendices) are extra reading. The file is stored on the server, not in the public repository. Uploading a new file replaces the old one; readers’ progress is kept.'))}</p>
      <div class="card-ui flat stack">${g.uploadedAt || g.bundled ? `<b>${esc(g.title || tt('Руководство', 'Guide'))}</b><span class="small muted">${g.uploadedAt ? `${esc(tt('Загружено:', 'Uploaded:'))} ${esc(fmtDate(g.uploadedAt, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))}` : esc(tt('Исходная версия из репозитория (открытое руководство)', 'Original version from the repository (public guide)'))} · ${esc(tt(`глав курса: ${course.length}`, `course chapters: ${course.length}`))}</span>
        <ol class="small" style="margin:0;padding-left:1.3em">${g.chapters.map((c) => `<li>${esc(c.title)}${c.course ? '' : ` <span class="muted">(${esc(tt('дополнительно', 'extra'))})</span>`}</li>`).join('')}</ol>` : `<div class="notice">${esc(tt('Руководство ещё не загружено: будущие фасилитаторы видят только названия глав.', 'The guide is not uploaded yet: future facilitators only see chapter titles.'))}</div>`}
        <a class="small" href="${u('/guide/dialogue-flow-guide.docx')}" download>${esc(tt('Скачать текущую версию (.docx)', 'Download the current version (.docx)'))}</a>
        <form class="row" id="gf"><input type="file" name="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required aria-label="${esc(tt('Файл руководства', 'Guide file'))}" style="flex:1 1 240px"><button class="btn dark" type="submit">${esc(tt('Загрузить', 'Upload'))}</button></form>
        <p class="form-error" id="gerr" role="alert"></p></div>
      <div class="card-ui flat stack" style="margin-top:14px"><h3 style="margin:0">${esc(tt('PDF и аудиозаписи глав', 'PDF and chapter audio'))}</h3>
        <p class="small muted" style="margin:0">${esc(tt('Пока файлов нет, у читателей ничего не показывается. Аудио глав записывает автор и присылает файлы; загрузите их сюда — у главы появится «Прослушать главу».', 'Until files are uploaded nothing is shown to readers. The author records the chapters and sends files; upload them here and the chapter gets “Listen to the chapter”.'))}</p>
        ${(() => {
          // Варианты загрузки — только те, что читатель реально увидит (05.12.2026): у руководства фасилитатора — PDF и аудио
          // глав вводного курса (по номерам и названиям из загруженного документа), у документа о проекте — PDF.
          const rows = [
            ['facilitator', tt('Руководство фасилитатора', 'Facilitator guide'), [['pdf', tt('PDF — кнопка «Скачать руководство» в пути фасилитатора', 'PDF — the “Download the guide” button on the facilitator path')],
              ...course.map((c, i) => [`audio:${i + 1}`, tt(`Аудио — ${c.title} (плеер в этой главе пути фасилитатора)`, `Audio — ${c.title} (player in this chapter of the facilitator path)`)])]],
            ['project', tt('Документ о проекте («Что такое Dialogue Cards?»)', 'Project document (“What are Dialogue Cards?”)'), [['pdf', tt('PDF — ссылка на странице «О проекте»', 'PDF — a link on the “About the project” page')]]],
          ];
          return rows.map(([gk, name, opts]) => `<form class="row ga" data-g="${gk}"><b style="min-width:12em">${esc(name)}</b>
          <select name="kind" aria-label="${esc(tt('Что загрузить и где это увидят', 'What to upload and where it is shown'))}">${opts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
          <input type="file" name="file" accept="application/pdf,audio/*" required style="flex:1 1 200px"><button class="btn sm" type="submit">${esc(tt('Загрузить', 'Upload'))}</button></form>`).join('');
        })()}
        <p class="small muted" style="margin:0">${esc(tt('Аудио кратких критериев для авторов подключается к каждому разделу отдельно, когда будут записи.', 'Audio for the authors’ short criteria is attached to each section separately once recordings exist.'))}</p>
        <p class="form-error" id="gaerr" role="alert"></p></div>`);
    sec.querySelectorAll('form.ga').forEach((f) => f.addEventListener('submit', async (e) => {
      e.preventDefault(); const [kind, n] = f.kind.value.split(':'); const fd = new FormData(); fd.append('file', f.file.files[0]);
      try { await api(`/api/admin/guides/${f.dataset.g}/${kind}${n ? '?chapter=' + n : ''}`, { method: 'POST', form: fd }); actNote(tt('Загружено', 'Uploaded')); f.reset(); } catch (x) { sec.querySelector('#gaerr').textContent = errorText(x); }
    }));
    sec.querySelector('#gf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try { const r = await api('/api/admin/guide', { method: 'POST', form: fd }); actNote(tt(`Загружено глав: ${r.chapters}`, `Chapters loaded: ${r.chapters}`)); ctx.rerender(); } catch (x) { sec.querySelector('#gerr').textContent = errorText(x); }
    });
  },

  // Причины решения (03.12.2026): единый справочник из 26 записей — у куратора и у автора
  async criteria(ctx) {
    const R = await rui.loadReasons(); if (!ctx.alive()) return;
    shell(ctx, 'criteria', tt('Причины решений', 'Decision reasons'), `<p class="small muted" style="margin-top:0">${esc(tt('Справочник утверждён авторами проекта. Кураторы выбирают причины при возврате и отказе; автор видит номер, название, пояснение и ссылку на раздел гайда.', 'The list was approved by the project authors. Curators pick reasons when returning or declining; the author sees the number, title, explanation and a link to the guide section.'))}
      <a href="${u('/artist/guide/criteria')}">${esc(tt('Критерии отбора', 'Selection criteria'))}</a></p>
      ${rui.reasonsHtml(R.map((r) => ({ number: r.n, title: r.title, text: r.text, guide: r.guide })))}`);
  },

  async letters(ctx) {
    let letters;
    try { ({ letters } = await api('/api/admin/outbox')); } catch (e) {
      if (e.code !== 'demo_readonly') throw e;
      shell(ctx, 'letters', tt('Журнал писем', 'Letters log'), `<p class="notice">${esc(tt('Журнал писем содержит адреса настоящих людей, поэтому демо-роли он не показывается. Войдите как владелец.', 'The letters log holds real people’s addresses, so it is hidden from demo roles. Sign in as the owner.'))}</p>`);
      return;
    }
    if (!ctx.alive()) return;
    const ST = { sent: [tt('отправлено', 'sent'), 'mint'], demo: [tt('демо — не отправлено', 'demo — not sent'), ''], failed: [tt('ошибка', 'failed'), 'red'] };
    shell(ctx, 'letters', tt('Журнал писем', 'Letters log'), `<p class="small muted">${esc(tt('Коды входа и подтверждения записи. Пока почта не подключена, письма не уходят, а их текст показывается на экране.', 'Sign-in codes and registration confirmations. While email is not connected, letters are not sent and their text is shown on screen.'))}</p>
      <div class="scroll-x"><table class="tbl"><tr><th>${esc(tt('Когда', 'When'))}</th><th>${esc(tt('Кому', 'To'))}</th><th>${esc(tt('Тема', 'Subject'))}</th><th>${esc(tt('Статус', 'Status'))}</th></tr>
      ${letters.map((l) => `<tr><td>${esc(fmtDate(l.createdAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</td><td>${esc(l.to)}</td><td>${esc(l.subject.replace(/\d{6}/, '••••••'))}</td><td><span class="pill ${ST[l.status][1]}">${esc(ST[l.status][0])}</span></td></tr>`).join('')}</table></div>`);
  },
};

// ---------- пересмотры и обращения авторов (03.12.2026) ----------
// Пока автоматическое завершение выключено (правила не утверждены), каждый пересмотр завершает администратор, видя голоса.
const RV_OUT = { accept: ['Принять работу', 'Accept the work'], return: ['Вернуть на доработку', 'Return for changes'], reject: ['Подтвердить отказ', 'Confirm the decline'] };
async function reviewsSection(ctx) {
  const [d, R] = await Promise.all([api('/api/admin/reviews'), rui.loadReasons()]); if (!ctx.alive()) return;
  const s = d.settings;
  const byN = new Map(R.map((x) => [x.n, x]));
  const asList = (nums) => (nums || []).map((n) => byN.get(n)).filter(Boolean).map((x) => ({ number: x.n, title: x.title, text: x.text, guide: x.guide }));
  const votes = (r) => (r.votes.length ? `<ul class="rv-votes small">${r.votes.map((v) => `<li><b>${esc(v.curator)}</b> — ${esc(tt(...RV_OUT[v.vote]))}${v.reasons.length ? ` (${v.reasons.join(', ')})` : ''}${v.comment ? `: ${esc(v.comment)}` : ''}</li>`).join('')}</ul>` : `<p class="small muted" style="margin:0">${esc(tt('Голосов пока нет.', 'No votes yet.'))}</p>`);
  const notes = (r) => (r.notes.length ? `<div class="small">${r.notes.map((n) => `<p style="margin:2px 0"><b>${esc(n.author)}:</b> ${esc(n.text)}</p>`).join('')}</div>` : '');
  const form = (kind, id, isRepl) => `<form class="stack rv-fin" data-kind="${kind}" data-id="${id}" style="gap:8px">
      <div class="chips">${Object.keys(RV_OUT).map((k) => `<label class="chip"><input type="radio" name="o" value="${k}" hidden>${esc(tt(...RV_OUT[k]))}</label>`).join('')}</div>
      ${isRepl ? `<div class="row small rt" hidden><label><input type="radio" name="rt" value="fix"> ${esc(tt('Новая версия', 'New version'))}</label> <label><input type="radio" name="rt" value="new"> ${esc(tt('Новая карта', 'New card'))}</label></div>` : ''}
      <details class="rs-wrap" hidden><summary class="small">${esc(tt('Причины для автора', 'Reasons for the author'))}${kind === 'review' ? ` · ${esc(tt('если не выбрать — из голосов за этот итог', 'if none — from the votes for this outcome'))}` : ''}</summary>${rui.pickerHtml(R, 'fr')}</details>
      <label class="field small">${esc(tt('Объяснение для автора (обязательно)', 'Explanation for the author (required)'))}<textarea name="explanation" rows="2" maxlength="2000"></textarea></label>
      <p class="form-error" role="alert"></p>
      <div><button class="btn yellow sm" type="submit">${esc(kind === 'review' ? tt('Завершить пересмотр', 'Complete the review') : tt('Вынести окончательное решение', 'Make the final decision'))}</button></div></form>`;
  const head = (r) => `<div class="row" style="gap:10px;align-items:flex-start">${r.version && r.version.thumb ? `<img class="rv-thumb" src="${esc(r.version.thumb)}" alt="">` : ''}
      <div class="stack" style="gap:4px;flex:1;min-width:0"><b><a href="${u('/curator/works/' + r.workId)}">${esc(tt('Работа', 'Work'))} №${r.workId}</a> · ${esc(tt('версия', 'version'))} ${r.versionN}</b>
      <span class="small muted">${esc(tt('Решение:', 'Decision:'))} ${esc(r.decision.action === 'reject' ? tt('отказ', 'decline') : tt('возврат', 'return'))} · ${esc(r.originalCurator)}</span>
      ${rui.reasonsHtml(asList(r.decision.reasons))}
      <p class="small" style="margin:0"><b>${esc(tt('Автор:', 'Author:'))}</b> ${esc(r.authorText)}</p>${rui.filesHtml(r.files)}</div></div>`;
  const sec = shell(ctx, 'reviews', tt('Пересмотры и обращения', 'Re-reviews and appeals'), `
    <form class="card-ui flat stack" id="rvs" style="gap:8px"><h2 style="margin:0;font-size:1.1rem">${esc(tt('Правила пересмотра', 'Re-review rules'))}</h2>
      <p class="small muted" style="margin:0">${esc(tt('Правила ещё не утверждены. Пока автоматическое завершение выключено, каждый пересмотр завершаете вы, видя голоса кураторов.', 'The rules are not approved yet. While automatic completion is off, you complete each review after seeing the curators’ votes.'))}</p>
      <label class="check"><input type="checkbox" name="auto" ${s.auto ? 'checked' : ''}> <span>${esc(tt('Завершать автоматически по большинству, когда проголосует нужное число кураторов', 'Complete automatically by majority once enough curators have voted'))}</span></label>
      <label class="field small" style="max-width:260px">${esc(tt('Сколько голосов других кураторов нужно', 'How many votes of other curators are needed'))}<input type="number" name="threshold" min="1" max="20" value="${s.threshold}"></label>
      <p class="small" style="margin:0">${esc(tt(`Кураторов сейчас: ${d.curators}. Голосуют все, кроме принявшего решение и автора работы.`, `Curators now: ${d.curators}. Everyone votes except the one who decided and the work’s author.`))}</p>
      ${d.warning ? `<p class="notice small" style="margin:0">${esc(tt(`Кураторов меньше, чем порог + 1: при порог ${s.threshold} голосов может не набраться — пересмотр перейдёт к вам.`, `There are fewer curators than the threshold + 1: with ${s.threshold} the votes may not be reached — the review will come to you.`))}</p>` : ''}
      <p class="small muted" style="margin:0">${esc(tt('Без большинства или при нехватке голосов итог выносит администратор. Одно решение — один пересмотр, один пересмотр — одно обращение к администратору.', 'Without a majority or enough votes, the administrator decides. One decision — one review; one review — one appeal.'))}</p>
      <div><button class="btn light sm" type="submit">${esc(tt('Сохранить правила', 'Save the rules'))}</button></div></form>
    <h2 style="margin:18px 0 6px">${esc(tt('Пересмотры', 'Re-reviews'))} · ${d.reviews.length}</h2>
    ${d.reviews.length ? d.reviews.map((r) => `<article class="card-ui stack rv-adm" style="gap:8px">${head(r)}
      <div class="row" style="gap:6px">${r.status === 'admin' ? `<span class="pill yellow">${esc(tt('нет большинства — решаете вы', 'no majority — you decide'))}</span>` : `<span class="pill">${esc(tt(`голосов: ${r.votes.length} из ${r.eligible}`, `votes: ${r.votes.length} of ${r.eligible}`))}</span>`}</div>
      ${votes(r)}${notes(r)}${form('review', r.id, false)}</article>`).join('') : `<p class="empty">${esc(tt('Открытых пересмотров нет.', 'No open re-reviews.'))}</p>`}
    <h2 style="margin:18px 0 6px">${esc(tt('Обращения к администратору', 'Appeals to the administrator'))} · ${d.appeals.length}</h2>
    ${d.appeals.length ? d.appeals.map((a) => `<article class="card-ui stack rv-adm" style="gap:8px">${head(a.review)}
      <p class="small" style="margin:0"><b>${esc(tt('Итог пересмотра:', 'Re-review outcome:'))}</b> ${esc(tt(...(RV_OUT[a.review.outcome] || ['—', '—'])))}${a.review.explanation ? ` — ${esc(a.review.explanation)}` : ''}</p>
      ${rui.reasonsHtml(asList(a.review.outcomeReasons))}${votes(a.review)}
      <p class="small" style="margin:0"><b>${esc(tt('Обращение автора:', 'Author’s appeal:'))}</b> ${esc(a.authorText)}</p>${rui.filesHtml(a.files)}
      ${form('appeal', a.id, false)}</article>`).join('') : `<p class="empty">${esc(tt('Обращений нет.', 'No appeals.'))}</p>`}
    ${d.recent.length ? `<h2 style="margin:18px 0 6px">${esc(tt('Завершённые пересмотры', 'Completed re-reviews'))}</h2><div class="list">${d.recent.map((r) => `<a class="item" href="${u('/curator/works/' + r.workId)}"><span class="body"><b>${esc(tt('Работа', 'Work'))} №${r.workId} — ${esc(tt(...(RV_OUT[r.outcome] || ['—', '—'])))}</b><span class="small muted">${esc(r.decidedHow === 'auto' ? tt('по голосам кураторов', 'by curators’ votes') : tt('администратор', 'administrator'))} · ${esc(fmtDate(r.decidedAt, { day: 'numeric', month: 'short' }))}</span></span></a>`).join('')}</div>` : ''}`);
  sec.querySelector('#rvs').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api('/api/admin/review-settings', { method: 'PUT', body: { auto: f.auto.checked, threshold: Number(f.threshold.value) } }); actNote(tt('Правила сохранены', 'Rules saved')); ctx.rerender(); } catch (x) { actNote(errorText(x), { error: true }); }
  });
  sec.querySelectorAll('.rv-fin').forEach((f) => {
    const sync = () => { const o = (f.querySelector('input[name=o]:checked') || {}).value; f.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.querySelector('input').checked)); f.querySelector('.rs-wrap').hidden = !o || o === 'accept'; const rt = f.querySelector('.rt'); if (rt) rt.hidden = o !== 'accept'; };
    f.addEventListener('change', sync); sync();
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); const err = f.querySelector('.form-error'); err.textContent = '';
      const outcome = (f.querySelector('input[name=o]:checked') || {}).value;
      if (!outcome) { err.textContent = tt('Выберите итог.', 'Choose the outcome.'); return; }
      const body = { outcome, reasons: rui.pickedNumbers(f, 'fr'), explanation: f.explanation.value, replacementType: (f.querySelector('input[name=rt]:checked') || {}).value };
      const path = f.dataset.kind === 'review' ? `/api/admin/reviews/${f.dataset.id}/finish` : `/api/admin/appeals/${f.dataset.id}/decide`;
      try { await api(path, { method: 'POST', body }); actNote(tt('Решение сохранено, автор его увидит', 'Decision saved; the author will see it')); ctx.rerender(); } catch (x) { err.textContent = errorText(x); }
    });
  });
}

// ---------- «Статистика» (12.12.2026) ----------
// Период — целые дни в часовом поясе браузера администратора (у приложения нет своего пояса для отчётов); «Сегодня» по умолчанию.
// «—» — нет данных (не фиксировалось в эти дни), 0 — реальный ноль. «Требует внимания сейчас» — без периода.
const ST_PERIODS = [['today', 'Сегодня', 'Today'], ['yesterday', 'Вчера', 'Yesterday'], ['7', '7 дней', '7 days'], ['30', '30 дней', '30 days'], ['custom', 'Выбрать даты', 'Pick dates']];
const ST_HEAD = [
  ['newUsers', 'Новые участники', 'New members'], ['active', 'Активные участники', 'Active members'], ['messages', 'Написанные сообщения', 'Messages written'],
  ['worksSubmitted', 'Поданные иллюстрации', 'Illustrations submitted'], ['cardsPublished', 'Карты, опубликованные в галерее', 'Cards published to the gallery'], ['launches', 'Запущенные встречи', 'Meetings launched'],
];
const stTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };
const stToday = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const stShift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const stDay = (d, opt = { day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat(tt('ru-RU', 'en-GB'), { ...opt, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'));
const stNum = (v) => (v == null ? '—' : new Intl.NumberFormat(tt('ru-RU', 'en-GB')).format(v));

/** Столбики по дням: inline SVG без библиотек; подпись у каждого столбика (title) и таблица рядом. */
function stChart(days, values, label) {
  const W = 640; const H = 180; const L = 34; const B = 22; const T = 10; const n = days.length;
  const max = Math.max(1, ...values); const step = (W - L) / n; const bw = Math.max(2, Math.min(36, step - 2));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const ticks = n <= 8 ? days.map((_, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];
  const bars = values.map((v, i) => {
    const x = L + i * step + (step - bw) / 2; const top = y(v); const h = H - B - top;
    const tip = `${stDay(days[i], { day: 'numeric', month: 'long' })}: ${stNum(v)}`;
    return `<g class="st-bar"><title>${esc(tip)}</title><rect class="st-hit" x="${(L + i * step).toFixed(1)}" y="${T}" width="${step.toFixed(1)}" height="${H - B - T}"></rect>`
      + (v > 0 ? `<path class="st-fill" d="M${x.toFixed(1)},${(H - B).toFixed(1)} V${(top + Math.min(4, h)).toFixed(1)} q0,-${Math.min(4, h).toFixed(1)} ${Math.min(4, h).toFixed(1)},-${Math.min(4, h).toFixed(1)} H${(x + bw - Math.min(4, h)).toFixed(1)} q${Math.min(4, h).toFixed(1)},0 ${Math.min(4, h).toFixed(1)},${Math.min(4, h).toFixed(1)} V${(H - B).toFixed(1)} Z"></path>` : '') + '</g>';
  }).join('');
  return `<svg class="st-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}: ${esc(tt('по дням, всего', 'by day, total'))} ${values.reduce((s, v) => s + v, 0)}">
    <line class="st-grid" x1="${L}" x2="${W}" y1="${y(max)}" y2="${y(max)}"></line><line class="st-axis" x1="${L}" x2="${W}" y1="${H - B}" y2="${H - B}"></line>
    <text class="st-tick" x="${L - 6}" y="${y(max) + 4}" text-anchor="end">${stNum(max)}</text><text class="st-tick" x="${L - 6}" y="${H - B + 4}" text-anchor="end">0</text>
    ${bars}${ticks.map((i) => `<text class="st-tick" x="${(L + i * step + step / 2).toFixed(1)}" y="${H - 6}" text-anchor="${n > 8 && i === n - 1 ? 'end' : n > 8 && i === 0 ? 'start' : 'middle'}">${esc(stDay(days[i]))}</text>`).join('')}</svg>`;
}

async function statsSection(ctx) {
  const q = new URLSearchParams(location.search); const tz = stTz(); const today = stToday(tz);
  let p = ST_PERIODS.some((x) => x[0] === q.get('p')) ? q.get('p') : 'today';
  const okDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  let from; let to;
  if (p === 'custom' && okDay(q.get('from')) && okDay(q.get('to'))) { from = q.get('from'); to = q.get('to'); if (to < from) [from, to] = [to, from]; }
  else if (p === 'custom') { from = stShift(today, -6); to = today; }
  else if (p === 'yesterday') { from = to = stShift(today, -1); }
  else if (p === '7' || p === '30') { from = stShift(today, -(Number(p) - 1)); to = today; }
  else { from = to = today; }
  const sec = shell(ctx, 'stats', tt('Статистика', 'Statistics'), `<p class="muted">${esc(tt('Загрузка…', 'Loading…'))}</p>`);
  const d = await api(`/api/admin/stats?${new URLSearchParams({ from, to, tz })}`);
  if (!ctx.alive()) return;
  const H = d.headline; const S = d.sections; const A = d.attention;
  const chartKeys = ST_HEAD.filter(([k]) => H[k].byDay);
  let metric = chartKeys.some(([k]) => k === q.get('m')) ? q.get('m') : 'newUsers';
  const go = (patch) => { const n = new URLSearchParams(location.search); for (const [k, v] of Object.entries(patch)) { if (v == null) n.delete(k); else n.set(k, v); } const qs = String(n); ctx.navigate('/admin/stats' + (qs ? '?' + qs : ''), { replace: true }); };
  const sinceTxt = stDay(d.since.slice(0, 10), { day: 'numeric', month: 'long', year: 'numeric' });
  const row = (ru, en, v, hint) => `<div class="st-row"><span>${esc(tt(ru, en))}${hint ? `<span class="small muted"> · ${esc(hint)}</span>` : ''}</span><b>${stNum(v)}</b></div>`;
  const block = (ru, en, rows, note) => `<section class="st-block"><h3>${esc(tt(ru, en))}</h3>${rows.join('')}${note ? `<p class="small muted st-note">${esc(note)}</p>` : ''}</section>`;
  const fmtSplit = (sp, ru, en, names) => (sp.total == null ? [row(ru, en, null, tt('нет данных: ещё не записывается', 'no data: not recorded yet'))] : [...names.map(([k, r2, e2]) => row(r2, e2, sp.byKind[k])), ...(sp.byKind.unknown ? [row('— не указано (запуск до учёта или формат неизвестен)', '— not recorded (before tracking or format unknown)', sp.byKind.unknown)] : [])]);
  const G = S.games; const M = S.meetings;
  const periodTxt = from === to ? stDay(from, { day: 'numeric', month: 'long', year: 'numeric' }) : `${stDay(from, { day: 'numeric', month: 'long' })} — ${stDay(to, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const chartVals = H[metric].byDay; const chartLbl = tt(...ST_HEAD.find(([k]) => k === metric).slice(1));
  const att = [
    [A.worksReview, '/admin/works', 'Работы у кураторов', 'Works with curators'], [A.worksToPublish, '/admin/works', 'Работы к публикации', 'Works to publish'],
    [A.roleApplications, '/admin/applications', 'Заявки на роли', 'Role applications'], [A.workshops, '/admin/workshops', 'Новые заявки на онлайн-занятия', 'New workshop requests'],
    [A.print, '/admin/decks', 'Новые заявки на печатные колоды', 'New printed deck requests'], [A.messages, '/admin/messages', 'Переписки с непрочитанными сообщениями', 'Conversations with unread messages'],
  ];
  sec.innerHTML = `
    <div class="st-filter">
      <div class="chips" role="group" aria-label="${esc(tt('Период', 'Period'))}">${ST_PERIODS.map(([k, ru, en]) => `<button class="chip" type="button" data-p="${k}" aria-pressed="${p === k}">${esc(tt(ru, en))}</button>`).join('')}</div>
      ${p === 'custom' ? `<form class="st-dates" id="st-dates"><label>${esc(tt('С', 'From'))} <input type="date" name="from" value="${esc(from)}" max="${esc(today)}" required></label>
        <label>${esc(tt('По', 'To'))} <input type="date" name="to" value="${esc(to)}" max="${esc(today)}" required></label><button class="btn small" type="submit">${esc(tt('Показать', 'Show'))}</button></form>` : ''}
      <p class="small muted st-period">${esc(periodTxt)} · ${esc(tt('часовой пояс', 'time zone'))}: <b>${esc(d.tz)}</b></p>
    </div>
    <div class="st-kpis">${ST_HEAD.map(([k, ru, en]) => `<div class="st-kpi"><b>${stNum(H[k].total)}</b><span>${esc(tt(ru, en))}</span></div>`).join('')}</div>
    <p class="small muted">${esc(tt('Активные — аккаунты, у которых за период есть хотя бы одно из действий:', 'Active — accounts with at least one of these actions in the period:'))} ${esc(d.activeIncludes.map((x) => tt(x.ru, x.en)).join('; '))}.</p>
    <section class="st-chart card-ui flat">
      <div class="st-chart-head"><h2>${esc(tt('По дням', 'By day'))}</h2>
        <label class="small">${esc(tt('Показатель', 'Metric'))} <select id="st-metric">${chartKeys.map(([k, ru, en]) => `<option value="${k}" ${k === metric ? 'selected' : ''}>${esc(tt(ru, en))}</option>`).join('')}</select></label></div>
      ${d.days.length > 1 ? stChart(d.days, chartVals, chartLbl) : `<p class="small muted">${esc(tt('График по дням — для периода от двух дней.', 'The daily chart needs a period of two days or more.'))}</p>`}
      <details class="st-table"><summary>${esc(tt('Таблица по дням', 'Table by day'))}</summary>
        <div class="table-wrap"><table><thead><tr><th scope="col">${esc(tt('День', 'Day'))}</th>${chartKeys.map(([, ru, en]) => `<th scope="col">${esc(tt(ru, en))}</th>`).join('')}</tr></thead>
        <tbody>${d.days.map((day, i) => `<tr><th scope="row">${esc(stDay(day, { day: 'numeric', month: 'short', year: 'numeric' }))}</th>${chartKeys.map(([k]) => `<td>${stNum(H[k].byDay[i])}</td>`).join('')}</tr>`).join('')}
        <tr class="st-sum"><th scope="row">${esc(tt('Итого', 'Total'))}</th>${chartKeys.map(([k]) => `<td>${stNum(H[k].total)}</td>`).join('')}</tr></tbody></table></div></details>
    </section>
    <div class="st-blocks">
      ${block('Участники', 'Members', [row('Новые', 'New', S.people.newUsers), row('Активные', 'Active', S.people.active), row('Всего сейчас', 'Total now', S.people.total)])}
      ${block('Иллюстрации и карты', 'Illustrations & cards', [row('Поданы', 'Submitted', S.works.submitted), row('Поданы повторно', 'Resubmitted', S.works.resubmitted), row('Возвращены на доработку', 'Returned for changes', S.works.returned), row('Отклонены', 'Rejected', S.works.rejected), row('Опубликованы в галерее', 'Published to the gallery', S.works.published)],
        tt('Публикация — по дате появления карты в галерее; одобрение куратора и правка карты не считаются.', 'Publication is counted by the date the card appeared in the gallery; curator approval and edits are not counted.'))}
      ${block('Встречи', 'Meetings', [row('Опубликованы', 'Published', M.published), row('— живые', '— in person', M.publishedLive), row('— онлайн', '— online', M.publishedOnline), row('Запущены', 'Launched', M.launches),
        ...fmtSplit(M.launchFormat, '— запуски по формату', '— launches by format', [['live', '— запуски живых', '— in-person launches'], ['online', '— запуски онлайн', '— online launches']]),
        ...fmtSplit(M.launchMethod, '— запуски по способу', '— launches by method', [['from_meeting', '— из встречи', '— from a meeting'], ['from_collection', '— из подборки', '— from a collection']]),
        row('Участников подключилось', 'Participants joined', M.joined)])}
      ${block('Общение', 'Communication', [row('Сообщений', 'Messages', S.talk.messages, `${stNum(S.talk.senders)} ${tt('авторов', 'senders')}`), row('— в чатах', '— in chats', S.talk.chat, `${stNum(S.talk.chatSenders)} ${tt('авт.', 'snd.')}`), row('— в обсуждениях карт', '— card discussions', S.talk.comments, `${stNum(S.talk.commentSenders)} ${tt('авт.', 'snd.')}`), row('— в переписке с администрацией', '— with the administration', S.talk.dm, `${stNum(S.talk.dmSenders)} ${tt('авт.', 'snd.')}`)])}
      ${block('Истории', 'Stories', [row('Историй', 'Stories', S.stories.stories), row('Авторов', 'Authors', S.stories.authors)])}
      ${block('Игры и обмены', 'Games & exchanges', [row('Одиночные игры начаты', 'Solo games started', G.soloStarted), row('Одиночные игры завершены', 'Solo games finished', G.soloFinished, tt('нет завершения', 'no end point')), row('Игры компанией начаты', 'Group games started', G.groupStarted), row('Игры компанией завершены', 'Group games finished', G.groupFinished),
        row('Вопросы другу отправлены', 'Questions sent to friends', G.questionsSent), row('Обмены с ответом', 'Exchanges answered', G.exchangesAnswered), row('Ответы в групповых обменах', 'Group exchange answers', G.groupAnswers)],
        `${tt('Игры считаются с', 'Games are counted since')} ${sinceTxt}${G.soloStarted == null ? tt(' — за выбранные дни данных нет.', ' — no data for the selected days.') : G.partial ? tt(' — период начинается раньше, часть дней без данных.', ' — the period starts earlier, some days have no data.') : '.'} ${tt('«Отправлено» — отправитель поделился ссылкой или скопировал её; отменённое меню не считается.', '“Sent” means the sender shared or copied the link; a cancelled share sheet is not counted.')}`)}
      ${block('Подборки', 'Collections', [row('Личные', 'Personal', S.collections.personal), row('Для встреч', 'For meetings', S.collections.meeting), row('Использованы в запусках', 'Used in launches', S.collections.usedInLaunches)])}
      ${block('Заявки и отзывы', 'Requests & feedback', [row('Онлайн-занятия', 'Online workshops', S.requests.workshops), row('Печатные колоды', 'Printed decks', S.requests.print), row('Отзывы о проекте', 'Project feedback', S.requests.feedbackProject), row('Отзывы о встречах', 'Meeting feedback', S.requests.feedbackMeeting)])}
    </div>
    <section class="st-attn"><h2>${esc(tt('Требует внимания сейчас', 'Needs attention now'))}</h2><p class="small muted">${esc(tt('Текущие очереди — не зависят от выбранного периода.', 'Current queues — independent of the selected period.'))}</p>
      <div class="list adm-rows">${att.map(([n, href, ru, en]) => `<a class="item" href="${u(href)}"><span class="adm-count">${stNum(n)}</span><span class="body"><b>${esc(tt(ru, en))}</b></span></a>`).join('')}
      <div class="item"><span class="adm-count">—</span><span class="body"><b>${esc(tt('Непросмотренные отзывы', 'Unseen feedback'))}</b><span class="small muted">${esc(tt('У отзывов нет отметки «просмотрено» — посчитать нельзя.', 'Feedback has no “seen” mark, so this cannot be counted.'))}</span></span></div></div>
    </section>`;
  sec.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => go({ p: b.dataset.p === 'today' ? null : b.dataset.p, from: null, to: null })));
  const f = sec.querySelector('#st-dates');
  if (f) f.addEventListener('submit', (e) => { e.preventDefault(); const a = f.from.value; const b = f.to.value; if (okDay(a) && okDay(b)) go({ p: 'custom', from: a, to: b }); });
  sec.querySelector('#st-metric').addEventListener('change', (e) => go({ m: e.target.value }));
}
