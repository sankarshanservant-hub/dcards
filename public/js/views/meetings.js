// Встречи Dialogue Flow для посетителя: ближайшие встречи с фильтрами, страница даты, запись без аккаунта, отмена.
import { ABOUT_FLOW } from '../content.js';
import { lang } from '../i18n.js';
import { esc, tt, u, api, errorText, fmtTz, toast, ruPlural, timeInCity, durationText } from '../util.js';
import { session, loading, failed, demoPill, ic } from '../ui.js';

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
    <div class="ev-foot"><span>${esc(langName(m.language))}</span><span aria-hidden="true">·</span><span>${esc(priceText(m))}</span>${closed ? `<span class="pill red ev-closed">${esc(tt('Запись закрыта', 'Registration closed'))}</span>` : ''}</div>
  </a>`;
}

// Поиск (22.11.2026): «Все / Живые встречи / Онлайн». Живые — страна, город (адреса /meetings/Страна/Город сохранены) и язык;
// онлайн — язык и дата, без города. Время онлайн-встречи — в поясе участника.
// Ничего не нашлось — «Сообщить, когда появится встреча» (подписка с текущими фильтрами) и «Попробовать игру с другом».
const SUB_KEY = 'dc_msub_hint';
/** Загрузка с одним тихим повтором: разовый сбой сети не показывает «Не удалось загрузить страницу». */
async function retryOnce(fn) { try { return await fn(); } catch (e) { if (e && e.status && e.status < 500 && e.status !== 408 && e.status !== 429) throw e; await new Promise((r) => setTimeout(r, 700)); return fn(); } }
const subText = (x) => (x.mode === 'online'
  ? tt(`Онлайн-встречи · ${langName(x.language)}`, `Online meetings · ${langName(x.language)}`)
  : tt(`Живые встречи · ${[x.city, x.country].filter(Boolean).join(', ')}${x.language ? ' · ' + langName(x.language) : ''}`, `Live meetings · ${[x.city, x.country].filter(Boolean).join(', ')}${x.language ? ' · ' + langName(x.language) : ''}`));

// Поиск (03.12.2026): вкладки «Все / Живые встречи / Онлайн» — прежние. Под ними:
//  • живые и «Все» — один блок города: выбранный город (сменить — ссылкой), поле с подсказками из общего справочника
//    (подсказки — под полем, ничего их не перекрывает), язык; подписка на город — только после выбора города;
//  • онлайн — без города: предстоящие встречи от ближайшей, прошедшие скрыты; пусто — «Пока нет предстоящих онлайн-встреч»;
//  • одно действие организатора в шапке: «Создать встречу» (живые и «Все») или «Создать онлайн-встречу» (онлайн).
// Жёлтая заливка — только у главного действия текущего состояния. Адреса /meetings/Страна/Город сохранены.
export async function search(ctx, country, city) {
  loading(ctx.main);
  const q = ctx.query;
  const mode = q.get('mode') === 'online' ? 'online' : q.get('mode') === 'live' ? 'live' : '';
  const language = q.get('lang') && LANG_NAMES[q.get('lang')] ? q.get('lang') : '';
  const geo = mode !== 'online';
  if (!geo) { country = ''; city = ''; } // город из соседней вкладки на онлайн-список не влияет
  const params = (m, withPlace) => { const p = new URLSearchParams(); if (withPlace && country) { p.set('country', country); if (city) p.set('city', city); } if (m) p.set('mode', m); if (language) p.set('language', language); const t = p.toString(); return t ? '?' + t : ''; };
  // «Все» с выбранным городом: очные встречи в городе и все онлайн-встречи — двумя списками
  const split = !mode && !!city;
  let dates = []; let online = []; let subs = [];
  try {
    const reqs = () => Promise.all([api('/api/meetings' + params(split ? 'live' : mode, geo)), split ? api('/api/meetings' + params('online', false)) : Promise.resolve({ dates: [] }),
      api('/api/meeting-subs').then((r) => r.subs).catch(() => [])]);
    [{ dates }, { dates: online }, subs] = await retryOnce(reqs);
  } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const now = new Date().toISOString();
  const upcomingOnly = (list) => list.filter((d) => d.startsAt >= now).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  dates = upcomingOnly(dates); online = upcomingOnly(online);
  const qs = (patch) => { const p = new URLSearchParams(); const v = { mode, lang: language, ...patch }; for (const k of ['mode', 'lang']) if (v[k]) p.set(k, v[k]); const t = p.toString(); return t ? '?' + t : ''; };
  const base = (c = country, ci = city) => (c || ci ? `/meetings/${encodeURIComponent(c || '-')}${ci ? '/' + encodeURIComponent(ci) : ''}` : '/meetings');
  const tab = (k, ru, en) => `<a role="radio" aria-checked="${mode === k}" class="${mode === k ? 'on' : ''}" href="${u((k === 'online' ? '/meetings' : base()) + qs({ mode: k }))}">${esc(tt(ru, en))}</a>`;
  const fac = session.user && session.user.roles.some((r) => r === 'facilitator' || r === 'admin');
  const subOffer = geo && city ? { mode: 'live', country: country === '-' ? '' : country, city, language } : null;
  const hasSame = subOffer && subs.some((x) => x.mode === 'live' && x.city === subOffer.city && (x.language || '') === (subOffer.language || ''));
  const langOpts = (sel) => `<option value="">${esc(tt('Любой язык', 'Any language'))}</option>${Object.keys(LANG_NAMES).map((k) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(langName(k))}</option>`).join('')}`;
  const subsBlock = () => (subs.length ? `<details class="card-ui flat msubs" ${sessionStorage.getItem(SUB_KEY) ? 'open' : ''}><summary><b>${esc(tt('Мои подписки на встречи', 'My meeting alerts'))}</b> · ${subs.length}</summary>
      <ul class="msubs-list">${subs.map((x) => `<li data-sub="${x.id}"><span class="grow">${esc(subText(x))}</span>
        ${`<label class="sr-only" for="sl-${x.id}">${esc(tt('Язык', 'Language'))}</label><select id="sl-${x.id}" data-sub-lang="${x.id}">${x.mode === 'online' ? Object.keys(LANG_NAMES).map((k) => `<option value="${k}" ${k === x.language ? 'selected' : ''}>${esc(langName(k))}</option>`).join('') : langOpts(x.language)}</select>`}
        <button class="linkbtn danger" type="button" data-sub-off="${x.id}">${esc(tt('Отключить', 'Turn off'))}</button></li>`).join('')}</ul>
      <p class="small muted" style="margin:0">${esc(session.user ? tt('Сообщим в колокольчике и push-уведомлением, если оно включено.', 'We will notify you in the bell and by push, if enabled.') : tt('Сообщим в колокольчике в этом браузере. Войдите, чтобы получать и на других устройствах.', 'We will notify you in the bell in this browser. Sign in to get alerts on other devices too.'))}</p></details>` : '');
  // ---------- блок города (живые и «Все») ----------
  const place = [city, country === '-' ? '' : country].filter(Boolean).join(', ');
  const emptyNoCity = geo && !place && !dates.length && !language; // встреч нет, город не выбран
  const emptyCity = geo && !!city && !dates.length;                // в выбранном городе очных встреч нет
  const showLang = !!language || dates.length > 0 || online.length > 0;
  const cityBox = () => `<section class="card-ui flat city-box" id="cbox" aria-label="${esc(tt('Город', 'City'))}">
      ${place ? `<div class="cb-cur"><span class="muted">${esc(tt('Город:', 'City:'))}</span> <b>${esc(place)}</b>
          <button class="linkbtn" type="button" data-cchange>${esc(tt('Сменить город', 'Change city'))}</button></div>` : ''}
      ${emptyNoCity ? `<div class="cb-empty"><b>${esc(tt('Пока нет предстоящих встреч', 'There are no upcoming meetings yet'))}</b>
          <div id="cpick-open"><button class="btn yellow" type="button" data-cpick>${esc(tt('Выбрать город', 'Choose a city'))}</button></div></div>` : ''}
      ${emptyCity ? `<div class="cb-empty"><b>${esc(tt('В этом городе пока нет предстоящих встреч', 'There are no upcoming meetings in this city yet'))}</b>
          <div>${hasSame ? `<span class="pill mint">${esc(tt('Вы подписаны — сообщим о новой встрече', 'Subscribed — we will let you know'))}</span>`
            : `<button class="btn yellow" type="button" data-sub-add>${ic.bell || ''}<span>${esc(tt('Сообщить о новых встречах', 'Notify me about new meetings'))}</span></button>`}</div></div>` : ''}
      <div class="cb-pick" id="cpick" ${place || emptyNoCity ? 'hidden' : ''}>
        <label class="field" for="cp-city">${esc(place ? tt('Другой город', 'Another city') : tt('Город', 'City'))}</label>
        <input id="cp-city" type="text" maxlength="80" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="csugg" aria-autocomplete="list" placeholder="${esc(tt('Начните вводить, например, Казань', 'Start typing, e.g. Lisbon'))}">
        <ul class="city-sugg" id="csugg" role="listbox" hidden></ul>
      </div>
      ${showLang ? `<label class="field cb-lang">${esc(tt('Язык', 'Language'))}<select id="flang">${langOpts(language)}</select></label>` : ''}
    </section>`;
  // онлайн-вкладка: только язык (когда есть что фильтровать), без города и даты
  const onlineFilters = () => (showLang ? `<div class="card-ui flat city-box"><label class="field cb-lang">${esc(tt('Язык', 'Language'))}<select id="flang">${langOpts(language)}</select></label></div>` : '');
  const list = (arr) => `<div class="list">${arr.map(eventRow).join('')}</div>`;
  let body;
  if (!geo) {
    body = `${onlineFilters()}${dates.length ? list(dates) : `<p class="empty">${esc(language ? tt('Подходящих онлайн-встреч пока нет', 'No matching online meetings yet') : tt('Пока нет предстоящих онлайн-встреч', 'There are no upcoming online meetings yet'))}</p>`}`;
  } else {
    body = `${cityBox()}
      ${dates.length ? `${split ? `<h2 class="h3 mt-list">${esc(tt('Живые встречи', 'Live meetings'))}</h2>` : ''}${list(dates)}
        ${subOffer && !hasSame ? `<button class="linkbtn" type="button" data-sub-add style="justify-self:start">${esc(tt('Сообщать о новых встречах в этом городе', 'Notify me about new meetings in this city'))}</button>` : ''}` : ''}
      ${!dates.length && !emptyNoCity && !emptyCity ? `<p class="empty">${esc(tt('Подходящих встреч пока нет', 'No matching meetings yet'))}</p>` : ''}
      ${split && online.length ? `<h2 class="h3 mt-list">${esc(tt('Онлайн-встречи', 'Online meetings'))}</h2>${list(online)}` : ''}`;
  }
  const createBtn = fac ? `<a class="btn light sm create-meet" href="${u('/facilitator/m/new' + (mode === 'online' ? '?mode=online' : city ? `?city=${encodeURIComponent(city)}&country=${encodeURIComponent(subOffer ? subOffer.country : '')}` : ''))}">${ic.plus || ''} ${esc(mode === 'online' ? tt('Создать онлайн-встречу', 'Create an online meeting') : tt('Создать встречу', 'Create a meeting'))}</a>` : '';
  const anyList = dates.length || online.length;
  ctx.main.innerHTML = `<div class="wrap page stack meet-search">
    <div class="page-head meet-head"><div><p class="eyebrow" style="margin:0">Dialogue Flow</p><h1>${esc(tt('Найти встречу', 'Find a meeting'))}</h1></div>${createBtn}</div>
    ${anyList ? `<p class="sub" style="margin:0">${esc(mode === 'online' ? tt('Ближайшие встречи — сверху. Время — по вашему часовому поясу.', 'Nearest meetings first. Times are in your time zone.') : tt('Ближайшие встречи — сверху. Время живых встреч — по месту проведения.', 'Nearest meetings first. Live meeting times are local to the venue.'))}</p>` : ''}
    <details class="about-df card-ui flat accent-line"><summary><span class="grow">${esc(tt('Что такое Dialogue Flow?', 'What is Dialogue Flow?'))}</span><span class="chev" aria-hidden="true">▾</span></summary>
      <div class="about-body">
        ${(lang === 'en' ? ABOUT_FLOW.en : ABOUT_FLOW.ru).map((p) => `<p>${p.map((l) => esc(l).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')).join('<br>')}</p>`).join('')}
        <h3>${esc(tt('Как проходит встреча', 'How a meeting goes'))}</h3>
        <ol class="steps">
          <li>${esc(tt('Фасилитатор знакомит участников с форматом.', 'The facilitator introduces the format.'))}</li>
          <li>${esc(tt('Участники выбирают карты и общаются в парах. Карта помогает начать диалог, а дальше он продолжается в естественном потоке.', 'Participants choose cards and talk in pairs. The card helps start the dialogue, and then it carries on in a natural flow.'))}</li>
          <li>${esc(tt('В конце участники по желанию делятся впечатлениями.', 'At the end, participants share their impressions if they wish.'))}</li>
        </ol></div></details>
    <nav class="seg mode-seg" role="radiogroup" aria-label="${esc(tt('Формат встреч', 'Meeting format'))}">${tab('', 'Все', 'All')}${tab('live', 'Живые встречи', 'Live')}${tab('online', 'Онлайн', 'Online')}</nav>
    ${body}
    ${subsBlock()}
  </div>`;
  // ---------- действия ----------
  const fl = ctx.main.querySelector('#flang');
  if (fl) fl.addEventListener('change', () => ctx.navigate((geo ? base() : '/meetings') + qs({ lang: fl.value })));
  ctx.main.querySelectorAll('[data-sub-add]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api('/api/meeting-subs', { method: 'POST', body: subOffer }); try { sessionStorage.setItem(SUB_KEY, '1'); } catch { /* */ }
      toast(tt(`Сообщим, когда появится встреча: ${city}`, `We will let you know when a meeting appears: ${city}`)); ctx.rerender(); }
    catch (x) { b.disabled = false; toast(errorText(x)); }
  }));
  const pick = ctx.main.querySelector('#cpick');
  if (pick) {
    const inp = pick.querySelector('#cp-city'); const ul = pick.querySelector('#csugg');
    const open = (btn) => { pick.hidden = false; if (btn && btn.hasAttribute('data-cpick')) btn.closest('#cpick-open').hidden = true; inp.focus(); };
    ctx.main.querySelectorAll('[data-cpick], [data-cchange]').forEach((b) => b.addEventListener('click', () => open(b)));
    let items = []; let active = -1; let timer = 0; let seq = 0;
    const close = () => { ul.hidden = true; ul.innerHTML = ''; inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); active = -1; };
    const choose = (p) => { if (!p) return; close(); ctx.navigate(base(p.country || '-', p.city) + qs({})); };
    const draw = () => {
      ul.innerHTML = items.length ? items.map((p, i) => `<li role="option" id="cs-${i}" aria-selected="${i === active}" class="${i === active ? 'on' : ''}" data-i="${i}"><b>${esc(p.city)}</b>${p.country ? `<span class="muted">, ${esc(p.country)}</span>` : ''}</li>`).join('')
        : `<li class="cs-none small muted" role="option" aria-disabled="true">${esc(tt('Такого города нет в справочнике. Проверьте написание.', 'No such city in the directory. Check the spelling.'))}</li>`;
      ul.hidden = false; inp.setAttribute('aria-expanded', 'true');
      if (active >= 0) inp.setAttribute('aria-activedescendant', 'cs-' + active); else inp.removeAttribute('aria-activedescendant');
    };
    inp.addEventListener('input', () => {
      clearTimeout(timer); const v = inp.value.trim(); if (v.length < 2) { close(); return; }
      timer = setTimeout(async () => {
        const my = ++seq; let r = [];
        try { r = (await api('/api/places/search?suggest=1&q=' + encodeURIComponent(v))).places; } catch { r = []; }
        if (my !== seq || !ctx.alive()) return; items = r; active = -1; draw();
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
  }
  ctx.main.querySelectorAll('[data-sub-off]').forEach((b) => b.addEventListener('click', async () => {
    try { await api(`/api/meeting-subs/${b.dataset.subOff}`, { method: 'DELETE' }); toast(tt('Подписка отключена', 'Alert turned off')); ctx.rerender(); } catch (x) { toast(errorText(x)); }
  }));
  ctx.main.querySelectorAll('[data-sub-lang]').forEach((sl) => sl.addEventListener('change', async () => {
    try { await api(`/api/meeting-subs/${sl.dataset.subLang}`, { method: 'PATCH', body: { language: sl.value } }); toast(tt('Подписка изменена', 'Alert updated')); ctx.rerender(); } catch (x) { toast(errorText(x)); }
  }));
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
  const draw = () => {
    const map = mapLink(m);
    ctx.main.innerHTML = `<div class="wrap page"><div class="cols-2" style="align-items:start;gap:22px">
      <div class="stack">
        ${isOnline(m) ? `<a class="small" href="${u('/meetings?mode=online')}">← ${esc(tt('Онлайн-встречи', 'Online meetings'))}</a>` : `<a class="small" href="${u('/meetings/' + encodeURIComponent(m.country) + '/' + encodeURIComponent(m.city))}">← ${esc(tt('Встречи', 'Meetings'))}: ${esc(m.city)}</a>`}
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
        ${m.description ? `<div class="card-ui flat"><h3>${esc(tt('О встрече', 'About'))}</h3><p style="white-space:pre-wrap;margin:0">${esc(m.description)}</p></div>` : ''}
        ${d.otherDates.length ? `<div><h3>${esc(tt('Другие даты этой встречи', 'Other dates of this meeting'))}</h3><div class="chips">${d.otherDates.map((o) => `<a class="chip" href="${u('/m/' + o.id)}">${esc(fmtTz(o.startsAt, isOnline(m) ? myTz() : m.timezone, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} · ${esc(seatsText(o.left))}</a>`).join('')}</div></div>` : ''}
      </div>
      <div class="card-ui" id="reg"></div></div></div>`;
    const reg = ctx.main.querySelector('#reg');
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
        if (done.pending) { draw(); toast(tt('Письмо отправлено', 'Email sent')); }
        else { d.left = Math.max(0, d.left - 1); draw(); toast(tt('Вы записаны', 'You are registered')); }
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
      try { await api(`/api/registrations/${token}/cancel`, { method: 'POST' }); x.status = 'cancelled'; draw(); toast(tt('Запись отменена', 'Registration cancelled')); } catch (e) { toast(errorText(e)); }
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
    toast(tt('Запись подтверждена', 'Registration confirmed'));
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
