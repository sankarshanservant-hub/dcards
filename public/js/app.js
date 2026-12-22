import { lang, setLang } from './i18n.js';
import { esc, tt, u, shareLink, api, BASE, actNote, flushNote, dropNote, errorText, storage, APP_TITLE, pageTitle } from './util.js';
import { isViewerOpen, handleViewerPopState, closeViewer } from './viewer.js';
import { session, hasRole, ic, rolesText, refreshSession, skipSiteAutoLogin, route, sessionReady } from './ui.js';
import { rolePath, roleLink } from './roles.js';
import * as pub from './views/public.js';
import * as tool from './views/meeting-tool.js';
import * as notif from './views/notify.js';
import { openInstall, canOfferInstall } from './install.js';
import * as livePanel from './views/live-panel.js';
import * as grp from './views/group.js';
import * as onl from './views/online.js';
import { syncPush } from './push.js';
import * as meet from './views/meetings.js';
import * as acc from './views/account.js';
import * as artist from './views/artist.js';
import * as cur from './views/curator.js';
import * as fac from './views/facilitator.js';
import * as coll from './views/fac-collections.js';
import * as team from './views/team.js';
import * as adm from './views/admin.js';
import * as xch from './views/exchange.js';
import * as personal from './personal.js';
import * as pc from './views/postcard.js';
import * as solo from './views/solo.js';
import * as msgs from './views/messages.js';
import * as ws from './views/workshops.js';
import * as stv from './views/stories.js';
import * as cst from './views/curator-stories.js';
import * as sfb from './views/site-feedback.js';
import * as prq from './views/print-request.js';
import * as ag from './views/author-guide.js';
import { inviteCurator } from './views/invite.js';

const main = document.getElementById('app');
let renderToken = 0;
let renderedPath = null;
let renderedSearch = '';
// Экраны, которые строятся по параметрам адреса (выбор игры в каталоге: /group?f=…, /group/online?g=…): «Назад» и «Вперёд»
// браузера меняют только параметры — экран перерисовывается по адресу (аудит 09.12.2026). Другие экраны с параметрами
// (вкладки встреч и т. п.) обрабатывают «Назад» сами.
// 12.12.2026 (UX-аудит, п. 1): так же — «Мои подборки» (?c= — подборка или «Избранное») и «Мои образы» (?i= — образ): верхняя
// стрелка «Назад» возвращает по истории на тот же путь без параметра, и экран раньше оставался прежним.
const SEARCH_DRIVEN = /^\/(group(\/online)?|me\/collections|me\/images)\/?$/;
// параметр просмотра карты (?card=) ставит и снимает сам просмотр — экран под ним не перерисовываем
const viewSearch = (s) => { const q = new URLSearchParams(s); q.delete('card'); const t = q.toString(); return t ? '?' + t : ''; };

// ---------- маршруты ----------
const routes = [
  [/^\/$/, pub.home],
  [/^\/library\/?$/, pub.library],
  [/^\/x\/([A-Za-z0-9_-]{16,40})\/?$/, xch.page],
  [/^\/play\/?$/, (ctx) => xch.playPage(ctx, null)],
  [/^\/x\/([A-Za-z0-9_-]{16,40})\/story\/?$/, xch.storyPage],
  [/^\/postcard\/?$/, (ctx) => pc.postcard(ctx, null)],
  [/^\/postcard\/(DC-\d{4,6})\/?$/, pc.postcard],
  [/^\/me\/postcards\/?$/, pc.myPostcards],
  [/^\/pc\/([A-Za-z0-9_-]{22,40})\/?$/, pc.received], // полученная открытка (26.11.2026)
  [/^\/me\/images\/?$/, solo.myImages],
  [/^\/play\/(DC-\d{4,6})\/?$/, xch.playPage],
  [/^\/bell\/?$/, xch.bellPage],
  [/^\/me\/exchanges\/?$/, xch.myExchanges],
  [/^\/me\/collections\/?$/, xch.myCollections],
  [/^\/cards\/(DC-\d{4,6})\/?$/, pub.cardPage],
  [/^\/start\/?$/, pub.start],
  [/^\/join\/?$/, (ctx) => ctx.navigate('/start#join', { replace: true })],
  [/^\/facilitator\/about\/?$/, pub.facilitatorAbout],
  [/^\/facilitator\/with-app\/?$/, pub.facilitatorWithApp],
  [/^\/curator\/apply\/?$/, pub.curatorApply],
  [/^\/invite\/curator\/?$/, inviteCurator],
  [/^\/demo\/?$/, acc.demoRoles],
  [/^\/terms\/authors\/?$/, pub.termsAuthors],
  [/^\/terms\/authors\/(\d+)\/?$/, pub.termsAuthors],
  [/^\/terms\/?$/, pub.terms],
  [/^\/s\/([a-z0-9]{4,32})\/?$/, tool.collection],
  [/^\/meetings\/?$/, meet.search],
  [/^\/meetings\/([^/]+)\/?$/, meet.search],
  [/^\/meetings\/([^/]+)\/([^/]+)\/?$/, meet.search],
  [/^\/m\/(\d+)\/?$/, meet.datePage],
  [/^\/r\/([A-Za-z0-9_-]{10,})\/?$/, meet.registration],
  [/^\/rc\/([A-Za-z0-9_-]{20,64})\/?$/, meet.confirmRegistration],
  [/^\/login\/?$/, acc.login],
  [/^\/me\/?$/, acc.profile],
  [/^\/artist\/?$/, artist.cabinet],
  [/^\/artist\/about\/?$/, artist.about],
  [/^\/artist\/reasons\/?$/, (ctx) => ctx.navigate('/artist/guide/criteria' + location.hash, { replace: true })], // справочник причин перенесён в список выбора (11.12.2026)
  [/^\/artist\/criteria\/?$/, ag.criteria],
  [/^\/artist\/guide\/criteria\/?$/, ag.criteriaPart],
  [/^\/artist\/guide\/?$/, ag.guide],
  [/^\/artist\/submit\/?$/, artist.submit],
  [/^\/artist\/works\/(\d+)\/?$/, artist.work],
  [/^\/curator\/?$/, cur.queue],
  [/^\/curator\/works\/(\d+)\/?$/, cur.review],
  [/^\/facilitator\/?$/, fac.cabinet],
  [/^\/facilitator\/changes\/?$/, fac.changes],
  [/^\/facilitator\/apply\/?$/, fac.apply],
  [/^\/facilitator\/quiz\/?$/, fac.quiz],
  [/^\/facilitator\/collections\/?$/, coll.list],
  [/^\/facilitator\/meetings\/?$/, fac.meetingsList],
  [/^\/facilitator\/c\/(\d+)\/?$/, coll.editor],
  [/^\/facilitator\/live\/(\d+)\/?$/, livePanel.panel],
  [/^\/facilitator\/m\/new\/?$/, fac.meetingEditor],
  [/^\/facilitator\/m\/(\d+)\/?$/, fac.meetingEditor],
  [/^\/group\/?$/, grp.choose],
  [/^\/group\/online\/?$/, onl.choose],
  [/^\/group\/solo\/?$/, solo.hub],
  [/^\/group\/solo\/story\/?$/, grp.solo],
  [/^\/group\/solo\/connect\/?$/, solo.connect],
  [/^\/group\/solo\/eagle\/?$/, solo.eagle],
  [/^\/e\/([A-Za-z0-9_-]{22,40})\/?$/, solo.eagleX],
  [/^\/group\/solo\/imagine\/?$/, solo.imagine],
  [/^\/feedback\/?$/, sfb.list],
  [/^\/feedback\/new\/?$/, (ctx) => sfb.page(ctx, null)],
  [/^\/feedback\/m\/(\d{1,9})\/?$/, (ctx, id) => sfb.page(ctx, Number(id))],
  [/^\/about\/?$/, pub.about],
  [/^\/about\/flow\/?$/, pub.aboutFlow],
  [/^\/games\/?$/, pub.games],
  [/^\/g\/([A-Za-z0-9]{4,8})\/?$/, grp.room],
  [/^\/chats\/?$/, team.rooms],
  [/^\/chat\/?$/, (ctx) => ctx.navigate('/team/general', { replace: true })], // короткая ссылка для участников Zoom
  [/^\/me\/notifications\/?$/, notif.settings],
  [/^\/team\/(general|curators|facilitators)\/?$/, team.chat],
  [/^\/team\/general\/announcements\/?$/, team.announcements],
  [/^\/team\/general\/announcements\/([1-9]\d{0,15})\/?$/, team.announcement],
  [/^\/print\/?$/, team.print],
  [/^\/print-request\/?$/, prq.page],
  [/^\/print-requests\/?$/, prq.staffPage],
  [/^\/admin\/?$/, adm.overview],
  [/^\/admin\/cards\/new\/?$/, adm.cardNew],
  [/^\/admin\/(stats|users|curators|works|applications|meetings|cards|comments|criteria|guide|letters|terms|removals|messages|workshops|decks|settings|reviews|feedback|announcements)\/?$/, adm.section],
  [/^\/admin\/messages\/(\d+)\/?$/, (ctx, id) => adm.section(ctx, 'messages', id)],
  [/^\/me\/messages\/?$/, msgs.mine],
  [/^\/workshops\/?$/, ws.page],
  [/^\/stories\/?$/, stv.page],
  [/^\/stories\/(DC-\d{4,6})\/?$/, stv.card],
  [/^\/curator\/stories\/?$/, cst.page],
];

const appPath = () => location.pathname.slice(BASE.length) || '/';
// первое посещение этого браузера сразу по ссылке в обмен — гостевой вариант подвала на страницах обмена
if (!storage.get('dc_seen')) { if (/^\/x\//.test(appPath())) storage.set('dc_via_invite', '1'); storage.set('dc_seen', '1'); }

// Вверху внутренних страниц (19.11.2026) — слева домик (всегда на главную) и рядом стрелка «Назад», когда в приложении
// есть предыдущий экран: она возвращает туда, откуда пришли, с прежней прокруткой. Без текста — с доступными названиями.
// Если пришли извне, «Назад» ведёт к родительскому экрану (К играм, К чатам…), если он есть. Главная и встреча — без полосы.
const depth = () => (history.state && history.state.depth) || 0;
const PARENTS = [
  [/^\/g\//, '/games', 'К играм', 'To games'],
  [/^\/e\//, '/games', 'К играм', 'To games'],
  [/^\/group\/solo\/./, '/group/solo', 'Играть одному', 'Play solo'],
  [/^\/group\/solo\/?$/, '/games', 'К играм', 'To games'],
  [/^\/group\/?$/, '/games', 'К играм', 'To games'],
  [/^\/group\/online\/?$/, '/games', 'К играм', 'To games'],
  [/^\/team\/general\/announcements\/./, '/team/general/announcements', 'Объявления', 'Announcements'],
  [/^\/team\/general\/announcements/, '/team/general', 'Общий чат', 'General chat'],
  [/^\/team\//, '/chats', 'К чатам', 'To chats'],
  [/^\/me\/notifications/, '/me', 'Профиль', 'Profile'],
  [/^\/me\/postcards/, '/me/collections', 'Сохранённое', 'Saved'],
  [/^\/me\/images/, '/me/collections', 'Сохранённое', 'Saved'],
  [/^\/me\/(exchanges|collections)/, '/me', 'Профиль', 'Profile'],
  [/^\/cards\//, '/library', 'Галерея', 'Gallery'],
  [/^\/m\/\d/, '/meetings', 'Ко встречам', 'To meetings'],
  [/^\/feedback\/new/, '/feedback', 'Отзывы', 'Feedback'],
  [/^\/admin\/messages\/\d/, '/admin/messages', 'Сообщения', 'Messages'],
  [/^\/admin\/cards\/new/, '/admin/cards', 'Карты и статистика', 'Cards & statistics'],
  [/^\/admin\/./, '/admin', 'Кабинет администратора', 'Admin space'],
  [/^\/admin\/?$/, '/me', 'Профиль', 'Profile'],
  [/^\/me\/messages/, '/me', 'Профиль', 'Profile'],
  [/^\/workshops/, '/artist/about', 'Для авторов', 'For authors'],
  [/^\/stories\/DC-/, '/stories', 'Карты с историями', 'Cards with stories'],
  [/^\/curator\/stories/, '/curator', 'Кабинет куратора', 'Curator space'],
  [/^\/artist\/criteria/, '/artist/about', 'Для авторов', 'For authors'],
  [/^\/artist\/guide\/criteria/, '/artist/guide', 'Полный гайд', 'Full guide'],
  [/^\/artist\/guide/, '/artist/about', 'Для авторов', 'For authors'],
  [/^\/facilitator\/apply/, '/facilitator/about', 'Провести встречу', 'Host a meeting'],
  [/^\/facilitator\/with-app/, '/facilitator/about', 'Провести встречу', 'Host a meeting'],
  [/^\/facilitator\/c\/\d/, '/facilitator/collections', 'Подборки для встреч', 'Selections for meetings'],
  [/^\/facilitator\/(changes|meetings)/, '/facilitator', 'Кабинет фасилитатора', 'Facilitator space'],
];
// Панель «домик / Назад» живёт рядом с <main>, а не внутри (23.11.2026): страницы игр перерисовывают свою область целиком,
// и прежняя панель внутри исчезала после первого же действия («Запомнил», «Проверить») — выхода не было видно.
const backBar = (() => { const el = document.createElement('div'); el.id = 'backbar'; main.parentNode.insertBefore(el, main); return el; })();
function addBackLink(path, ctx) {
  backBar.innerHTML = '';
  if (!ctx.alive() || path === '/' || document.body.classList.contains('live-mode') || main.querySelector('[data-back], [data-home], [data-local]')) return;
  // Единая стрелка «Назад» (26.11.2026): своя ссылка страницы «← …» наверху заменяется стандартной стрелкой без подписи
  // (подпись остаётся для экранного диктора) и ведёт туда же; при переходе внутри приложения — шаг назад по истории.
  // 12.12.2026: страница может сама назвать, куда ведёт «Назад», — ctx.back = { href, label } (без текстовой ссылки
  // «← …» на странице: при перерисовке своей области она появлялась снова рядом со стрелкой).
  const decl = ctx.back && ctx.back.href ? ctx.back : null;
  const ownEl = decl ? null : [...main.querySelectorAll('a, button')].slice(0, 4).find((x) => x.tagName === 'A' && x.textContent.trim().startsWith('←'));
  const par = PARENTS.find(([re]) => re.test(path));
  let back = '';
  if (decl || ownEl) {
    const label = decl ? decl.label || tt('Назад', 'Back') : ownEl.textContent.trim().replace(/^←\s*/, '') || tt('Назад', 'Back');
    back = `<a class="nav-ic" ${depth() > 0 ? 'data-back' : 'data-local'} href="${esc(decl ? decl.href : ownEl.getAttribute('href'))}" aria-label="${esc(label)}">${ic.arrowLeft}</a>`;
    if (ownEl) {
      const host = ownEl.parentElement; ownEl.remove();
      if (host && host !== main && !host.textContent.trim() && !host.querySelector('img, button, input')) host.remove();
    }
  } else if (depth() > 0) back = `<a class="nav-ic" data-back href="${u(par ? par[1] : '/')}" aria-label="${esc(tt('Назад', 'Back'))}">${ic.arrowLeft}</a>`;
  else if (par) back = `<a class="nav-ic" data-local href="${u(par[1])}" aria-label="${esc(tt(par[2], par[3]))}">${ic.arrowLeft}</a>`;
  // «Назад» ведёт туда же, куда домик (на главную), — оставляем только «Назад» (22.11.2026)
  // В кабинете администратора и на «Печатных колодах» (14.12.2026) домик виден всегда, рядом со стрелкой (15.12.2026): кабинет глубокий, «на главную» — отдельно от «назад»
  const backHome = !/^\/(admin|print-request)(\/|$)/.test(path) && back && (back.includes('data-back') ? prevPath === '/' : par && par[1] === '/');
  const home = backHome ? '' : `<a class="nav-ic" data-home href="${u('/')}" aria-label="${esc(tt('На главную', 'Home'))}" title="${esc(tt('На главную', 'Home'))}">${ic.home}</a>`;
  backBar.innerHTML = `<div class="wrap back-bar">${home}${back}</div>`;
}
backBar.addEventListener('click', (e) => {
  const a = e.target.closest('[data-back]');
  if (a && depth() > 0) { e.preventDefault(); e.stopPropagation(); history.back(); }
}, true);

let prevPath = null; let curPath = null;
// Обработчики, которые страница вешает на общий <main> (ctx.main.addEventListener), живут только до следующей отрисовки
// (23.11.2026): раньше они копились — например, «Запомнил» на новой карте «Глаз-алмаза» срабатывал и в обработчике прошлого
// обмена и перерисовывал экран старым заданием. Постоянные обработчики приложения добавлены выше, до этой обёртки.
let routeAbort = new AbortController();
const baseAdd = EventTarget.prototype.addEventListener;
main.addEventListener = function (type, fn, opts) {
  const o = typeof opts === 'object' && opts ? { ...opts } : { capture: !!opts };
  if (!o.signal) o.signal = routeAbort.signal;
  return baseAdd.call(this, type, fn, o);
};
// Заголовок вкладки — по первому заголовку экрана (pageTitle в util.js). Страницу по ссылке (обмен, открытка, карта) сервер
// отдаёт со своим заголовком для превью: если у экрана заголовка нет, на этом адресе он остаётся.
const served = { path: location.pathname, title: document.title };
function setTitle() {
  const h = main.querySelector('h1');
  const t = pageTitle(h ? h.textContent : '');
  document.title = t === APP_TITLE && location.pathname === served.path ? served.title : t;
}
async function render() {
  routeAbort.abort(); routeAbort = new AbortController(); backBar.innerHTML = '';
  const token = ++renderToken; route.token = token;
  if (appPath() !== curPath) { if (curPath !== null) document.title = APP_TITLE; prevPath = curPath; curPath = appPath(); } // новый экран — прежний заголовок вкладки не остаётся
  renderedPath = location.pathname; renderedSearch = location.search;
  document.body.classList.remove('has-choice-bar');
  renderChrome();
  const path = appPath();
  const ctx = {
    // rerender несёт номер своей отрисовки: ошибка загрузки ушедшей страницы не затирает новую (failed в ui.js)
    main, token, alive: () => token === renderToken, rerender: Object.assign(() => render(), { rt: token }), navigate,
    query: new URL(location.href).searchParams,
  };
  for (const [re, view] of routes) {
    const m = path.match(re);
    if (m) {
      try { await view(ctx, ...m.slice(1).map(decodeURIComponent)); addBackLink(path, ctx); if (ctx.alive()) setTitle(); if (ctx.alive()) flushNote(); if (location.hash && ctx.alive()) { let id = ''; try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* неверная кодировка в адресе — без прокрутки */ } const t = id && document.getElementById(id); if (t) t.scrollIntoView({ block: 'start' }); } } catch (e) { console.error(e); if (ctx.alive()) main.innerHTML = `<div class="wrap page"><p class="error-box">${esc(errorText(e))}</p></div>`; }
      return;
    }
  }
  main.innerHTML = `<div class="wrap page narrow"><h1>${esc(tt('Страница не найдена', 'Page not found'))}</h1><p><a href="${u('/')}">Dialogue Cards</a></p></div>`;
  setTitle();
}

export function navigate(path, { replace = false } = {}) {
  const url = path.startsWith('http') ? path : u(path);
  if (!replace) try { history.replaceState({ ...(history.state || {}), scroll: window.scrollY }, ''); } catch { /* */ } // «Назад» вернёт на это место
  if (replace) history.replaceState({ depth: depth() }, '', url); else history.pushState({ depth: depth() + 1 }, '', url);
  render();
  window.scrollTo(0, 0);
}
window.dcNavigate = navigate;
// нажатие на push-уведомление при открытом приложении: service worker присылает адрес — переходим внутри приложения
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
  const d = e.data || {}; if (d.type !== 'dc-open' || !d.url) return;
  try {
    const t = new URL(d.url, location.href); const root = location.origin + u('');
    if (t.origin === location.origin && (t.href + '/').startsWith(root + '/')) navigate(t.pathname.slice(u('').length) + t.search + t.hash || '/');
    else location.href = t.href;
  } catch { /* */ }
});

// Переход по роли (15.12.2026): адрес — в момент нажатия; пока проверка входа не завершилась — ждём её
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-role-go]');
  if (e.defaultPrevented || !a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  closeMenu(); dropNote();
  const act = a.dataset.roleGo;
  (session.loaded ? Promise.resolve() : sessionReady).then(() => navigate(rolePath(act, { here: appPath() })));
});
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (e.defaultPrevented || !a || a.target || a.hasAttribute('download') || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith(BASE + '/') && url.pathname !== BASE) return;
  const p = url.pathname.slice(BASE.length);
  if (p.startsWith('/api/') || p.startsWith('/media/')) return;
  e.preventDefault();
  closeMenu(); dropNote();
  if (url.pathname === location.pathname && url.search === location.search && url.hash) { location.hash = url.hash; return; }
  navigate(p + url.search + url.hash);
});
window.addEventListener('popstate', () => {
  handleViewerPopState(); dropNote();
  if (location.pathname !== renderedPath || (viewSearch(location.search) !== viewSearch(renderedSearch) && SEARCH_DRIVEN.test(appPath()))) {
    const sy = history.state && history.state.scroll;
    render().then(() => { if (typeof sy === 'number') requestAnimationFrame(() => window.scrollTo(0, sy)); });
  }
});

// ---------- шапка, меню, подвал ----------
// Одна первая буква отображаемого имени: пробелы, скобки и знаки пропускаются («G(» → «G»). Нет имени — значок профиля.
function initial(name) { const m = String(name || '').match(/[\p{L}\p{N}]/u); return m ? m[0].toLocaleUpperCase() : ''; }
const avatar = (name) => initial(name) || ic.user;

// Непрочитанные в «Общении» (без push: считаются на сервере по последнему прочитанному сообщению).
let unreadAt = 0;
export async function refreshUnread(force = false) {
  const draw = () => document.querySelectorAll('[data-unread]').forEach((b) => { b.hidden = !session.unread; b.textContent = session.unread > 99 ? '99+' : String(session.unread || ''); b.setAttribute('aria-label', tt(`непрочитанных: ${session.unread}`, `unread: ${session.unread}`)); });
  if (!session.user) { session.unread = 0; draw(); return; }
  draw();
  if (!force && Date.now() - unreadAt < 30000) return;
  if (navigator.onLine === false) return;
  unreadAt = Date.now();
  try { const d = await api('/api/chats'); session.unread = d.rooms.reduce((n, r) => n + (r.unread || 0), 0); session.dmUnread = (d.direct && d.direct.unread) || 0; session.adminAttention = (d.direct && d.direct.adminThreads) || 0; } catch { /* без счётчика */ }
  draw();
}
window.dcRefreshUnread = refreshUnread;

// ---------- колокольчик: отметка непрочитанного; обновление приложения ----------
let bellAt = 0; let loadedBuild = null; session.bellUnread = 0; session.update = false;
export async function refreshBell(force = false) {
  const bl = document.getElementById('bell'); const dot = bl && bl.querySelector('.bell-dot');
  const draw = () => { if (!dot) return; const n = session.bellUnread + (session.update ? 1 : 0); dot.hidden = !n; dot.textContent = n > 9 ? '9+' : String(n || '');
    bl.setAttribute('aria-label', n ? tt(`Уведомления, непрочитанных: ${n}`, `Notifications, unread: ${n}`) : tt('Уведомления', 'Notifications')); };
  draw();
  if (!force && Date.now() - bellAt < 20000) return;
  if (navigator.onLine === false) return; // без сети не опрашиваем — иначе в консоли копятся ERR_INTERNET_DISCONNECTED
  bellAt = Date.now();
  try { session.bellUnread = (await api('/api/bell')).unread; } catch { /* без отметки */ }
  try { const v = await api('/api/version'); if (!loadedBuild) loadedBuild = v.build; else if (v.build !== loadedBuild) session.update = true; } catch { /* */ }
  draw();
}
window.dcRefreshBell = refreshBell;
setInterval(() => document.visibilityState === 'visible' && refreshBell(), 60000);
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refreshBell(true));
window.addEventListener('online', () => { refreshBell(true); refreshUnread(true); }); // сеть вернулась — обновляем сразу
// вход/выход в этой вкладке: данные гостя — в аккаунт (по согласию), после выхода — новый идентификатор браузера
window.addEventListener('dc-auth', async (e) => {
  if (e.detail.after) await personal.afterLogin(); else personal.afterLogout();
  refreshBell(true);
});

// сохранённое без входа только что перенесено в аккаунт — открытое «Личное» перерисовать
window.addEventListener('dc-personal', () => { if (/^\/me\//.test(appPath())) render(); });

function renderChrome() {
  const p = appPath();
  const link = (href, ru, en, on) => `<a href="${u(href)}" class="${on ? 'on' : ''}">${esc(tt(ru, en))}</a>`;
  document.getElementById('nav').innerHTML =
    link('/library', 'Карты', 'Cards', p.startsWith('/library') || p.startsWith('/cards'))
    + link('/games', 'Играть', 'Play', p.startsWith('/games') || p.startsWith('/group') || p.startsWith('/g/') || p.startsWith('/e/'))
    + link('/meetings', 'Встречи', 'Meetings', p.startsWith('/meetings') || p.startsWith('/m/'))
    + link('/start#join', 'Участвовать', 'Take part', p.startsWith('/start') || p.startsWith('/facilitator/about') || p.startsWith('/curator/apply'))
    + `<a href="${u('/chats')}" class="${p.startsWith('/chats') || p.startsWith('/team') ? 'on' : ''}">${esc(tt('Общение', 'Community'))}<span class="nav-badge" data-unread hidden></span></a>`;
  refreshUnread();
  const acct = document.getElementById('acct');
  // Одна круглая кнопка открывает полное меню — и с инициалом, и у гостя (там же «Войти»).
  acct.innerHTML = session.user
    ? `<button class="acct" type="button" data-menu aria-label="${esc(tt('Меню: ', 'Menu: ') + session.user.publicName)}" title="${esc(session.user.publicName)}"><span class="ava">${avatar(session.user.publicName)}</span></button>`
    // гость (05.12.2026): «Войти» сразу ведёт к форме email с возвратом сюда; меню — отдельная кнопка
    : `<a class="signin-btn" href="${u('/login')}" data-signin>${esc(tt('Войти', 'Sign in'))}</a><button class="acct guest" type="button" data-menu aria-label="${esc(tt('Меню', 'Menu'))}" title="${esc(tt('Меню', 'Menu'))}"><span class="ava">${ic.menu}</span></button>`;
  const si = acct.querySelector('[data-signin]'); if (si) si.href = u(loginHref());
  const bl = document.getElementById('bell');
  bl.setAttribute('aria-label', tt('Уведомления', 'Notifications')); bl.title = tt('Уведомления', 'Notifications');
  bl.classList.toggle('on', p.startsWith('/bell'));
  // логотип: доступное название — на текущем языке (в index.html — по-русски; 08.12.2026)
  const brand = document.querySelector('header.top .brand');
  if (brand) brand.setAttribute('aria-label', tt('D-Cards — на главную', 'D-Cards — home'));
  refreshBell();
  drawThemeBtn();
  const ls = document.getElementById('lang');
  ls.textContent = lang === 'ru' ? 'EN' : 'RU';
  ls.setAttribute('aria-label', lang === 'ru' ? 'Switch to English' : 'Переключить на русский');
  // гость, впервые пришедший по ссылке в обмен: «Мои обмены» и «О проекте» — внизу самой страницы обмена (26.11.2026),
  // в подвале их не повторяем, а «Найти встречу» в окнах обмена не показываем
  const guestX = !session.user && /^\/x\//.test(p) && storage.get('dc_via_invite') === '1';
  // на главной и в галерее (в том числе /library?card=…, ?play=…) приглашение участвовать уже есть на самой странице (05.12.2026)
  const noJoin = p === '/' || /^\/library\/?$/.test(p);
  document.getElementById('foot').innerHTML = `<span>© Dialogue Cards · Dialogue Flow</span>
    ${guestX || noJoin ? '' : `<a href="${u('/start')}">${esc(tt('Участвовать в проекте', 'Take part in the project'))}</a>`}
    ${session.config.demoMode ? `<span>${esc(tt('Прототип в демо-режиме', 'Prototype in demo mode'))}</span>` : ''}`;
  const pill = document.getElementById('demo-pill');
  const demoOn = session.config.demoMode && (session.showDemo || (session.user && session.user.isDemo));
  pill.hidden = !demoOn;
  if (demoOn) pill.textContent = `${tt('ДЕМО', 'DEMO')} · ${session.user ? rolesText(session.user.roles) : tt('гость', 'guest')}`;
}
// ---------- тема: две глобальные, переключатель в шапке ----------
const THEME_ICON = {
  light: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
};
const currentTheme = () => document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
function drawThemeBtn() {
  const b = document.getElementById('theme'); const next = currentTheme() === 'dark' ? 'light' : 'dark';
  const label = next === 'light' ? tt('Включить светлую тему', 'Switch to light theme') : tt('Включить тёмную тему', 'Switch to dark theme');
  b.innerHTML = THEME_ICON[next]; b.setAttribute('aria-label', label); b.title = label;
}
document.getElementById('theme').addEventListener('click', () => {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('dc_theme', next); } catch { /* без сохранения — тема до перезагрузки */ }
  const tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.setAttribute('content', next === 'light' ? '#f5f5f2' : '#060c1e');
  drawThemeBtn();
});
document.getElementById('lang').addEventListener('click', () => { setLang(lang === 'ru' ? 'en' : 'ru'); if (isViewerOpen()) closeViewer(); render(); });
document.getElementById('demo-pill').addEventListener('click', openMenu);
document.getElementById('acct').addEventListener('click', (e) => {
  if (e.target.closest('[data-menu]')) openMenu();
  const si = e.target.closest('[data-signin]'); if (si) si.href = u(loginHref()); // адрес возврата — на момент нажатия
});
/** Вход с возвратом к текущему экрану (без возврата на сам вход и на главную — туда и так ведёт вход без next). */
function loginHref() {
  const here = (location.pathname.slice(BASE.length) || '/') + location.search + location.hash;
  return here === '/' || here.startsWith('/login') ? '/login' : '/login?next=' + encodeURIComponent(here);
}

function mi(href, icon, ru, en, noteRu = '', noteEn = '', hl = false, badge = '') {
  // href вида 'role:illustrate' — действие по роли (roles.js)
  const at = href.startsWith('role:') ? roleLink(href.slice(5)) : `href="${u(href)}"`;
  return `<a class="mi ${hl ? 'hl' : ''}" ${at}><span class="ic">${icon}</span><span><b>${esc(tt(ru, en))}</b>${noteRu ? `<small>${esc(tt(noteRu, noteEn))}</small>` : ''}</span>${badge ? `<span class="badge">${esc(badge)}</span>` : ''}</a>`;
}
// «Поделиться приложением» (22.11.2026): публичный адрес главной, без параметров текущего экрана и личных обменов.
// Закрытие системного меню ничего не меняет — человек остаётся на своём экране.
async function shareApp() {
  const url = shareLink('/');
  // без повторов названия: адрес и превью уже показывают «Dialogue Cards» (23.11.2026)
  const text = tt('Повод для интересного разговора', 'A reason for an interesting conversation');
  if (navigator.share) { try { await navigator.share({ text, url }); } catch { /* отмена */ } return; }
  try { await navigator.clipboard.writeText(url); actNote(tt('Ссылка скопирована', 'Link copied')); }
  catch { prompt(tt('Скопируйте ссылку:', 'Copy the link:'), url); }
}
function openMenu() {
  const opener = document.activeElement;
  closeMenu();
  const s = session.user;
  const el = document.createElement('div');
  el.className = 'sheet-menu'; el.id = 'sheet-menu';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true');
  // Рабочие кабинеты — только те, что доступны этому человеку. Администратор входит через обычный вход; в демо его кнопка — на экране «Демо-роли».
  const cabinets = [];
  if (s) {
    // администратору — его кабинет первым (26.11.2026)
    if (s.roles.includes('admin')) cabinets.push(mi('/admin', ic.shield, 'Кабинет администратора', 'Admin space', '', '', true, session.adminAttention ? String(session.adminAttention) : ''));
    if (hasRole('artist')) cabinets.push(mi('/artist', ic.brush, 'Кабинет автора', 'Author space'));
    if (hasRole('facilitator')) cabinets.push(mi('/facilitator', ic.qr, 'Кабинет фасилитатора', 'Facilitator space'));
    if (hasRole('curator')) cabinets.push(mi('/curator', ic.check, 'Кабинет куратора', 'Curator space'));
    // ответственный за печатные колоды без кабинета куратора — вход в заявки здесь (у куратора — в его кабинете, у администратора — в своём)
    else if (s.roles.includes('print')) cabinets.push(mi('/print-requests', ic.print, 'Заявки на печатные колоды', 'Printed deck requests'));
  }
  const demoRoles = [['guest', 'Участник', 'Participant'], ['artist', 'Автор', 'Author'], ['curator', 'Куратор', 'Curator'], ['facilitator', 'Фасилитатор', 'Facilitator']];
  el.innerHTML = `<div class="panel" aria-label="${esc(tt('Меню', 'Menu'))}">
    <div class="head">
      ${s ? `<span class="ava">${avatar(s.publicName)}</span><div class="who"><b>${esc(s.publicName)}</b><span>${esc(rolesText(s.roles))}${s.isDemo ? ' · ' + esc(tt('демо', 'demo')) : ''}</span></div>`
        : `<div class="who"><b>Dialogue Cards</b><span>${esc(tt('Гость', 'Guest'))}</span></div>`}
      <button class="icon-btn" type="button" data-close aria-label="${esc(tt('Закрыть', 'Close'))}">${ic.close}</button>
    </div>
    ${mi('/library', ic.cards, 'Галерея карт', 'Card gallery')}
    ${mi('/games', ic.cube, 'Играть', 'Play')}
    ${mi('/stories', ic.book || ic.chats, 'Карты с историями', 'Cards with stories')}
    ${mi('/meetings', ic.calendar, 'Встречи Dialogue Flow', 'Dialogue Flow meetings')}
    ${mi('role:illustrate', ic.picPlus, 'Предложить иллюстрацию', 'Suggest an illustration')}
    ${mi('/print-request?from=menu', ic.print, 'Печатные колоды', 'Printed decks')}
    ${mi('/feedback', ic.chat, 'Отзывы', 'Feedback')}
    ${mi('/about', ic.people, 'О проекте', 'About the project')}
    ${s ? `<div class="sec">${esc(tt('Личное', 'Personal'))}</div>
      ${mi('/chats', ic.chats, 'Общение в чатах', 'Chats', '', '', false, session.unread ? String(session.unread) : '')}
      ${mi('/me/exchanges', ic.chats, 'Мои обмены', 'My exchanges')}
      ${mi('/me/collections', ic.cards, 'Сохранённое', 'Saved')}
      ${cabinets.length ? `<div class="sec">${esc(tt('Мои кабинеты', 'My spaces'))}</div>${cabinets.join('')}` : ''}
      <div class="sec">${esc(tt('Аккаунт', 'Account'))}</div>
      ${mi('/me', ic.user, 'Профиль', 'Profile')}
      ${mi('/me/notifications', ic.bell, 'Настройки уведомлений', 'Notification settings')}
      ${mi('/me/messages', ic.mail, 'Написать администрации', 'Contact the administration', '', '', false, session.dmUnread ? String(session.dmUnread) : '')}`
    : `<div class="sec">${esc(tt('Личное', 'Personal'))}</div>${mi('/me/exchanges', ic.chats, 'Мои обмены', 'My exchanges', 'в этом браузере', 'in this browser')}${mi('/me/collections', ic.cards, 'Сохранённое', 'Saved', 'в этом браузере', 'in this browser')}
      <div class="sec">${esc(tt('Вход', 'Sign in'))}</div>${mi(loginHref(), ic.user, 'Войти', 'Sign in', '', '', true)}${mi('/me/messages', ic.mail, 'Написать администрации', 'Contact the administration')}`}
    ${session.config.demoMode ? `<div class="demo-box">
      <p>${esc(tt('Демо-режим прототипа: войдите под тестовой ролью, чтобы пройти её путь. Права проверяются на сервере. Демо-данные помечены и не смешиваются с настоящими.', 'Prototype demo mode: sign in as a test role to walk through its path. Permissions are checked on the server. Demo data is labelled and kept apart from real data.'))}</p>
      <div class="chips">${demoRoles.map(([k, ru, en]) => `<button class="chip" type="button" data-demo="${k}">${esc(tt(ru, en))}</button>`).join('')}</div>
      <a class="small" href="${u('/demo')}">${esc(tt('Все демо-роли', 'All demo roles'))}</a>
    </div>` : ''}
    ${canOfferInstall() ? `<button class="mi mi-btn" type="button" data-install-app><span class="ic">${ic.phone}</span><span><b>${esc(tt('На экран телефона', 'On your phone’s screen'))}</b><small>${esc(tt('Своим значком, как приложение', 'With its own icon, like an app'))}</small></span></button>` : ''}
    <button class="mi mi-btn" type="button" data-share-app><span class="ic">${ic.share}</span><span><b>${esc(tt('Поделиться приложением', 'Share the app'))}</b></span></button>
    ${s ? `<button class="btn light sm" type="button" data-logout style="margin-top:14px">${esc(tt('Выйти', 'Sign out'))}</button>` : ''}
  </div>`;
  document.body.appendChild(el); document.body.classList.add('no-scroll');
  menuFeel(el);
  el.addEventListener('click', async (e) => {
    if (e.target === el || e.target.closest('[data-close]')) { closeMenu(); return; }
    const d = e.target.closest('[data-demo]');
    if (d) {
      try { await api('/api/demo/login', { method: 'POST', body: { as: d.dataset.demo } }); await refreshSession(); closeMenu(); actNote(tt('Вы вошли как: ', 'Signed in as: ') + session.user.publicName); navigate(homeFor()); }
      catch (err) { actNote(errorText(err), { error: true }); }
    }
    if (e.target.closest('[data-share-app]')) { shareApp(); return; }
    if (e.target.closest('[data-install-app]')) { closeMenu(); openInstall(); return; }
    if (e.target.closest('[data-logout]')) { skipSiteAutoLogin(); await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); await refreshSession(); closeMenu(); navigate('/'); refreshBell(); }
  });
  // Escape закрывает; Tab не уходит из меню на страницу под ним; после закрытия фокус возвращается к кнопке.
  const onKey = (e) => {
    if (e.key === 'Escape') { closeMenu(); return; }
    if (e.key !== 'Tab') return;
    const f = [...el.querySelectorAll('a[href], button:not([disabled])')]; if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  };
  document.addEventListener('keydown', onKey);
  el._off = () => document.removeEventListener('keydown', onKey);
  el._opener = opener;
  el.querySelector('[data-close]').focus();
}
// новое поведение (скилл apple-design, vendor/hk-feel; прежнее — html[data-feel="old"]): меню выезжает справа на пружине,
// затемнение идёт вместе с ним, смахивание вправо закрывает (бросок по скорости), уходит тем же путём вправо
function menuFeel(el) {
  const F = window.HKFeel;
  if (!F || !F.on() || F.reduced()) return;
  const panel = el.querySelector('.panel');
  let x = 0, anim = null, drag = null;
  const W = () => panel.getBoundingClientRect().width || 360;
  const paint = (v) => { x = v; panel.style.transform = `translate3d(${v.toFixed(1)}px,0,0)`; el.style.setProperty('--menu-a', String(Math.max(0, 1 - v / W()))); };
  const to = (target, vel, done) => { if (anim) anim.stop(); anim = F.spring({ from: x, to: target, velocity: vel || 0, response: vel ? 0.3 : 0.36, damping: 1, onUpdate: paint, onDone: () => { anim = null; if (done) done(); } }); };
  el.classList.add('menu-feel');
  paint(W()); to(0);
  panel.style.touchAction = 'pan-y';
  panel.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') return; drag = { x0: e.clientX, y0: e.clientY, base: x, on: false, h: [[e.clientX, e.timeStamp]] }; if (anim) { anim.stop(); anim = null; } });
  panel.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.on) { if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; } if (dx < 10) return; drag.on = true; drag.x0 = e.clientX; panel.setPointerCapture(e.pointerId); }
    const raw = drag.base + (e.clientX - drag.x0);
    paint(raw < 0 ? -F.rubber(-raw, W()) : raw);
    drag.h.push([e.clientX, e.timeStamp]); while (drag.h.length > 2 && e.timeStamp - drag.h[0][1] > 100) drag.h.shift();
  });
  const up = (e) => {
    const d = drag; drag = null; if (!d || !d.on) return;
    const h = d.h; let v = 0;
    if (h.length > 1 && e.timeStamp - h[h.length - 1][1] < 80 && h[h.length - 1][1] > h[0][1]) v = (h[h.length - 1][0] - h[0][0]) / (h[h.length - 1][1] - h[0][1]) * 1000;
    if (x + F.project(v) > W() * 0.4) closeMenu(v); else to(0, v);
  };
  panel.addEventListener('pointerup', up); panel.addEventListener('pointercancel', up);
  el._feelClose = (vel, done) => to(W(), vel, done);
}
function closeMenu(vel) {
  const el = document.getElementById('sheet-menu');
  if (el && el._feelClose && !el._closing && window.HKFeel && window.HKFeel.on()) {
    el._closing = true; el.style.pointerEvents = 'none'; el.removeAttribute('id');
    el._off && el._off(); document.body.classList.remove('no-scroll');
    el._feelClose(typeof vel === 'number' ? vel : 0, () => el.remove());
    const back = el._opener && document.contains(el._opener) ? el._opener : document.querySelector('#acct [data-menu]');
    if (back && getComputedStyle(back).display !== 'none') back.focus({ preventScroll: true });
    return;
  }
  if (el) {
    el._off && el._off(); el.remove(); document.body.classList.remove('no-scroll');
    const back = el._opener && document.contains(el._opener) ? el._opener : document.querySelector('#acct [data-menu]');
    if (back && getComputedStyle(back).display !== 'none') back.focus({ preventScroll: true });
  }
}
/** Куда вести после входа: в основной кабинет роли. */
export function homeFor() {
  if (hasRole('admin') && session.user.roles.includes('admin')) return '/admin';
  if (session.user?.roles.includes('curator')) return '/curator';
  if (session.user?.roles.includes('facilitator')) return '/facilitator';
  if (session.user?.roles.includes('artist')) return '/artist';
  return '/start';
}
window.dcHomeFor = homeFor;
function loadingMain() { if (!main.innerHTML.trim()) { main.innerHTML = `<div class="wrap page" data-loading><p class="muted">${esc(tt('Загрузка…', 'Loading…'))}</p></div>`; main.dataset.loadingSince = String(Date.now()); } }
window.dcRenderChrome = renderChrome;
window.dcRerender = () => { renderChrome(); render(); };

// Первый показ (аудит 28.11, п. 12): страница из ссылки не ждёт медленной проверки входа (вход аккаунтом портала,
// плохая сеть) — через 2,5 с показываем её гостю, а когда сессия придёт и окажется другой, перерисовываем.
(async () => {
  loadingMain();
  const done = refreshSession().then(() => true);
  const fast = await Promise.race([done, new Promise((r) => setTimeout(() => r(false), 2500))]);
  const shownAs = session.user ? session.user.id : null;
  render();
  // проверка входа не удалась (повторы при отказе сервера дольше 2,5 с) — перерисовать: «Не удалось проверить вход» и «Повторить»,
  // а не оставшееся гостевое «Нужно войти» (15.12.2026)
  if (!fast) done.then(() => { if ((session.user ? session.user.id : null) !== shownAs || session.loadFailed) render(); else renderChrome(); });
  done.then(() => { if (session.user) setTimeout(syncPush, 1500); });
})();
// Вкладка вернулась из фона, а страница так и не загрузилась (запрос застрял, вкладка была заморожена) — пробуем снова.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const t = (main.innerText || '').trim();
  if (!t || (main.querySelector('[data-loading]') && Date.now() - (Number(main.dataset.loadingSince) || 0) > 4000)) render();
});
