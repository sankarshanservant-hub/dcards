// Встречи Dialogue Flow для посетителя: ближайшие встречи с фильтрами, страница даты, запись без аккаунта, отмена.
import { ABOUT_FLOW } from '../content.js';
import { lang } from '../i18n.js';
import { esc, tt, u, api, errorText, fmtTz, actNote, ruPlural, timeInCity, durationText, morph } from '../util.js';
import { session, loading, failed, demoPill, ic, hasRole } from '../ui.js';
import { ownerBlockHtml, wireOwnerBlock } from './site-feedback.js';
import { meetingLauncher } from './live-panel.js';

export const LANG_NAMES = { ru: ['Русский', 'Russian'], en: ['Английский', 'English'], zh: ['Китайский', 'Chinese'], th: ['Тайский', 'Thai'], de: ['Немецкий', 'German'], fr: ['Французский', 'French'], es: ['Испанский', 'Spanish'], it: ['Итальянский', 'Italian'], uk: ['Украинский', 'Ukrainian'], kk: ['Казахский', 'Kazakh'], other: ['Другой', 'Other'] };
const CUR_SIGN = { RUB: '₽', USD: '$', EUR: '€', GBP: '£', INR: '₹', THB: 'THB', KZT: '₸', UAH: '₴', GEL: '₾', TRY: '₺', VND: '₫', JPY: '¥', CNY: '¥' };
const fmtNum = (n) => new Intl.NumberFormat(lang === 'en' ? 'en-GB' : 'ru-RU', { maximumFractionDigits: 2 }).format(n);
const money = (amount, cur) => { const s = CUR_SIGN[cur]; return s && s.length === 1 ? (cur === 'USD' || cur === 'GBP' ? `${s}${fmtNum(amount)}` : `${fmtNum(amount)} ${s}`) : `${fmtNum(amount)} ${cur}`; };
/** Цена участия: «500 ₽ за участника» / «Бесплатно»; у старой платной встречи без суммы — «Стоимость уточняется». */
export const priceText = (m) => (m.priceType !== 'paid' ? tt('Бесплатно', 'Free')
  : m.priceAmount && m.currency ? tt(`${money(m.priceAmount, m.currency)} за участника`, `${money(m.priceAmount, m.currency)} per person`)
    : tt('Стоимость уточняется', 'Price to be confirmed'));
/** «Осталось 2 места» / «Мест нет». */
export const seatsText = (left) => (left > 0 ? tt(`Осталось ${left} ${ruPlural(left, 'место', 'места', 'мест')}`, `${left} ${left === 1 ? 'seat' : 'seats'} left`) : tt('Мест нет', 'No seats left'));
export const langName = (code) => { const n = LANG_NAMES[code] || [code, code]; return lang === 'en' ? n[1] : n[0]; };
// Живые и онлайн-встречи (22.11.2026)
const isOnline = (m) => m && m.mode === 'online';
/** Где: живая — площадка и город; онлайн — «Онлайн · Zoom». */
export const whereText = (m) => (isOnline(m) ? tt('Онлайн', 'Online') + (m.platform ? ' · ' + m.platform : '') : [m.venue, m.city, m.country].filter(Boolean).join(', '));
const myTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const hm = (iso, tz) => fmtTz(iso, tz, { hour: '2-digit', minute: '2-digit' });
/** Время встречи по месту проведения: «18:30–20:00 по времени Чиангмая». */
// онлайн: время — в поясе участника, с пометкой; пояс встречи — рядом
const timeRange = (d, m) => {
  if (isOnline(m)) { const z = myTz(); const r = d.endsAt ? `${hm(d.startsAt, z)}–${hm(d.endsAt, z)}` : hm(d.startsAt, z); return tt(`${r} по вашему времени (${z})`, `${r} your time (${z})`); }
  return timeInCity(d.endsAt ? `${hm(d.startsAt, m.timezone)}–${hm(d.endsAt, m.timezone)}` : hm(d.startsAt, m.timezone), m.city);
};
/** Дата: у онлайн-встречи — по поясу участника. */
const dateIn = (d, m, opts) => fmtTz(d.startsAt, isOnline(m) ? myTz() : m.timezone, opts);
/** Время человека — только если его пояс отличается, менее заметно. */
const yourTime = (d, m) => (isOnline(m) ? (myTz() !== m.timezone ? tt(`По времени встречи: ${fmtTz(d.startsAt, m.timezone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} (${m.timezone})`, `Meeting time: ${fmtTz(d.startsAt, m.timezone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} (${m.timezone})`) : '') : myTz() !== m.timezone ? tt(`У вас в это время: ${fmtTz(d.startsAt, myTz(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`, `Your time: ${fmtTz(d.startsAt, myTz(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`) : '');
const mapLink = (m) => (m.lat != null && m.lng != null ? `https://www.openstreetmap.org/?mlat=${m.lat}&mlon=${m.lng}#map=17/${m.lat}/${m.lng}` : m.venue ? `https://www.openstreetmap.org/search?query=${encodeURIComponent([m.venue, m.city, m.country].filter(Boolean).join(', '))}` : '');

// Компактное превью: название; дата и время — отдельными строками; площадка и город; внизу язык и цена.
// Фасилитатор, адрес, описание и число мест — на странице события; закрытую запись видно сразу.
const row = (icon, text, cls = '') => `<div class="ev-line ${cls}"><span class="ev-ic">${icon}</span><span>${text}</span></div>`;
export function eventRow(d) {
  const m = d.meeting;
  const date = dateIn(d, m, { weekday: 'long', day: 'numeric', month: 'long' });
  const closed = d.open === false || !d.left;
  return `<a class="event ev" href="${u('/m/' + d.id)}">
    <b class="ev-title">${esc(m.title)} ${demoPill(m.isDemo)}</b>
    ${m.format === 'part' ? `<span class="ev-df">${esc(tt('В программе — Dialogue Flow', 'Dialogue Flow is part of the programme'))}</span>` : ''}
    ${row(ic.calendar, esc(date))}
    ${row(ic.clock, esc(timeRange(d, m)))}
    ${isOnline(m) ? row(ic.video || ic.globe, esc(whereText(m)), 'ev-online') : row(ic.pin, esc([m.venue, m.city].filter(Boolean).join(', ')))}
    ${m.facilitator ? row(ic.user || ic.people, esc(tt('Ведёт: ', 'Host: ') + m.facilitator)) : ''}
    <div class="ev-foot"><span>${esc(langName(m.language))}</span><span aria-hidden="true">·</span><span>${esc(priceText(m))}</span>${closed ? `<span class="pill red ev-closed">${esc(tt('Запись закрыта', 'Registration closed'))}</span>` : ''}</div>
  </a>`;
}

// «Найти встречу» (05.12.2026). Сверху вниз: заголовок (и «Создать встречу» у фасилитатора и администратора), короткое
// объяснение, «Как проходит Dialogue Flow?», вкладки «Все / Живые встречи / Онлайн», фильтры выбранного формата, список или
// содержательное пустое состояние, подписка на новые встречи, постоянное приглашение провести свою встречу.
//  • Фильтр по городу и подписка — разные действия: выбор города в фильтре ничего не подписывает; подписка начинается
//    с «Сообщить о новых встречах», город выбирается уже в ней (любой город справочника, даже без встреч).
//  • Вкладки и фильтры меняются внутри страницы: шапка, заголовок и вкладки остаются, обновляется только блок результатов
//    (адрес — через history; «Назад/Вперёд» и прямые ссылки работают; запоздавший ответ прошлой вкладки отбрасывается).
//  • Город фильтра помнится в этой вкладке браузера и не применяется к онлайн-встречам.
// Прежние адреса /meetings/Страна/Город открывают тот же фильтр.
const SUB_KEY = 'dc_msub_hint';
const PLACE_KEY = 'dc_meet_place';
/** Загрузка с одним тихим повтором: разовый сбой сети не показывает «Не удалось загрузить страницу». */
async function retryOnce(fn) { try { return await fn(); } catch (e) { if (e && e.status && e.status < 500 && e.status !== 408 && e.status !== 429) throw e; await new Promise((r) => setTimeout(r, 700)); return fn(); } }
const subText = (x) => (x.mode === 'online'
  ? tt(`Онлайн-встречи · ${x.language ? langName(x.language) : 'любой язык'}`, `Online meetings · ${x.language ? langName(x.language) : 'any language'}`)
  : tt(`Живые встречи · ${[x.city, x.country].filter(Boolean).join(', ')}${x.language ? ' · ' + langName(x.language) : ''}`, `Live meetings · ${[x.city, x.country].filter(Boolean).join(', ')}${x.language ? ' · ' + langName(x.language) : ''}`));
const ssGet = (k) => { try { return JSON.parse(sessionStorage.getItem(k) || 'null'); } catch { return null; } };
const ssSet = (k, v) => { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };
const langOpts = (sel, anyRu = 'Любой язык', anyEn = 'Any language') => `<option value="">${esc(tt(anyRu, anyEn))}</option>${Object.keys(LANG_NAMES).map((k) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(langName(k))}</option>`).join('')}`;

/** Поле города с подсказками из общего справочника (подсказки — под полем). onPick({ city, country }). */
function cityCombo(root, id, onPick, { label = tt('Город', 'City'), placeholder = tt('Начните вводить, например, Казань', 'Start typing, e.g. Lisbon') } = {}) {
  root.innerHTML = `<label class="field" for="${id}">${esc(label)}</label>
    <input id="${id}" type="text" maxlength="80" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="${id}-l" aria-autocomplete="list" placeholder="${esc(placeholder)}">
    <ul class="city-sugg" id="${id}-l" role="listbox" hidden></ul>`;
  const inp = root.querySelector('input'); const ul = root.querySelector('ul');
  let items = []; let active = -1; let timer = 0; let seq = 0;
  const close = () => { ul.hidden = true; ul.innerHTML = ''; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); active = -1; };
  const choose = (p) => { if (!p) return; close(); inp.value = ''; onPick({ city: p.city, country: p.country || '' }); };
  const draw = () => {
    ul.innerHTML = items.length ? items.map((p, i) => `<li role="option" id="${id}-${i}" aria-selected="${i === active}" class="${i === active ? 'on' : ''}" data-i="${i}"><b>${esc(p.city)}</b>${p.country ? `<span class="muted">, ${esc(p.country)}</span>` : ''}</li>`).join('')
      : `<li class="cs-none small muted" role="option" aria-disabled="true">${esc(tt('Такого города нет в справочнике. Проверьте написание.', 'No such city in the directory. Check the spelling.'))}</li>`;
    ul.hidden = false; inp.setAttribute('aria-expanded', 'true');
    if (active >= 0) inp.setAttribute('aria-activedescendant', `${id}-${active}`); else inp.removeAttribute('aria-activedescendant');
  };
  inp.addEventListener('input', () => {
    clearTimeout(timer); const v = inp.value.trim(); if (v.length < 2) { close(); return; }
    timer = setTimeout(async () => {
      const my = ++seq; let r = [];
      try { r = (await api('/api/places/search?suggest=1&q=' + encodeURIComponent(v))).places; } catch { r = []; }
      if (my !== seq || !inp.isConnected) return; items = r; active = -1; draw();
    }, 220);
  });
  inp.addEventListener('keydown', (e) => {
    if (ul.hidden || !items.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(items[active >= 0 ? active : 0]); }
    else if (e.key === 'Escape') close();
  });
  // выбор нажатием: pointerdown — чтобы поле не потеряло фокус раньше выбора
  ul.addEventListener('pointerdown', (e) => { const li = e.target.closest('[data-i]'); if (!li) return; e.preventDefault(); choose(items[Number(li.dataset.i)]); });
  return inp;
}

const ABOUT_STEPS = () => [
  tt('Фасилитатор знакомит участников с форматом.', 'The facilitator introduces the format.'),
  tt('Участники выбирают карты и общаются в парах. Карта помогает начать диалог, а дальше он продолжается в естественном потоке.', 'Participants choose cards and talk in pairs. The card helps start the dialogue, and then it carries on in a natural flow.'),
  tt('В конце участники по желанию делятся впечатлениями.', 'At the end, participants share their impressions if they wish.'),
];

export async function search(ctx, pathCountry, pathCity) {
  const q0 = ctx.query;
  const st = {
    mode: q0.get('mode') === 'online' ? 'online' : q0.get('mode') === 'live' ? 'live' : '',
    lang: q0.get('lang') && LANG_NAMES[q0.get('lang')] ? q0.get('lang') : '',
    city: '', country: '',
  };
  // город фильтра: из адреса (прежний /meetings/Страна/Город или ?city=), иначе — запомненный в этой вкладке
  const qc = q0.get('city'); const qco = q0.get('country');
  if (pathCity || qc) { st.city = String(pathCity || qc).slice(0, 80); st.country = String((pathCountry && pathCountry !== '-' ? pathCountry : qco) || '').slice(0, 80); }
  else if (!pathCountry) { const p = ssGet(PLACE_KEY); if (p && p.city) { st.city = p.city; st.country = p.country || ''; } }
  // намерение подписаться, сохранённое через вход: ?subscribe=1&s_city=…&s_country=…&s_online=1&s_lang=…
  const intent = q0.get('subscribe') === '1' ? { city: (q0.get('s_city') || '').slice(0, 80), country: (q0.get('s_country') || '').slice(0, 80), live: q0.get('s_live') === '1', online: q0.get('s_online') === '1', lang: LANG_NAMES[q0.get('s_lang')] ? q0.get('s_lang') : '' } : null;

  const fac = !!session.user && session.user.roles.some((r) => r === 'facilitator' || r === 'admin');
  let stage = null; // этап пути фасилитатора для приглашения: null | in_progress | submitted | rejected | approved
  let subs = [];
  let seq = 0; let data = null; let panel = intent ? { ...intent, open: true } : null; let confirmText = '';

  const urlFor = (s = st, extra = '') => {
    const p = new URLSearchParams(); if (s.mode) p.set('mode', s.mode); if (s.mode !== 'online' && s.city) { p.set('city', s.city); if (s.country) p.set('country', s.country); } if (s.lang) p.set('lang', s.lang);
    const t = p.toString() + extra; return '/meetings' + (t ? '?' + t.replace(/^&/, '') : '');
  };
  const savePlace = () => ssSet(PLACE_KEY, st.city ? { city: st.city, country: st.country } : null);

  // ---------- каркас: остаётся на месте при смене вкладок ----------
  ctx.main.innerHTML = `<div class="wrap page stack meet-search">
    <div class="page-head meet-head"><div><p class="eyebrow" style="margin:0">Dialogue Flow</p><h1>${esc(tt('Найти встречу', 'Find a meeting'))}</h1></div><span id="mcreate"></span></div>
    <p class="sub meet-intro" style="margin:0"><span class="mi-l">${esc(tt('Dialogue Flow — встречи для общения.', 'Dialogue Flow — meetings for conversation.'))}</span> <span class="mi-l">${esc(tt('Карта помогает начать диалог, дальше он развивается в живом потоке.', 'A card helps start a dialogue, and then it develops in a living flow.'))}</span></p>
    <details class="about-df card-ui flat accent-line"><summary><span class="grow">${esc(tt('Как проходит Dialogue Flow?', 'How does Dialogue Flow work?'))}</span><span class="chev" aria-hidden="true">▾</span></summary>
      <div class="about-body">
        <h3>${esc(tt('Как проходит встреча', 'How a meeting goes'))}</h3>
        <ol class="steps">${ABOUT_STEPS().map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
        <p class="df-alone">${esc(tt('Можно прийти одному: пары складываются на самой встрече, заранее договариваться ни с кем не нужно.', 'You can come on your own: pairs are formed at the meeting itself, there is no need to arrange anything in advance.'))}</p>
        <!-- 09.12.2026 (аудит): сначала — как проходит встреча и «можно прийти одному», ниже — о смысле встреч -->
        <div class="df-meaning">${(lang === 'en' ? ABOUT_FLOW.en : ABOUT_FLOW.ru).map((p) => `<p>${p.map((l) => esc(l).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')).join('<br>')}</p>`).join('')}</div></div></details>
    <nav class="seg mode-seg" role="tablist" aria-label="${esc(tt('Формат встреч', 'Meeting format'))}">${[['', 'Все', 'All'], ['live', 'Живые встречи', 'Live'], ['online', 'Онлайн', 'Online']].map(([k, ru, en]) => `<a role="tab" data-mode="${k}" href="${u(urlFor({ ...st, mode: k }))}">${esc(tt(ru, en))}</a>`).join('')}</nav>
    <div id="mfilters" class="mfilters"></div>
    <div id="mresults" class="mresults" aria-live="polite"></div>
    <div id="msubpanel"></div>
    <div id="mmysubs"></div>
    <section id="minvite" class="minvite-wrap"></section>
  </div>`;
  const $ = (s) => ctx.main.querySelector(s);

  const drawTabs = () => ctx.main.querySelectorAll('.mode-seg [data-mode]').forEach((a) => { const on = a.dataset.mode === st.mode; a.classList.toggle('on', on); a.setAttribute('aria-selected', String(on)); a.setAttribute('tabindex', on ? '0' : '-1'); a.href = u(urlFor({ ...st, mode: a.dataset.mode })); });
  const drawCreate = () => {
    morph($('#mcreate'), fac ? `<a class="btn light sm create-meet" href="${u('/facilitator/m/new' + (st.mode === 'online' ? '?mode=online' : st.city ? `?city=${encodeURIComponent(st.city)}&country=${encodeURIComponent(st.country)}` : ''))}">${ic.plus || ''} ${esc(tt('Создать встречу', 'Create a meeting'))}</a>` : '');
  };

  // ---------- фильтры выбранного формата ----------
  const drawFilters = () => {
    const box = $('#mfilters'); const d = data || { live: [], online: [] };
    const geo = st.mode !== 'online';
    const anyResults = (geo ? d.live.length : d.online.length) + (!st.mode ? d.online.length : 0);
    const showCity = geo && (!!st.city || d.live.length > 0 || d.liveAny);
    const showLang = !!st.lang || anyResults > 0;
    if (!showCity && !showLang) { if (box.innerHTML) box.innerHTML = ''; box.hidden = true; box.__h = ''; return; }
    box.hidden = false;
    const place = [st.city, st.country].filter(Boolean).join(', ');
    const fhtml = `<div class="card-ui flat city-box">
      ${showCity ? `<div class="mf-city">${place ? `<div class="cb-cur"><span class="muted">${esc(tt('Живые встречи в городе:', 'Live meetings in:'))}</span> <b>${esc(place)}</b>
          <button class="linkbtn" type="button" data-cchange>${esc(tt('Сменить', 'Change'))}</button><button class="linkbtn" type="button" data-creset>${esc(tt('Сбросить', 'Clear'))}</button></div>` : ''}
        <div class="cb-pick" id="mfcity" ${place ? 'hidden' : ''}></div></div>` : ''}
      ${showLang ? `<label class="field cb-lang">${esc(tt('Язык', 'Language'))}<select id="flang">${langOpts(st.lang)}</select></label>` : ''}
    </div>`;
    if (box.__h === fhtml) return; // те же фильтры — не трогаем (поле города и фокус остаются)
    box.__h = fhtml; box.innerHTML = fhtml;
    const pick = box.querySelector('#mfcity');
    if (pick) cityCombo(pick, 'fcity', (p) => { st.city = p.city; st.country = p.country; savePlace(); go(); }, { label: place ? tt('Другой город', 'Another city') : tt('Город', 'City') });
    const ch = box.querySelector('[data-cchange]'); if (ch) ch.addEventListener('click', () => { pick.hidden = false; pick.querySelector('input').focus(); });
    const rs = box.querySelector('[data-creset]'); if (rs) rs.addEventListener('click', () => { st.city = ''; st.country = ''; savePlace(); go(); });
    const fl = box.querySelector('#flang'); if (fl) fl.addEventListener('change', () => { st.lang = fl.value; go(); });
  };

  // ---------- результаты и пустые состояния ----------
  // 07.12.2026: основная кнопка подписки — узкая, с жёлтой обводкой, ширина по тексту (не заливка)
  // 08.12.2026: в пустом состоянии любой вкладки — одна и та же кнопка «Сообщить о новой встрече»
  const subBtn = (primary, online) => `<button class="${primary ? 'btn y-outline msub-btn' : 'linkbtn msub-link'}" type="button" data-subopen>${primary ? (ic.bell || '') : ''}<span>${esc(primary ? tt('Сообщить о новой встрече', 'Notify me about a new meeting') : online ? tt('Сообщить о новых онлайн-встречах', 'Notify me about new online meetings') : tt('Сообщить о новых встречах', 'Notify me about new meetings'))}</span></button>`;
  const list = (arr) => `<div class="list">${arr.map(eventRow).join('')}</div>`;
  const empty = (title, actions = '') => `<div class="empty stack meet-empty"><b>${esc(title)}</b>${actions ? `<div class="meet-empty-acts">${actions}</div>` : ''}</div>`;
  const NONE = () => tt('Пока нет встреч', 'No meetings yet');
  const drawResults = () => {
    const d = data; const box = $('#mresults');
    const filtered = !!st.lang; const place = [st.city, st.country].filter(Boolean).join(', ');
    let h = '';
    if (st.mode === 'online') {
      h = d.online.length ? `${list(d.online)}<p class="small muted mtz-note">${esc(tt('Время онлайн-встреч — по вашему часовому поясу; пояс встречи указан на её странице.', 'Online meeting times are in your time zone; the meeting’s own time zone is on its page.'))}</p>${subBtn(false, true)}`
        : filtered ? empty(tt('По выбранному языку онлайн-встреч пока нет', 'No online meetings in this language yet'), `<button class="linkbtn" type="button" data-lreset>${esc(tt('Показать на любом языке', 'Show any language'))}</button>${subBtn(true, true)}`)
          : empty(NONE(), subBtn(true, true));
    } else if (st.mode === 'live') {
      h = d.live.length ? `${list(d.live)}${subBtn(false, false)}`
        : st.city ? empty(tt('В этом городе пока нет предстоящих встреч', 'There are no upcoming meetings in this city yet'), `${subBtn(true, false)}<button class="linkbtn" type="button" data-mode-go="online">${esc(tt('Посмотреть онлайн-встречи', 'See online meetings'))}</button>`)
          : filtered ? empty(tt('По выбранному языку живых встреч пока нет', 'No live meetings in this language yet'), `<button class="linkbtn" type="button" data-lreset>${esc(tt('Показать на любом языке', 'Show any language'))}</button>${subBtn(true, false)}`)
            : empty(NONE(), subBtn(true, false));
    } else if (st.city) {
      // «Все» с городом: город ограничивает только живые встречи, онлайн — все
      h = `<h2 class="h3 mt-list">${esc(tt('Живые встречи', 'Live meetings'))} · ${esc(place)}</h2>
        ${d.live.length ? list(d.live) : `<p class="empty small">${esc(tt('В этом городе пока нет предстоящих встреч', 'There are no upcoming meetings in this city yet'))}</p>`}
        <h2 class="h3 mt-list">${esc(tt('Онлайн-встречи', 'Online meetings'))}</h2>
        ${d.online.length ? list(d.online) : `<p class="empty small">${esc(tt('Пока нет предстоящих онлайн-встреч', 'There are no upcoming online meetings yet'))}</p>`}
        ${subBtn(!d.live.length && !d.online.length, false)}`;
    } else {
      const all = [...d.live, ...d.online].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
      h = all.length ? `${list(all)}${subBtn(false, false)}`
        : filtered ? empty(tt('По выбранному языку встреч пока нет', 'No meetings in this language yet'), `<button class="linkbtn" type="button" data-lreset>${esc(tt('Показать на любом языке', 'Show any language'))}</button>${subBtn(true, false)}`)
          : empty(NONE(), subBtn(true, false));
    }
    morph(box, h); // меняются только отличающиеся узлы — блок не пересоздаётся
  };

  // ---------- подписка: сначала «Сообщить…», потом город ----------
  const loginNext = (p) => {
    const extra = `&subscribe=1${p.live ? '&s_live=1' : ''}${p.city ? '&s_city=' + encodeURIComponent(p.city) : ''}${p.country ? '&s_country=' + encodeURIComponent(p.country) : ''}${p.online ? '&s_online=1' : ''}${p.lang ? '&s_lang=' + encodeURIComponent(p.lang) : ''}`;
    return '/login?next=' + encodeURIComponent(urlFor(st, extra));
  };
  const openPanel = () => {
    const pre = st.mode !== 'online' && st.city ? { city: st.city, country: st.country } : {};
    panel = { open: true, live: st.mode !== 'online', online: st.mode === 'online', lang: st.mode === 'online' ? st.lang : '', ...pre };
    confirmText = ''; drawPanel();
    const el = $('#msubp'); if (el) { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); const f = el.querySelector('input, select, button'); if (f) f.focus({ preventScroll: true }); }
  };
  const drawPanel = () => {
    const box = $('#msubpanel');
    if (confirmText) { box.innerHTML = `<div class="notice green msub-done" role="status"><b>${esc(tt('Готово', 'Done'))}</b> ${esc(confirmText)}</div>`; return; }
    if (!panel || !panel.open) { box.innerHTML = ''; return; }
    const p = panel; const mode = st.mode;
    const place = [p.city, p.country].filter(Boolean).join(', ');
    const liveBlock = `<div class="msub-live">
        ${place ? `<div class="cb-cur"><span class="muted">${esc(tt('Город:', 'City:'))}</span> <b>${esc(place)}</b> <button class="linkbtn" type="button" data-scity-change>${esc(tt('Изменить', 'Change'))}</button></div>` : ''}
        <div class="cb-pick" id="mscity" ${place ? 'hidden' : ''}></div></div>`;
    const onlineBlock = `<label class="field msub-lang">${esc(tt('Язык онлайн-встреч', 'Language of online meetings'))}<select id="slang">${langOpts(p.lang)}</select></label>`;
    let inner;
    if (mode === 'online') inner = onlineBlock;
    else if (mode === 'live') inner = liveBlock;
    else inner = `<label class="check"><input type="checkbox" id="s-live" ${p.live ? 'checked' : ''}> <span>${esc(tt('Живые встречи в моём городе', 'Live meetings in my city'))}</span></label>
        <div id="s-live-box" ${p.live ? '' : 'hidden'}>${liveBlock}</div>
        <label class="check"><input type="checkbox" id="s-online" ${p.online ? 'checked' : ''}> <span>${esc(tt('Онлайн-встречи — город не нужен', 'Online meetings — no city needed'))}</span></label>
        <div id="s-online-box" ${p.online ? '' : 'hidden'}>${onlineBlock}</div>`;
    const guest = !session.user;
    box.innerHTML = `<section class="card-ui msub-panel stack" id="msubp" aria-labelledby="msubh">
      <h2 class="h3" id="msubh" style="margin:0">${esc(mode === 'online' ? tt('Сообщить о новых онлайн-встречах', 'Notify me about new online meetings') : tt('Сообщить о новых встречах', 'Notify me about new meetings'))}</h2>
      ${inner}
      <p class="small muted" style="margin:0">${esc(tt('Сообщим в колокольчике приложения и push-уведомлением, если оно включено на устройстве. Список встреч от этого не меняется.', 'We will let you know in the app’s bell and by push notification if it is on for your device. This does not change the list of meetings.'))}</p>
      ${guest ? `<p class="small" style="margin:0">${esc(tt('Уведомления приходят в аккаунт. Войдите — и мы вернём вас сюда, чтобы подтвердить подписку.', 'Notifications go to your account. Sign in and we will bring you back here to confirm the alert.'))}</p>` : ''}
      <p class="form-error" role="alert" id="serr"></p>
      <div class="row wrap">${guest ? `<a class="btn yellow" id="s-login" href="${u(loginNext(p))}">${esc(tt('Войти и продолжить', 'Sign in and continue'))}</a>` : `<button class="btn yellow" type="button" id="s-ok">${esc(tt('Подписаться', 'Subscribe'))}</button>`}
        <button class="linkbtn" type="button" id="s-cancel">${esc(tt('Отмена', 'Cancel'))}</button></div>
    </section>`;
    const refreshLogin = () => { const a = box.querySelector('#s-login'); if (a) a.href = u(loginNext(panel)); };
    const cp = box.querySelector('#mscity'); if (cp) cityCombo(cp, 'scity', (x) => { panel.city = x.city; panel.country = x.country; drawPanel(); });
    const scc = box.querySelector('[data-scity-change]'); if (scc) scc.addEventListener('click', () => { cp.hidden = false; cp.querySelector('input').focus(); });
    const sl = box.querySelector('#slang'); if (sl) sl.addEventListener('change', () => { panel.lang = sl.value; refreshLogin(); });
    const cl = box.querySelector('#s-live'); if (cl) cl.addEventListener('change', () => { panel.live = cl.checked; box.querySelector('#s-live-box').hidden = !cl.checked; refreshLogin(); });
    const co = box.querySelector('#s-online'); if (co) co.addEventListener('change', () => { panel.online = co.checked; box.querySelector('#s-online-box').hidden = !co.checked; refreshLogin(); });
    box.querySelector('#s-cancel').addEventListener('click', () => { panel = null; drawPanel(); });
    const err = box.querySelector('#serr');
    const validate = () => {
      const wantLive = mode === 'live' || (!mode && panel.live); const wantOnline = mode === 'online' || (!mode && panel.online);
      if (!wantLive && !wantOnline) return tt('Отметьте живые или онлайн-встречи.', 'Tick live or online meetings.');
      if (wantLive && !panel.city) return tt('Выберите город для живых встреч.', 'Choose a city for live meetings.');
      return '';
    };
    const lg = box.querySelector('#s-login'); if (lg) lg.addEventListener('click', (e) => { const v = validate(); if (v) { e.preventDefault(); err.textContent = v; } });
    const ok = box.querySelector('#s-ok');
    if (ok) ok.addEventListener('click', async () => {
      const v = validate(); if (v) { err.textContent = v; return; }
      const wantLive = mode === 'live' || (!mode && panel.live); const wantOnline = mode === 'online' || (!mode && panel.online);
      ok.disabled = true; err.textContent = '';
      const done = [];
      try {
        if (wantLive) { await api('/api/meeting-subs', { method: 'POST', body: { mode: 'live', city: panel.city, country: panel.country } }); done.push(tt(`живые встречи — ${[panel.city, panel.country].filter(Boolean).join(', ')}`, `live meetings — ${[panel.city, panel.country].filter(Boolean).join(', ')}`)); }
        if (wantOnline) { await api('/api/meeting-subs', { method: 'POST', body: { mode: 'online', language: panel.lang } }); done.push(tt(`онлайн-встречи — ${panel.lang ? langName(panel.lang) : 'любой язык'}`, `online meetings — ${panel.lang ? langName(panel.lang) : 'any language'}`)); }
        ssSet(SUB_KEY, 1);
        confirmText = tt(`Сообщим о новых встречах: ${done.join('; ')}. Изменить или отключить подписку можно ниже, в «Моих подписках».`, `We will let you know about new meetings: ${done.join('; ')}. You can change or turn off the alert below, under “My meeting alerts”.`);
        panel = null; drawPanel(); await loadSubs();
      } catch (x) { ok.disabled = false; err.textContent = errorText(x); }
    });
  };
  const drawSubs = () => {
    $('#mmysubs').innerHTML = subs.length ? `<details class="card-ui flat msubs" ${ssGet(SUB_KEY) ? 'open' : ''}><summary><b>${esc(tt('Мои подписки на встречи', 'My meeting alerts'))}</b> · ${subs.length}</summary>
      <ul class="msubs-list">${subs.map((x) => `<li data-sub="${x.id}"><span class="grow">${esc(subText(x))}</span>
        <label class="sr-only" for="sl-${x.id}">${esc(tt('Язык', 'Language'))}</label><select id="sl-${x.id}" data-sub-lang="${x.id}">${langOpts(x.language)}</select>
        <button class="linkbtn danger" type="button" data-sub-off="${x.id}">${esc(tt('Отключить', 'Turn off'))}</button></li>`).join('')}</ul>
      <p class="small muted" style="margin:0">${esc(tt('Сообщим в колокольчике и push-уведомлением, если оно включено.', 'We will notify you in the bell and by push, if enabled.'))}</p></details>` : '';
    ctx.main.querySelectorAll('[data-sub-off]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/api/meeting-subs/${b.dataset.subOff}`, { method: 'DELETE' }); actNote(tt('Подписка отключена', 'Alert turned off')); confirmText = ''; drawPanel(); await loadSubs(); } catch (x) { actNote(errorText(x), { error: true }); }
    }));
    ctx.main.querySelectorAll('[data-sub-lang]').forEach((sl) => sl.addEventListener('change', async () => {
      try { await api(`/api/meeting-subs/${sl.dataset.subLang}`, { method: 'PATCH', body: { language: sl.value } }); actNote(tt('Подписка изменена', 'Alert updated')); await loadSubs(); } catch (x) { actNote(errorText(x), { error: true }); }
    }));
  };
  const loadSubs = async () => { try { subs = (await api('/api/meeting-subs')).subs; } catch { subs = []; } if (ctx.alive()) drawSubs(); };

  // ---------- приглашение провести свою встречу ----------
  const drawInvite = () => {
    const box = $('#minvite');
    if (fac) { morph(box, `<p class="small muted minvite-fac">${esc(tt('Руководство фасилитатора:', 'Facilitator guide:'))} <a href="${u('/guide/dialogue-flow-guide.docx')}" download>${esc(tt('скачать', 'download'))}</a></p>`); return; }
    const online = st.mode === 'online';
    // 07.12.2026: заголовок в две строки, под ним «Опыт проведения встреч не нужен»
    const title = `${esc(tt('Проведите Dialogue Flow', 'Host Dialogue Flow'))}<br>${esc(online ? tt('онлайн', 'online') : tt('в своём городе', 'in your city'))}`;
    const text = online
      ? tt('Можно начать с небольшой онлайн-встречи со знакомыми в привычном созвоне. Вам не нужно читать лекцию или знать ответы на все вопросы: вы знакомите участников с форматом и помогаете начать разговор. Дальше люди выбирают карты и разговаривают в парах.', 'You can start with a small online meeting with people you know, in the video call you already use. You don’t need to give a talk or know the answers to every question: you introduce people to the format and help the conversation start. Then people choose cards and talk in pairs.')
      : tt('Можно начать с небольшой встречи со знакомыми. Вам не нужно читать лекцию или знать ответы на все вопросы: вы знакомите участников с форматом и помогаете начать разговор. Дальше люди выбирают карты и общаются в парах.', 'You can start with a small meeting with people you know. You don’t need to give a talk or know the answers to every question: you introduce people to the format and help the conversation start. Then people choose cards and talk in pairs.');
    let action;
    if (stage === 'submitted') action = `<div class="stack" style="gap:6px"><span class="pill yellow" style="justify-self:start">${esc(tt('Заявка на рассмотрении', 'Application under review'))}</span>
        <p class="small" style="margin:0">${esc(tt('Администрация рассматривает вашу заявку. Когда её одобрят, здесь появится «Создать встречу», а в меню — кабинет фасилитатора.', 'The administration is reviewing your application. Once it is approved, “Create a meeting” will appear here and the facilitator space will appear in the menu.'))}</p></div>`;
    else if (stage === 'in_progress' || stage === 'rejected') action = `<div><a class="btn" href="${u('/facilitator/apply')}">${esc(tt('Продолжить подготовку', 'Continue preparing'))}</a></div>`;
    else action = `<div><a class="btn" href="${u('/facilitator/about')}">${esc(tt('Узнать, как провести встречу', 'Find out how to host a meeting'))}</a></div>`;
    morph(box, `<div class="card-ui flat minvite stack">
      <h2 class="h3" style="margin:0">${title}</h2>
      <p class="minvite-nx" style="margin:0"><b>${esc(tt('Опыт проведения встреч не нужен', 'No experience of hosting meetings is needed'))}</b></p>
      <p style="margin:0">${esc(text)}</p>
      <p class="small muted" style="margin:0">${esc(tt('Мы подготовили руководство, которое поможет разобраться в формате и подготовить первую встречу.', 'We have prepared a guide that helps you understand the format and prepare your first meeting.'))}</p>
      ${action}</div>`);
  };

  // ---------- загрузка: только блок результатов ----------
  // Мигание при переключении вкладок (воспроизведено 07.12.2026): на каждом переключении блок результатов на миг
  // гас до прозрачности .55 и снова загорался, при ответе дольше 350 мс сверху вставлялась строка «Загрузка…» и сдвигала
  // всё ниже (+34 px), затем содержимое заменялось целиком. Теперь: ответы по вкладке запоминаются (повторный показ —
  // сразу из памяти, свежие данные — тихо в фоне); пока ждём новый ответ, прежнее содержимое не гаснет первые 300 мс,
  // индикатор ожидания — поверх блока и не сдвигает вёрстку; обновляются только изменившиеся узлы.
  const cache = new Map();
  const keyOf = (s0 = st) => JSON.stringify([s0.mode, s0.mode === 'online' ? '' : s0.city, s0.mode === 'online' ? '' : s0.country, s0.lang]);
  const fetchFor = async (s0) => {
    const params = (m, withCity) => { const p = new URLSearchParams(); p.set('mode', m); if (withCity && s0.city) { p.set('city', s0.city); if (s0.country) p.set('country', s0.country); } if (s0.lang) p.set('language', s0.lang); return '?' + p; };
    const now = () => new Date().toISOString();
    const upcoming = (arr) => arr.filter((d) => d.startsAt >= now()).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    const [live, online, liveAll] = await retryOnce(() => Promise.all([
      s0.mode === 'online' ? Promise.resolve({ dates: [] }) : api('/api/meetings' + params('live', true)),
      s0.mode === 'live' ? Promise.resolve({ dates: [] }) : api('/api/meetings' + params('online', false)),
      // есть ли живые встречи вообще (для фильтра города, когда в выбранном городе пусто)
      s0.mode !== 'online' && s0.city ? api('/api/meetings?mode=live' + (s0.lang ? '&language=' + s0.lang : '')) : Promise.resolve(null),
    ]));
    return { live: upcoming(live.dates), online: upcoming(online.dates), liveAny: liveAll ? liveAll.dates.length > 0 : false };
  };
  const setBusy = (box, on) => {
    box.classList.toggle('busy', on); if (on) box.setAttribute('aria-busy', 'true'); else box.removeAttribute('aria-busy');
    const old = box.querySelector(':scope > .mload'); if (old && !on) old.remove();
    if (on && !old) box.insertAdjacentHTML('afterbegin', `<p class="muted small mload" role="status">${esc(tt('Загрузка…', 'Loading…'))}</p>`);
  };
  const load = async () => {
    const my = ++seq; const box = $('#mresults'); const key = keyOf();
    const cached = cache.get(key);
    if (cached) { data = cached; drawFilters(); drawResults(); }
    const slow = cached ? null : setTimeout(() => { if (my === seq) setBusy(box, true); }, 300);
    try {
      const fresh = await fetchFor({ ...st });
      cache.set(key, fresh);
      if (my !== seq || !ctx.alive()) return; // запоздавший ответ прошлой вкладки — не показываем
      if (!cached || JSON.stringify(cached) !== JSON.stringify(fresh)) { data = fresh; drawFilters(); drawResults(); }
    } catch (e) {
      if (my !== seq || !ctx.alive()) return;
      if (!cached) box.innerHTML = `<div class="notice stack" role="alert"><span>${esc(tt('Не удалось загрузить встречи.', 'Could not load meetings.'))} ${esc(errorText(e))}</span><div><button class="btn sm" type="button" data-retry>${esc(tt('Попробовать снова', 'Try again'))}</button></div></div>`;
    } finally { if (slow) clearTimeout(slow); if (my === seq) setBusy(box, false); }
  };
  // соседние вкладки — заранее и тихо: переключение показывает их сразу
  const prefetch = () => { for (const m of ['', 'live', 'online']) { const s0 = { ...st, mode: m }; const k = keyOf(s0); if (!cache.has(k)) fetchFor(s0).then((d) => cache.set(k, d)).catch(() => {}); } };
  const go = ({ push = true } = {}) => {
    const url = u(urlFor());
    if (push && location.pathname + location.search !== url) history.pushState({ ...(history.state || {}), meet: 1 }, '', url);
    drawTabs(); drawCreate(); drawInvite();
    if (panel && panel.open) drawPanel();
    load();
  };

  // ---------- события страницы ----------
  ctx.main.addEventListener('click', (e) => {
    const t = e.target.closest('.mode-seg [data-mode], [data-mode-go]');
    if (t) { e.preventDefault(); const m = t.dataset.mode ?? t.dataset.modeGo; if (m !== st.mode || t.dataset.modeGo != null) { st.mode = m; if (panel) panel = null; confirmText = ''; drawPanel(); go(); } return; }
    if (e.target.closest('[data-subopen]')) { openPanel(); return; }
    if (e.target.closest('[data-lreset]')) { st.lang = ''; go(); return; }
    if (e.target.closest('[data-retry]')) load();
  });
  // клавиатура на вкладках: стрелки переключают формат
  ctx.main.querySelector('.mode-seg').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const keys = ['', 'live', 'online']; const i = keys.indexOf(st.mode); const n = keys[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3];
    e.preventDefault(); st.mode = n; panel = null; confirmText = ''; drawPanel(); go(); const a = ctx.main.querySelector(`.mode-seg [data-mode="${n}"]`); if (a) a.focus();
  });
  // «Назад/Вперёд» внутри страницы: адрес меняется только в строке запроса — восстанавливаем вкладку и фильтр без перерисовки
  const onPop = () => {
    if (!ctx.alive()) { window.removeEventListener('popstate', onPop); return; }
    if (!/\/meetings\/?$/.test(location.pathname)) return;
    const q = new URLSearchParams(location.search);
    st.mode = q.get('mode') === 'online' ? 'online' : q.get('mode') === 'live' ? 'live' : '';
    st.lang = LANG_NAMES[q.get('lang')] ? q.get('lang') : '';
    if (q.get('city')) { st.city = q.get('city').slice(0, 80); st.country = (q.get('country') || '').slice(0, 80); } else if (st.mode !== 'online') { st.city = ''; st.country = ''; }
    panel = null; confirmText = ''; drawPanel(); go({ push: false });
  };
  window.addEventListener('popstate', onPop);

  // ---------- первый показ ----------
  if (!pathCity && !qc && st.city && st.mode !== 'online') history.replaceState(history.state, '', u(urlFor())); // запомненный город — в адрес
  if (intent) history.replaceState(history.state, '', u(urlFor())); // намерение из входа — открыть форму один раз, адрес без параметров
  drawTabs(); drawCreate(); drawInvite();
  if (panel && panel.open) drawPanel();
  await load();
  if (!ctx.alive()) return;
  prefetch();
  loadSubs();
  if (session.user && !fac) { try { stage = (await api('/api/fac/application/status')).status; } catch { stage = null; } if (ctx.alive()) drawInvite(); }
}

export async function datePage(ctx, id) {
  loading(ctx.main);
  let d;
  try { d = await retryOnce(() => api(`/api/meetings/dates/${id}`)); } catch (e) {
    if (!ctx.alive()) return;
    if (e.status === 404) { ctx.main.innerHTML = `<div class="wrap page narrow"><p class="empty">${esc(tt('Встреча не найдена.', 'Meeting not found.'))}</p></div>`; return; }
    return failed(ctx.main, e, ctx.rerender);
  }
  if (!ctx.alive()) return;
  if (d.unavailable) { ctx.main.innerHTML = `<div class="wrap page narrow stack"><div class="empty stack" style="justify-items:center"><b>${esc(tt('Встреча недоступна', 'The meeting is unavailable'))}</b><a class="btn sm" href="${u('/meetings')}">${esc(tt('Посмотреть все встречи', 'See all meetings'))}</a></div></div>`; return; }
  const m = d.meeting;
  const dateStr = dateIn(d, m, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  let state = d.open ? (d.left ? 'open' : 'full') : 'closed';
  let done = null; let sending = false;
  // Имя: у вошедшего — его настоящее имя (можно исправить); у гостя и демо-ролей — пусто.
  const realName = session.user && !session.user.isDemo ? session.user.name || '' : '';
  const draft = { name: realName, email: session.user && !session.user.isDemo && session.user.email ? session.user.email : '', contact: '' };
  // Отзыв о прошедшей встрече (12.12.2026): с начала встречи и 60 дней после; фасилитатору и администратору — ссылка, QR и отзывы.
  const feedbackOpen = d.past && d.status === 'active' && m.status !== 'removed' && Date.now() - Date.parse(d.startsAt) < 60 * 864e5;
  const feedbackOwner = d.past && !!session.user && (session.user.id === m.facilitatorId || hasRole('admin'));
  let fbItems = null;
  ctx.back = isOnline(m) ? { href: u('/meetings?mode=online'), label: tt('Онлайн-встречи', 'Online meetings') }
    : { href: u('/meetings/' + encodeURIComponent(m.country) + '/' + encodeURIComponent(m.city)), label: `${tt('Встречи', 'Meetings')}: ${m.city}` };
  // «Начать встречу» (12.12.2026): только фасилитатору этой встречи, пока она опубликована; сервер проверяет то же.
  const canLaunch = !!session.user && session.user.id === m.facilitatorId && hasRole('facilitator') && m.status === 'published' && d.status === 'active';
  const draw = () => {
    const map = mapLink(m);
    ctx.main.innerHTML = `<div class="wrap page"><div class="cols-2" style="align-items:start;gap:22px">
      <div class="stack">
        <div class="page-head"><h1>${esc(m.title)} ${demoPill(m.isDemo)}</h1>${m.format === 'part' ? `<span class="ev-df">${esc(tt('В программе — Dialogue Flow', 'Dialogue Flow is part of the programme'))}</span>` : ''}</div>
        ${m.status === 'unpublished' ? `<div class="notice">${esc(tt('Встреча скрыта: участники видят «Встреча недоступна». Эту страницу видите только вы.', 'The meeting is hidden: participants see “The meeting is unavailable”. Only you can see this page.'))}</div>` : ''}
        ${m.status === 'removed' ? `<div class="notice red">${esc(tt('Встреча снята с публикации администратором.', 'The meeting was taken down by an administrator.'))}</div>` : ''}
        <div class="card-ui flat"><dl class="meeting-facts icons">
          <div><dt>${ic.calendar}<span>${esc(tt('Дата', 'Date'))}</span></dt><dd>${esc(dateStr)}</dd></div>
          <div><dt>${ic.clock}<span>${esc(tt('Время', 'Time'))}</span></dt><dd>${esc(timeRange(d, m))}${d.endsAt ? ` <span class="small muted">(${esc(durationText(m.durationMin))})</span>` : ''}${yourTime(d, m) ? `<br><span class="small muted">${esc(yourTime(d, m))}</span>` : ''}</dd></div>
          ${isOnline(m) ? `<div><dt>${ic.video || ic.globe}<span>${esc(tt('Формат', 'Format'))}</span></dt><dd>${esc(whereText(m))}<br><span class="small muted">${esc(tt('Данные для подключения придут после записи — в письме и на странице «Моя запись».', 'Joining details come after you sign up — in the email and on the “My registration” page.'))}</span></dd></div>`
          : `<div><dt>${ic.pin}<span>${esc(tt('Место', 'Place'))}</span></dt><dd>${esc([m.venue, m.address, m.city, m.country].filter(Boolean).join(', '))}
            <br>${map ? `<a class="small" href="${esc(map)}" target="_blank" rel="noopener">${esc(tt('Открыть на карте', 'Open in map'))} ↗</a>` : `<span class="small muted">${esc(tt('Точный адрес уточняется — его сообщит фасилитатор.', 'The exact address is to be confirmed by the facilitator.'))}</span>`}</dd></div>`}
          <div><dt>${ic.globe}<span>${esc(tt('Язык', 'Language'))}</span></dt><dd>${esc(langName(m.language))}</dd></div>
          <div><dt>${ic.ticket}<span>${esc(tt('Стоимость', 'Price'))}</span></dt><dd>${esc(priceText(m))}${m.priceType === 'paid' ? `<br><span class="small muted">${esc(m.priceNote ? m.priceNote + ' · ' : '')}${esc(tt('Сайт не принимает оплату: её организует фасилитатор.', 'The site does not take payments: the facilitator arranges them.'))}</span>` : ''}</dd></div>
          <div><dt>${ic.user}<span>${esc(tt('Фасилитатор', 'Facilitator'))}</span></dt><dd>${esc(m.facilitator)}</dd></div>
          <div><dt>${ic.people}<span>${esc(tt('Места', 'Seats'))}</span></dt><dd class="${d.left ? '' : 'warn'}">${esc(seatsText(d.left))}</dd></div>
        </dl></div>
        ${canLaunch ? '<div id="mlaunch"></div>' : ''}
        ${m.description ? `<div class="card-ui flat"><h3>${esc(tt('О встрече', 'About'))}</h3><p style="white-space:pre-wrap;margin:0">${esc(m.description)}</p></div>` : ''}
        ${feedbackOwner ? `<div id="sfown">${ownerBlockHtml(d.id, fbItems)}</div>` : ''}
        ${d.otherDates.length ? `<div><h3>${esc(tt('Другие даты этой встречи', 'Other dates of this meeting'))}</h3><div class="chips">${d.otherDates.map((o) => `<a class="chip" href="${u('/m/' + o.id)}">${esc(fmtTz(o.startsAt, isOnline(m) ? myTz() : m.timezone, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} · ${esc(seatsText(o.left))}</a>`).join('')}</div></div>` : ''}
      </div>
      <div class="card-ui" id="reg"></div></div></div>`;
    const reg = ctx.main.querySelector('#reg');
    const own = ctx.main.querySelector('#sfown'); if (own) wireOwnerBlock(own, d.id, m.title);
    const ml = ctx.main.querySelector('#mlaunch'); if (ml) meetingLauncher(ml, ctx, d.id);
    if (done && done.pending) {
      reg.innerHTML = `<span class="pill">${ic.mail} ${esc(tt('Осталось подтвердить', 'One step left'))}</span><h2 style="margin:10px 0 6px">${esc(tt('Проверьте почту', 'Check your email'))}</h2>
        <p class="muted" style="margin:0">${esc(done.letter && done.letter.failed
          ? tt('Письмо не удалось отправить. Попробуйте записаться позже.', 'The email could not be sent. Please try again later.')
          : tt('Мы отправили письмо со ссылкой. Откройте её в течение суток — тогда место будет за вами. Если вы уже записаны, в письме будет ссылка на вашу запись.', 'We have sent you an email with a link. Open it within 24 hours to take your seat. If you are already registered, the email has a link to your registration.'))}</p>`;
      return;
    }
    if (done) {
      const mailLine = done.isDemo ? tt('Это демо-встреча: письмо не отправляется. Отменить запись можно по ссылке «Моя запись и отмена».', 'This is a demo meeting: no email is sent. You can cancel via “My registration and cancel”.')
        : done.letter.sent ? tt('Письмо с этими данными и ссылкой для отмены отправлено на вашу почту.', 'An email with these details and a cancel link has been sent to you.')
          : done.letter.failed ? tt('Запись сохранена, но письмо отправить не удалось. Сохраните ссылку «Моя запись и отмена» — по ней можно отменить запись.', 'You are registered, but the email could not be sent. Keep the “My registration” link — you can cancel there.')
            : tt('Почта пока не подключена: письмо не отправлено. Сохраните ссылку «Моя запись и отмена» — по ней можно отменить запись.', 'Email is not connected yet: no letter was sent. Keep the “My registration” link — you can cancel there.');
      reg.innerHTML = `<span class="pill mint">✓ ${esc(tt('Запись подтверждена', 'Registration confirmed'))}</span><h2 style="margin:10px 0 6px">${esc(m.title)}</h2>
        ${confirmHtml(d, m, done.token, done.joinInfo)}
        <p class="muted small" style="margin:12px 0 0">${esc(mailLine)}</p>
        ${done.letter.body && !done.letter.sent ? `<details class="small" style="margin-top:8px"><summary>${esc(tt('Текст письма (демо)', 'Letter text (demo)'))}</summary><div class="letter">${esc(done.letter.body)}</div></details>` : ''}`;
      return;
    }
    if (state !== 'open' && feedbackOpen) {
      reg.innerHTML = `<h2 style="margin:0 0 6px">${esc(tt('Встреча прошла', 'The meeting has taken place'))}</h2>
        <p class="muted" style="margin:0 0 14px">${esc(tt('Поделитесь впечатлениями — отзыв увидят только фасилитатор и администратор.', 'Share your impressions — only the facilitator and the administrator will see it.'))}</p>
        <a class="btn yellow wide" href="${u('/feedback/m/' + d.id)}">${esc(tt('Оставить отзыв', 'Leave feedback'))}</a>`;
      return;
    }
    if (state !== 'open') {
      reg.innerHTML = `<h2 style="margin:0 0 6px">${esc(state === 'full' ? tt('Мест нет', 'No seats left') : tt('Запись закрыта', 'Registration closed'))}</h2>
        <p class="muted" style="margin:0">${esc(state === 'full' ? tt('Все места на эту дату заняты. Лист ожидания пока не предусмотрен — посмотрите другие даты.', 'All seats for this date are taken. There is no waiting list yet — check other dates.') : tt('На эту дату записаться нельзя.', 'You cannot sign up for this date.'))}</p>`;
      return;
    }
    const mailHint = session.config.meetingConfirm && !m.isDemo
      ? tt('Пришлём ссылку: место будет за вами, когда вы её откроете. Адрес видит только фасилитатор.', 'We will email you a link: the seat is yours once you open it. Only the facilitator sees your address.')
      : session.config.mailConnected && !m.isDemo
      ? tt('Пришлём подтверждение и ссылку для отмены записи. Адрес видит только фасилитатор.', 'We will send a confirmation and a cancel link. Only the facilitator sees your address.')
      : tt('Нужен фасилитатору, чтобы связаться с вами. Ссылку для отмены вы получите на этой странице.', 'The facilitator needs it to reach you. You will get the cancel link on this page.');
    reg.innerHTML = `<h2 style="margin:0 0 4px">${esc(tt('Записаться', 'Sign up'))}</h2>
      <p class="reg-sum"><span>${ic.ticket}${esc(priceText(m))}</span><span>${ic.people}${esc(seatsText(d.left))}</span></p>
      <p class="small muted" style="margin:0 0 12px">${esc(tt('Аккаунт не нужен.', 'No account needed.'))}</p>
      <form class="form" id="rf" novalidate>
        <div class="stack" style="gap:6px"><label class="field" for="rf-name">${esc(tt('Имя', 'Name'))} *</label>
          <input id="rf-name" type="text" name="name" maxlength="100" autocomplete="name" placeholder="${esc(tt('Как к вам обращаться', 'What should we call you'))}" value="${esc(draft.name)}" aria-describedby="e-name"><p class="field-error" id="e-name"></p></div>
        <div class="stack" style="gap:6px"><label class="field" for="rf-email">Email *</label>
          <input id="rf-email" type="email" name="email" maxlength="200" autocomplete="email" inputmode="email" value="${esc(draft.email)}" aria-describedby="h-email e-email"><span class="small muted" id="h-email">${esc(mailHint)}</span><p class="field-error" id="e-email"></p></div>
        ${m.askContact ? `<div class="stack" style="gap:6px"><label class="field" for="rf-contact">${esc(tt('Телефон или мессенджер', 'Phone or messenger'))} <span class="hint">${esc(tt('необязательно', 'optional'))}</span></label><input id="rf-contact" type="text" name="contact" maxlength="200" autocomplete="tel" value="${esc(draft.contact)}"></div>` : ''}
        <p class="form-error" id="rerr" role="alert"></p>
        <button class="btn yellow wide" type="submit" ${sending ? 'disabled aria-busy="true"' : ''}>${esc(sending ? tt('Записываем…', 'Signing you up…') : tt('Записаться', 'Sign up'))}</button></form>`;
    const f = reg.querySelector('#rf');
    f.addEventListener('input', () => { draft.name = f.name.value; draft.email = f.email.value; if (f.contact) draft.contact = f.contact.value; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (sending) return;
      const setErr = (field, msg) => { const el = reg.querySelector('#e-' + field); if (el) el.textContent = msg; const inp = f[field]; if (inp) inp.setAttribute('aria-invalid', msg ? 'true' : 'false'); };
      setErr('name', ''); setErr('email', '');
      let bad = null;
      if (!f.name.value.trim()) { setErr('name', tt('Укажите имя.', 'Please enter your name.')); bad = bad || f.name; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) { setErr('email', f.email.value.trim() ? tt('Проверьте адрес: в нём должны быть @ и домен.', 'Check the address: it needs @ and a domain.') : tt('Укажите email.', 'Please enter your email.')); bad = bad || f.email; }
      if (bad) { bad.focus(); return; }
      sending = true; const btn = f.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = tt('Записываем…', 'Signing you up…');
      try {
        done = await api(`/api/meetings/dates/${id}/register`, { method: 'POST', body: { name: f.name.value, email: f.email.value, contact: f.contact ? f.contact.value : '', lang } });
        sending = false;
        if (done.pending) { draw(); actNote(tt('Письмо отправлено', 'Email sent')); }
        else { d.left = Math.max(0, d.left - 1); draw(); actNote(tt('Вы записаны', 'You are registered')); }
      } catch (err) {
        sending = false;
        if (err.code === 'full') { state = 'full'; d.left = 0; draw(); return; }
        btn.disabled = false; btn.textContent = tt('Записаться', 'Sign up');
        if (err.code === 'name_required') setErr('name', errorText(err));
        else if (err.code === 'email_required') setErr('email', errorText(err));
        else reg.querySelector('#rerr').textContent = errorText(err);
      }
    });
  };
  draw();
  if (feedbackOwner) {
    // список — только в свой блок, чтобы не сбросить набранное в форме записи
    api(`/api/fac/dates/${d.id}/feedback`).then((x) => { fbItems = x.items || []; }).catch(() => { fbItems = []; }).then(() => {
      const own = ctx.alive() && ctx.main.querySelector('#sfown');
      if (own) { own.innerHTML = ownerBlockHtml(d.id, fbItems); wireOwnerBlock(own, d.id, m.title); }
    });
  }
}

/** Подтверждение записи: дата, время по месту проведения, место, статус, календарь, ссылка на отмену. */
function confirmHtml(d, m, token, joinInfo = '') {
  const dateStr = dateIn(d, m, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const place = isOnline(m) ? whereText(m) : [m.venue, m.address, m.city, m.country].filter(Boolean).join(', ');
  const start = new Date(d.startsAt).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const end = d.endsAt ? new Date(d.endsAt).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '') : start;
  const gcal = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: m.title, dates: `${start}/${end}`, location: place, details: `${location.origin}${u('/r/' + token)}` });
  return `<dl class="meeting-facts confirm-list" style="margin:0">
      <div><dt>${esc(tt('Дата', 'Date'))}</dt><dd>${esc(dateStr)}</dd></div>
      <div><dt>${esc(tt('Время', 'Time'))}</dt><dd>${esc(timeRange(d, m))}${yourTime(d, m) ? `<br><span class="small muted">${esc(yourTime(d, m))}</span>` : ''}</dd></div>
      <div><dt>${esc(isOnline(m) ? tt('Формат', 'Format') : tt('Место', 'Place'))}</dt><dd>${esc(place)}</dd></div>
      ${isOnline(m) ? joinHtml(joinInfo) : ''}
      <div><dt>${esc(tt('Статус', 'Status'))}</dt><dd>${esc(tt('Вы записаны', 'You are registered'))}</dd></div>
    </dl>
    <div class="row" style="margin-top:12px">
      <a class="btn yellow" href="${u('/api/registrations/' + token + '/ics?lang=' + lang)}" download="dialogue-flow.ics">${ic.calendar} ${esc(tt('Добавить в календарь', 'Add to calendar'))}</a>
      <a class="btn light sm" href="${esc(gcal)}" target="_blank" rel="noopener">Google ${esc(tt('Календарь', 'Calendar'))}</a>
      <a class="btn sm" href="${u('/r/' + token)}">${esc(tt('Моя запись и отмена', 'My registration and cancel'))}</a></div>`;
}

/** Данные подключения онлайн-встречи — только записавшемуся; ссылки в тексте кликабельны. */
function joinHtml(info) {
  if (!info) return `<div><dt>${esc(tt('Подключение', 'Joining'))}</dt><dd class="small muted">${esc(tt('Фасилитатор пришлёт данные для подключения.', 'The facilitator will send the joining details.'))}</dd></div>`;
  const linked = esc(info).replace(/https?:\/\/[^\s<]+/g, (x) => `<a href="${x}" target="_blank" rel="noopener">${x}</a>`);
  return `<div class="join-info"><dt>${esc(tt('Как подключиться', 'How to join'))}</dt><dd style="white-space:pre-wrap">${linked}</dd></div>`;
}
export async function registration(ctx, token) {
  loading(ctx.main);
  let x;
  try { x = await retryOnce(() => api(`/api/registrations/${token}`)); } catch (e) {
    if (!ctx.alive()) return;
    if (e.status === 404) { ctx.main.innerHTML = `<div class="wrap page narrow"><p class="empty">${esc(tt('Запись не найдена. Проверьте ссылку из письма.', 'Registration not found. Check the link from the email.'))}</p></div>`; return; }
    return failed(ctx.main, e, ctx.rerender);
  }
  if (!ctx.alive()) return;
  const draw = () => {
    const m = x.meeting;
    const active = x.status === 'active';
    ctx.main.innerHTML = `<div class="wrap page narrow stack">
      <p class="eyebrow">${esc(tt('Моя запись', 'My registration'))}</p><h1>${esc(m.title)}</h1>
      <p class="lead">${esc(dateIn(x.date, m, { weekday: 'long', day: 'numeric', month: 'long' }))}, ${esc(timeRange(x.date, m))} · ${esc(isOnline(m) ? whereText(m) : [m.venue, m.address, m.city].filter(Boolean).join(', '))}</p>
      ${isOnline(m) && active ? `<div class="card-ui flat"><dl class="meeting-facts" style="margin:0">${joinHtml(x.joinInfo)}</dl></div>` : ''}
      <div class="card-ui stack">
        <div class="row between"><b>${esc(x.name)}</b>${active ? `<span class="pill mint">${esc(tt('Запись активна', 'Active'))}</span>` : `<span class="pill red">${esc(tt('Запись отменена', 'Cancelled'))}</span>`}</div>
        <span class="small muted">${esc(x.email)}</span>
        ${active ? `<a class="btn yellow" href="${u('/api/registrations/' + token + '/ics?lang=' + lang)}" download="dialogue-flow.ics">${ic.calendar} ${esc(tt('Добавить в календарь', 'Add to calendar'))}</a>
          <button class="btn danger" type="button" id="cancel">${esc(tt('Отменить запись и освободить место', 'Cancel and free my seat'))}</button>`
          : `<p class="muted" style="margin:0">${esc(tt('Место освобождено. Спасибо, что предупредили.', 'Your seat has been freed. Thank you for letting us know.'))}</p>`}
        <a class="btn" href="${u('/m/' + x.date.id)}">${esc(tt('Страница встречи', 'Meeting page'))}</a>
      </div></div>`;
    const c = ctx.main.querySelector('#cancel');
    if (c) c.addEventListener('click', async () => {
      try { await api(`/api/registrations/${token}/cancel`, { method: 'POST' }); x.status = 'cancelled'; draw(); actNote(tt('Запись отменена', 'Registration cancelled')); } catch (e) { actNote(errorText(e), { error: true }); }
    });
  };
  draw();
}

/** Ссылка из письма «Подтвердите запись»: место занимается сейчас, затем — страница записи. */
export async function confirmRegistration(ctx, token) {
  loading(ctx.main);
  try {
    const x = await api('/api/registrations/confirm', { method: 'POST', body: { token } });
    if (!ctx.alive()) return;
    actNote(tt('Запись подтверждена', 'Registration confirmed'));
    ctx.navigate('/r/' + x.token, { replace: true });
  } catch (e) {
    if (!ctx.alive()) return;
    const msg = e.code === 'full' ? tt('К сожалению, пока вы подтверждали, места закончились.', 'Sorry, the seats ran out before you confirmed.')
      : e.code === 'closed' || e.code === 'past' ? errorText(e)
        : e.status === 404 ? tt('Ссылка устарела или уже использована. Запишитесь ещё раз на странице встречи.', 'The link has expired or was already used. Please sign up again on the meeting page.')
          : null;
    if (!msg) return failed(ctx.main, e, ctx.rerender);
    ctx.main.innerHTML = `<div class="wrap page narrow stack"><p class="empty">${esc(msg)}</p><a class="btn" href="${u('/meetings')}">${esc(tt('Все встречи', 'All meetings'))}</a></div>`;
  }
}
