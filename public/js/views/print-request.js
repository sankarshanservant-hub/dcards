// Печатные колоды: общая страница /print-request (13.12.2026; тиражи — 16.12.2026). Все входы (галерея, меню профиля, кабинет
// фасилитатора, кабинет администратора, колокольчик) ведут сюда, данные — из одного источника: общий итог текущего тиража
// (/api/print-request/total) и своя заявка (/api/print-request). Гость видит итог и форму, отправка — после входа по email
// (введённое сохраняется и возвращается в форму). Своя заявка — постоянный блок с жёлтой обводкой под заголовком:
// заявка → цена и «Подтвердить заказ» → «Заказ подтверждён. Сбор на тираж продолжается» → колоды готовы к печати.
// Ссылка из уведомления несёт номер тиража (?run=): прошлый тираж показывается в прежнем контексте.
// Здесь же — экран тиража для администратора (/admin/decks) и назначенного ответственного за печать (/print-requests).
import { esc, tt, u, api, errorText, fmtDate, ruPlural, actNote } from '../util.js';
import { lang } from '../i18n.js';
import { session, needLogin, noRole, loading, failed, demoPill } from '../ui.js';

const FROM = {
  library: ['/library', 'Галерея карт', 'Card gallery'],
  menu: ['/', 'На главную', 'Home'],
  facilitator: ['/facilitator', 'Кабинет фасилитатора', 'Facilitator space'],
  admin: ['/admin/decks', 'Печатные колоды', 'Printed decks'],
  bell: ['/bell', 'Уведомления', 'Notifications'],
};
// Рубежи шкалы и цена одной колоды по подтверждённому тиражу (сама заполненность шкалы цену не фиксирует).
const MARKS = [30, 50, 100];
const PRICES = [[30, 49, 1400], [50, 99, 1200], [100, null, 1000]];
const REQUIRED = { 1400: 30, 1200: 50, 1000: 100 };
const decksWord = (n) => (lang === 'en' ? (n === 1 ? 'deck' : 'decks') : ruPlural(n, 'колода', 'колоды', 'колод'));
const decksWordAcc = (n) => (lang === 'en' ? (n === 1 ? 'deck' : 'decks') : ruPlural(n, 'колоду', 'колоды', 'колод'));
const priceRange = (a, b) => (b ? tt(`${a}–${b} колод`, `${a}–${b} decks`) : tt(`${a} и больше`, `${a} or more`));
export const rub = (n) => (lang === 'en' ? `${Number(n || 0).toLocaleString('en-US')} ₽` : `${String(Number(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`);
export const decksText = (n) => `${n} ${decksWord(n)}`;
/** «Вы оставили заявку на 2 колоды» — склонение по числу (и по-английски). */
export const leftText = (n) => (lang === 'en' ? `You have left a request for ${n} ${n === 1 ? 'deck' : 'decks'}` : `Вы оставили заявку на ${n} ${decksWordAcc(n)}`);
const DELIVERY = () => tt('Доставка оплачивается отдельно', 'Delivery is paid separately');
const MAY_DROP = () => tt('Если тираж вырастет, цена может снизиться', 'If the print run grows, the price may go down');

/**
 * Шкала тиража: число колод в действующих заявках (null — ещё не загрузилось или ошибка: не ноль), рубежи 30/50/100, цены.
 * confirmed — сколько колод подтверждено (показывается, пока идёт подтверждение, и после запуска).
 */
export function gaugeHtml(n, confirmed = null) {
  const known = Number.isFinite(n); const v = known ? n : 0;
  const fill = Math.min(100, Math.max(0, v));
  const passed = MARKS.filter((m) => v >= m);
  const label = known ? tt(`В заявках ${v} ${decksWord(v)}. ${passed.length ? `Пройдены рубежи: ${passed.join(', ')}.` : 'Рубеж 30 ещё не пройден.'}`, `Requests: ${v} ${decksWord(v)}. ${passed.length ? `Milestones reached: ${passed.join(', ')}.` : 'The 30 milestone is not reached yet.'}`)
    : tt('Число колод в заявках не загрузилось.', 'The number of decks in requests did not load.');
  const check = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return `<section class="pr-gauge card-ui" aria-label="${esc(tt('Тираж', 'Print run'))}">
    <p class="pr-g-head"><b class="pr-g-n" data-decks>${known ? esc(String(v)) : '—'}</b> <span>${esc(known ? tt(`${decksWord(v)} в заявках`, `${decksWord(v)} requested`) : tt('колод в заявках', 'decks requested'))}</span>
      ${Number.isFinite(confirmed) ? `<span class="pr-g-conf" data-confirmed="${confirmed}">${esc(tt(`подтверждено: ${confirmed}`, `confirmed: ${confirmed}`))}</span>` : ''}</p>
    <div class="pr-g-scale" role="img" aria-label="${esc(label)}">
      <div class="pr-g-track"><div class="pr-g-fill" style="width:${fill}%"></div></div>
      ${MARKS.map((m) => `<span class="pr-g-mark ${v >= m ? 'on' : ''}" style="left:${m}%" data-mark="${m}">${v >= m ? check : ''}</span><span class="pr-g-lbl ${v >= m ? 'on' : ''}" style="left:${m}%">${m}</span>`).join('')}
    </div>
    <dl class="pr-g-prices">${PRICES.map(([a, b, p]) => `<div><dt>${esc(priceRange(a, b))}</dt><dd>${esc(rub(p))}</dd></div>`).join('')}</dl>
  </section>`;
}
const newKey = () => {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch { /* */ }
  return Array.from({ length: 24 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
};
// Введённое гостем до входа: возвращается в форму после входа (только эта вкладка).
const DRAFT = 'dc_print_draft';
const draftGet = () => { try { return JSON.parse(sessionStorage.getItem(DRAFT) || 'null'); } catch { return null; } };
const draftSet = (v) => { try { if (v) sessionStorage.setItem(DRAFT, JSON.stringify(v)); else sessionStorage.removeItem(DRAFT); } catch { /* */ } };
const row = (ru, en, v) => `<div><dt>${esc(tt(ru, en))}</dt><dd>${esc(v)}</dd></div>`;

/**
 * Личный блок заявки (под заголовком, жёлтая обводка, первая строка получает фокус). run — тираж этой заявки.
 */
function stateHtml(r, run) {
  const n = Number(r.count) || 0;
  const head = (text) => `<p class="pr-st-head" tabindex="-1"><b>${esc(text)}</b></p>`;
  const confirmBtn = `<p class="small err" id="pr-cerr" role="alert" hidden></p>
    <button class="btn yellow big wide" type="button" id="pr-confirm">${esc(tt('Подтвердить заказ', 'Confirm the order'))}</button>`;
  const offer = (price) => `<dl class="pr-st-sum">${row('Количество', 'Quantity', `${n} × ${rub(price)}`)}${row('Сумма за колоды', 'Total for the decks', rub(n * price))}</dl>
    <p class="small">${esc(MAY_DROP())}</p><p class="small">${esc(DELIVERY())}</p>`;
  if (r.status === 'lapsed' || (r.status === 'new' && run.status === 'closed')) {
    return `${head(tt('Сбор на этот тираж завершён', 'Collection for this print run is over'))}
      <p>${esc(tt(`Заявка на ${n} ${decksWordAcc(n)} не вошла в тираж.`, `The request for ${n} ${decksWord(n)} did not make it into the print run.`))}</p>`;
  }
  if (r.status === 'confirmed' && r.finalPrice != null) {
    return `${head(tt('Заказ подтверждён', 'Order confirmed'))}
      <p>${esc(tt('Колоды готовы к печати.', 'The decks are ready to print.'))}</p>
      <dl class="pr-st-sum">${row('Количество', 'Quantity', `${n} × ${rub(r.finalPrice)}`)}${row('Сумма за колоды', 'Total for the decks', rub(r.finalTotal))}</dl>
      <p class="small">${esc(DELIVERY())}</p>`;
  }
  if (r.status === 'confirmed' && r.needsConsent) {
    return `${head(tt(`Цена изменилась: ${rub(run.price)} за колоду`, `The price has changed: ${rub(run.price)} per deck`))}
      <p>${esc(tt(`Вы соглашались на цену до ${rub(r.agreedPrice)} за колоду. По новой цене заказ учитывается только после вашего подтверждения.`, `You agreed to a price of up to ${rub(r.agreedPrice)} per deck. At the new price the order counts only after you confirm it.`))}</p>
      ${offer(run.price)}${confirmBtn}`;
  }
  if (r.status === 'confirmed') {
    return `${head(tt('Заказ подтверждён. Сбор на тираж продолжается', 'Order confirmed. Collection for the print run continues'))}
      <dl class="pr-st-sum">${row('Количество', 'Quantity', `${n} × ${rub(r.currentPrice)}`)}${row('Сумма за колоды', 'Total for the decks', rub(r.currentTotal))}</dl>
      ${r.currentTotal < r.agreedTotal ? `<p class="small">${esc(tt(`Вы согласились на сумму до ${rub(r.agreedTotal)}.`, `You agreed to a total of up to ${rub(r.agreedTotal)}.`))}</p>` : ''}
      <p class="small">${esc(MAY_DROP())}</p><p class="small">${esc(DELIVERY())}</p>`;
  }
  if (run.status === 'confirming' && run.price) return `${head(leftText(n))}${offer(run.price)}${confirmBtn}`;
  return `${head(leftText(n))}<p>${esc(tt('Здесь появится цена за колоду', 'The price per deck will appear here'))}</p>`;
}

/** Общая страница «Печатные колоды». */
export async function page(ctx) {
  const fromKey = FROM[ctx.query.get('from')] ? ctx.query.get('from') : 'library';
  const [bh, bru, ben] = FROM[fromKey];
  ctx.back = { href: u(bh), label: tt(bru, ben) };
  const runParam = /^[1-9]\d{0,9}$/.test(ctx.query.get('run') || '') ? ctx.query.get('run') : '';
  loading(ctx.main);
  let pv; let cur; let total = null;
  try {
    const [a, t] = await Promise.all([api('/api/print-request' + (runParam ? `?run=${runParam}` : '')), api('/api/print-request/total').catch(() => null)]);
    pv = a; total = t;
    cur = pv.run && pv.run.current ? pv : await api('/api/print-request');
  } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const user = session.user;
  let run = (total && total.run) || cur.run; // текущий тираж
  let req = cur.request;
  ctx.main.innerHTML = `<div class="wrap page narrow pr-page"><h1>${esc(tt('Печатные колоды', 'Printed decks'))}</h1>
    <section class="pr-state" id="pr-order" aria-live="polite" hidden></section>
    <p class="sub pr-lead" id="pr-lead"></p>
    <div id="pr-gauge"></div>
    <p class="small muted pr-price-note">${esc(tt('Цена за одну колоду из 40 карт в твёрдой коробке.', 'Price for one deck of 40 cards in a hard box.'))}<br>${esc(tt('Доставка оплачивается отдельно.', 'Delivery is paid separately.'))}</p>
    <div id="pr-box"></div></div>`;
  const box = ctx.main.querySelector('#pr-box'); const stateEl = ctx.main.querySelector('#pr-order'); // не id="order": ссылка колокольчика #order ведёт к началу страницы
  const lead = ctx.main.querySelector('#pr-lead');
  const drawTop = () => {
    ctx.main.querySelector('#pr-gauge').innerHTML = gaugeHtml(total ? total.decks : null, total && run.status !== 'collecting' ? total.confirmedDecks : null);
    const leadText = run.status === 'confirming' && run.price ? tt(`Идёт подтверждение заказов. Цена за колоду — ${rub(run.price)}.`, `Orders are being confirmed. Price per deck: ${rub(run.price)}.`)
      : run.status === 'closed' ? tt('Сбор на этот тираж завершён: колоды готовы к печати.', 'Collection for this print run is over: the decks are ready to print.')
        : null;
    // 14.12.2026: каждое предложение — с новой строки
    lead.textContent = '';
    const lines = leadText !== null ? [leadText] : [tt('Мы собираем предварительные заявки.', 'We are collecting preliminary requests.'),
      tt('Когда их будет достаточно для запуска тиража, вы получите уведомление с ценой за колоду.', 'When there are enough of them to launch a print run, you will get a notification with the price per deck.')];
    lines.forEach((t, i) => { if (i) lead.appendChild(document.createElement('br')); lead.appendChild(document.createTextNode(t)); });
  };
  drawTop();
  const refreshTop = () => api('/api/print-request/total').then((t) => { if (!ctx.alive()) return; total = t; run = t.run; drawTop(); }).catch(() => {});
  const focusState = () => {
    const head = stateEl.querySelector('.pr-st-head');
    try { window.scrollTo({ top: 0 }); } catch { window.scrollTo(0, 0); }
    if (head) head.focus({ preventScroll: true });
  };
  /** Личный блок: заявка r в тираже rRun; «Подтвердить заказ» — цена, которую человек видит. */
  function showState(r, rRun, focus = true) {
    stateEl.innerHTML = stateHtml(r, rRun); stateEl.hidden = false;
    const c = stateEl.querySelector('#pr-confirm');
    if (c) {
      let busy = false;
      c.addEventListener('click', async () => {
        if (busy) return; // двойное нажатие — одно подтверждение
        busy = true; c.disabled = true; const er = stateEl.querySelector('#pr-cerr'); er.hidden = true;
        try {
          const x = await api(`/api/print-request/${r.id}/confirm`, { method: 'POST', body: { price: rRun.price } });
          if (!ctx.alive()) return;
          if (rRun.current) req = x.request;
          showState(x.request, x.run); refreshTop();
        } catch (x) {
          if (!ctx.alive()) return;
          if (x && x.data && x.data.request && x.data.run) { showState(x.data.request, x.data.run); const e2 = stateEl.querySelector('#pr-cerr'); if (e2) { e2.textContent = errorText(x); e2.hidden = false; } refreshTop(); return; }
          busy = false; c.disabled = false; er.textContent = errorText(x); er.hidden = false;
        }
      });
    }
    if (focus) focusState();
  }
  const ACTIVE = ['new', 'confirmed'];
  function form() {
    const key = { v: newKey() };
    const confirming = run.status === 'confirming' && run.price;
    if (run.status === 'closed') { box.innerHTML = `<p class="pr-next">${esc(tt('Новый сбор откроется позже — заявку можно будет оставить здесь.', 'A new collection will open later — you will be able to leave a request here.'))}</p>`; return; }
    const d = (user && draftGet()) || {};
    box.innerHTML = `<form class="form" id="pf" novalidate>
        <div class="field pr-count"><span id="pf-count-l">${esc(tt('Количество колод', 'Number of decks'))}</span>
          <div class="stepper" role="group" aria-labelledby="pf-count-l"><button class="btn light" type="button" data-step="-1" aria-label="${esc(tt('Уменьшить количество колод', 'Fewer decks'))}">−</button>
          <input name="count" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="5" required aria-labelledby="pf-count-l" value="${esc(String(d.count || 1))}">
          <button class="btn light" type="button" data-step="1" aria-label="${esc(tt('Увеличить количество колод', 'More decks'))}">+</button></div></div>
        <label class="field">${esc(tt('Страна доставки', 'Delivery country'))}<input name="country" required autocomplete="country-name" maxlength="100" value="${esc(d.country || '')}"></label>
        <label class="field">${esc(tt('Город доставки', 'Delivery city'))}<input name="city" required autocomplete="address-level2" maxlength="100" value="${esc(d.city || '')}"></label>
        <label class="field">${esc(tt('Комментарий (по желанию)', 'Comment (optional)'))}<textarea name="comment" rows="2" maxlength="2000" class="pr-grow">${esc(d.comment || '')}</textarea></label>
        ${confirming ? '<div class="pr-offer" id="pf-offer" aria-live="polite"></div>' : ''}
        <p class="small err" id="pf-err" role="alert" hidden></p>
        <button class="btn yellow big wide pr-submit" type="submit">${esc(!user ? tt('Войти и оставить заявку', 'Sign in and leave a request') : confirming ? tt('Подтвердить заказ', 'Confirm the order') : tt('Оставить заявку', 'Leave a request'))}</button></form>`;
    const f = box.querySelector('#pf'); const err = box.querySelector('#pf-err');
    const clamp = (v) => Math.min(10000, Math.max(1, Number.isFinite(v) ? Math.round(v) : 1));
    const offer = () => {
      const o = box.querySelector('#pf-offer'); if (!o) return;
      const n = /^\d+$/.test(f.count.value.trim()) ? Number(f.count.value.trim()) : 0;
      o.innerHTML = `<dl class="pr-st-sum">${row('Цена за колоду', 'Price per deck', rub(run.price))}${n ? row('Сумма за колоды', 'Total for the decks', `${n} × ${rub(run.price)} = ${rub(n * run.price)}`) : ''}</dl>
        <p class="small">${esc(MAY_DROP())}</p><p class="small">${esc(DELIVERY())}</p>`;
    };
    offer(); f.count.addEventListener('input', offer);
    const grow = f.comment; const fit = () => { grow.style.height = 'auto'; grow.style.height = `${grow.scrollHeight + 2}px`; };
    grow.addEventListener('input', fit); requestAnimationFrame(fit);
    f.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => { const v = parseInt(f.count.value, 10); f.count.value = String(clamp((Number.isFinite(v) ? v : 0) + Number(b.dataset.step))); offer(); }));
    let busy = false;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return; // повторное нажатие во время отправки — та же отправка
      const n = f.count.value.trim(); const bad = (m, el) => { err.textContent = m; err.hidden = false; el.focus(); };
      if (!/^\d+$/.test(n) || Number(n) < 1) return bad(tt('Укажите количество колод — целое число от 1.', 'Enter the number of decks — a whole number from 1.'), f.count);
      if (!f.country.value.trim()) return bad(tt('Укажите страну доставки.', 'Enter the delivery country.'), f.country);
      if (!f.city.value.trim()) return bad(tt('Укажите город доставки.', 'Enter the delivery city.'), f.city);
      const vals = { count: Number(n), country: f.country.value, city: f.city.value, comment: f.comment.value };
      if (!user) { // гость: введённое — в эту вкладку, вход по email и возврат к той же форме
        draftSet(vals);
        ctx.navigate('/login?next=' + encodeURIComponent('/print-request' + (ctx.query.get('from') && FROM[ctx.query.get('from')] ? `?from=${ctx.query.get('from')}` : '')));
        return;
      }
      const btn = f.querySelector('[type=submit]'); btn.disabled = true; busy = true; err.hidden = true;
      try {
        const r = await api('/api/print-request', { method: 'POST', body: { ...vals, key: key.v, ...(confirming ? { confirm: true, price: run.price } : {}) } });
        if (!ctx.alive()) return;
        draftSet(null); req = r.request; run = r.run; box.innerHTML = ''; showState(req, r.run); refreshTop();
      } catch (x) {
        if (!ctx.alive()) return;
        busy = false; btn.disabled = false; err.textContent = errorText(x); err.hidden = false; // введённое остаётся в форме
        if (x && x.status === 400) key.v = newKey(); // данные отклонены — следующая отправка новая; при обрыве связи повтор с тем же ключом
        if (x && x.data && x.data.run && (x.data.run.status !== run.status || x.data.run.price !== run.price)) { draftSet(vals); run = x.data.run; refreshTop(); form(); const e2 = box.querySelector('#pf-err'); if (e2) { e2.textContent = errorText(x); e2.hidden = false; } }
      }
    });
  }
  // Прошлый тираж по ссылке из уведомления — его блок; ниже — текущий тираж.
  const past = !pv.run.current && pv.request ? pv : null;
  if (past) showState(past.request, past.run);
  if (req && (ACTIVE.includes(req.status) || req.status === 'lapsed')) { if (!past) showState(req, cur.run); }
  else form();
}

// ---------- экран тиража: администратор и ответственный за печать ----------
const STATE = { new: ['заявка', 'request'], confirmed: ['подтверждён', 'confirmed'], in_run: ['в тираже', 'in the print run'], lapsed: ['вне тиража', 'outside the print run'] };
export const stateText = (r) => {
  const base = tt(...(STATE[r.state] || STATE.new));
  if (r.state === 'confirmed' && r.agreedPrice != null) return `${base} · ${tt(`до ${rub(r.agreedPrice)} за колоду`, `up to ${rub(r.agreedPrice)} per deck`)}`;
  if (r.state === 'in_run' && r.finalPrice != null) return `${base} · ${tt(`${rub(r.finalPrice)} за колоду`, `${rub(r.finalPrice)} per deck`)}`;
  return base;
};
/** Сводка тиража: заявители, колоды в заявках, подтверждённые (когда идёт подтверждение или тираж закрыт). */
export function summaryHtml(d) {
  const s = d.summary; const run = d.run;
  const items = [['Заявителей', 'Applicants', s.applicants], ['Колод в заявках', 'Decks in requests', s.decks]];
  if (run.status !== 'collecting') items.push(['Подтверждено колод', 'Confirmed decks', s.confirmedDecks]);
  if (run.status === 'closed') items.push(['В тираже', 'In the print run', `${run.finalDecks} × ${rub(run.finalPrice)}`]);
  return `<dl class="pr-sum-grid" data-run="${run.id}">${items.map(([ru, en, v]) => `<div><dt>${esc(tt(ru, en))}</dt><dd>${esc(String(v))}</dd></div>`).join('')}</dl>`;
}
/** Список заявок тиража: автор, количество, страна и город, состояние, комментарий; «Написать» — у администратора. */
export function staffListHtml(requests, { canMark }) {
  const contact = (r) => {
    if (r.guest) return `<span class="small">${esc(tt('Гость (заявка до 15.12.2026)', 'Guest (request before 15 Dec 2026)'))} · ${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : '—'}</span>`;
    return `<span class="small">${esc(r.name || '—')}${r.email ? ` · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ` · ${esc(tt('без email', 'no email'))}`}</span>`;
  };
  return requests.length ? `<div class="list adm-rows pr-rows">${requests.map((r) => `<div class="item" style="align-items:flex-start" data-pr="${r.id}"><span class="body">
      <b>${esc(decksText(Number(r.count) || 0))} · ${esc([r.country, r.city].filter(Boolean).join(', ') || '—')} ${demoPill(r.isDemo)}</b>
      ${contact(r)}
      <span class="small muted">№${r.id} · ${esc(fmtDate(r.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }))} · <span class="pr-status" data-state="${esc(r.state)}">${esc(stateText(r))}</span></span>
      ${r.comment || r.note ? `<p class="small" style="margin:4px 0 0;white-space:pre-wrap">${esc(r.comment || r.note)}</p>` : ''}
      ${canMark && r.userId ? `<div class="row" style="margin-top:6px"><a class="btn light sm" href="${u('/admin/messages/' + r.userId)}">${esc(tt('Написать', 'Message'))}</a></div>` : ''}</span></div>`).join('')}</div>`
    : `<p class="empty">${esc(tt('Заявок пока нет.', 'No requests yet.'))}</p>`;
}
/** Прошлые тиражи — ссылки на их состав (тот же экран с ?run=). */
export function runsHtml(d, base) {
  const past = d.runs.filter((r) => r.id !== d.run.id);
  if (!past.length && d.run.current) return '';
  const label = (r) => `${tt('Тираж', 'Print run')} ${r.id}${r.status === 'closed' ? ` · ${fmtDate(r.closedAt, { day: 'numeric', month: 'short', year: 'numeric' })} · ${r.finalDecks} × ${rub(r.finalPrice)}` : ` · ${tt('идёт сбор', 'collecting')}`}`;
  return `<details class="card-ui flat pr-runs"><summary><b>${esc(tt('Тиражи', 'Print runs'))}</b></summary><ul class="pr-staff-list">${d.runs.map((r) => `<li><a href="${u(base + (r.current ? '' : `?run=${r.id}`))}" ${r.id === d.run.id ? 'aria-current="page"' : ''}>${esc(label(r))}</a></li>`).join('')}</ul></details>`;
}
/**
 * Действия администратора с тиражом — рядом со сводкой. Каждое массовое действие — предпросмотр, затем явная отправка или
 * «Отмена» (без отправки). draw(html) — перерисовать панель; reload() — перечитать экран.
 */
export function bindRunPanel(root, d, reload) {
  const panel = root.querySelector('#pr-run-actions'); if (!panel) return;
  const run = d.run; const s = d.summary;
  const base = () => {
    if (run.status === 'closed') {
      return `<div class="row"><button class="btn yellow" type="button" data-act="new">${esc(tt('Открыть сбор на новый тираж', 'Open collection for a new print run'))}</button></div>`;
    }
    const lines = [];
    if (run.status === 'confirming') {
      lines.push(tt(`Цена за колоду — ${rub(run.price)}.`, `Price per deck: ${rub(run.price)}.`));
      lines.push(s.launch ? tt(`Подтверждённых колод хватает для тиража по ${rub(s.launch.price)} за колоду.`, `Confirmed decks are enough for a print run at ${rub(s.launch.price)} per deck.`)
        : tt(`Для тиража по ${rub(run.price)} нужно ещё ${s.need} подтверждённых колод.`, `${s.need} more confirmed decks are needed for a print run at ${rub(run.price)}.`));
    }
    return `${lines.map((l) => `<p class="small" style="margin:0 0 6px">${esc(l)}</p>`).join('')}
      <div class="row pr-run-btns">
        <button class="btn ${run.status === 'confirming' ? 'light' : 'yellow'}" type="button" data-act="ask">${esc(run.status === 'confirming' ? tt('Изменить цену', 'Change the price') : tt('Запросить подтверждение', 'Request confirmation'))}</button>
        ${run.status === 'confirming' ? `<button class="btn yellow" type="button" data-act="launch" ${s.launch ? '' : 'disabled'}>${esc(tt('Колоды готовы к печати', 'Decks are ready to print'))}</button>
          <button class="btn light" type="button" data-act="msg">${esc(tt('Написать подтвердившим', 'Message those who confirmed'))}</button>` : ''}</div>`;
  };
  const draw = (html) => { panel.innerHTML = html; };
  const fail = (x) => { const e = panel.querySelector('[data-err]'); if (e) { e.textContent = errorText(x); e.hidden = false; } panel.querySelectorAll('button').forEach((b) => { b.disabled = false; }); };
  const busyAll = () => panel.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  const cancelBtn = `<button class="btn light" type="button" data-act="cancel">${esc(tt('Отмена', 'Cancel'))}</button>`;
  const errP = '<p class="small err" data-err role="alert" hidden></p>';
  async function askPreview(price) {
    busyAll();
    try {
      const p = await api(`/api/admin/print-runs/${run.id}/ask-preview?price=${price}`);
      draw(`<div class="pr-preview" data-preview="ask"><p><b>${esc(tt('Предварительный просмотр', 'Preview'))}</b></p>
        <label class="field">${esc(tt('Цена за одну колоду', 'Price per deck'))}<select id="pr-ask-price">${[1400, 1200, 1000].map((v) => `<option value="${v}" ${v === p.price ? 'selected' : ''}>${esc(rub(v))}</option>`).join('')}</select></label>
        <dl class="pr-sum-grid">${row('Цена за колоду', 'Price per deck', rub(p.price))}${row('Колод в заявках', 'Decks in requests', String(p.decks))}${row('Получателей', 'Recipients', String(p.recipients))}</dl>
        <p class="small">${esc(tt(`Тираж по ${rub(p.price)} — от ${p.requiredDecks} подтверждённых колод.`, `A print run at ${rub(p.price)} needs ${p.requiredDecks} confirmed decks or more.`))}
          ${p.price < 1400 ? esc(tt(` Закрыть тираж меньше ${p.requiredDecks} колод по более высокой цене без нового согласия людей будет нельзя.`, ` Closing a run below ${p.requiredDecks} decks at a higher price will not be possible without people’s new consent.`)) : ''}</p>
        ${p.reconsent ? `<p class="small">${esc(tt(`Цена выше прежнего согласия у ${p.reconsent} чел.: их колоды не считаются подтверждёнными, пока они не согласятся заново.`, `The price is above the earlier consent of ${p.reconsent} people: their decks do not count as confirmed until they agree again.`))}</p>` : ''}
        <p class="small muted">${esc(tt(`Сообщение: «Цена за колоду — ${rub(p.price)}. Подтвердите ваш заказ»`, `Message: “Price per deck: ${rub(p.price)}. Confirm your order”`))}</p>
        ${errP}<div class="row"><button class="btn yellow" type="button" data-act="ask-send" data-price="${p.price}">${esc(tt('Отправить уведомление', 'Send the notification'))}</button>${cancelBtn}</div></div>`);
      panel.querySelector('#pr-ask-price').addEventListener('change', (e) => askPreview(Number(e.target.value)));
    } catch (x) { draw(base() + errP); fail(x); }
  }
  async function launchPreview(note) {
    busyAll();
    try {
      const p = await api(`/api/admin/print-runs/${run.id}/launch-preview`);
      if (!p.available) { draw(base() + errP); fail({ code: 'print_launch_unavailable' }); return; }
      draw(`<div class="pr-preview" data-preview="launch"><p><b>${esc(tt('Предварительный просмотр', 'Preview'))}</b></p>
        ${note ? `<p class="small err" role="alert">${esc(note)}</p>` : ''}
        <dl class="pr-sum-grid">${row('Подтверждённых колод', 'Confirmed decks', String(p.decks))}${row('Итоговая цена за колоду', 'Final price per deck', rub(p.price))}${row('Получателей', 'Recipients', String(p.recipients))}</dl>
        <p class="small">${esc(tt('Тираж, цена и состав будут зафиксированы, приём заявок на этот тираж закроется.', 'The print run, price and orders will be fixed, and requests for this run will close.'))}</p>
        ${errP}<div class="row"><button class="btn yellow" type="button" data-act="launch-send" data-token="${esc(p.token)}">${esc(tt('Отправить уведомление', 'Send the notification'))}</button>${cancelBtn}</div></div>`);
    } catch (x) { draw(base() + errP); fail(x); }
  }
  let msgKey = newKey();
  async function msgPreview() {
    busyAll();
    try {
      const p = await api(`/api/admin/print-runs/${run.id}/message-preview`);
      draw(`<div class="pr-preview" data-preview="msg"><p><b>${esc(tt('Написать подтвердившим', 'Message those who confirmed'))}</b></p>
        <label class="field">${esc(tt('Текст', 'Text'))}<textarea id="pr-msg" rows="3" maxlength="1000" class="pr-grow"></textarea></label>
        <dl class="pr-sum-grid">${row('Получателей', 'Recipients', String(p.recipients))}</dl>
        ${errP}<div class="row"><button class="btn yellow" type="button" data-act="msg-send" ${p.recipients ? '' : 'disabled'}>${esc(tt('Отправить', 'Send'))}</button>${cancelBtn}</div></div>`);
      const t = panel.querySelector('#pr-msg'); t.addEventListener('input', () => { t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; msgKey = newKey(); });
      t.focus();
    } catch (x) { draw(base() + errP); fail(x); }
  }
  draw(base());
  panel.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'cancel') return draw(base());
    if (act === 'ask') return askPreview(run.status === 'confirming' ? run.price : 1400);
    if (act === 'launch') return launchPreview();
    if (act === 'msg') return msgPreview();
    busyAll();
    try {
      if (act === 'ask-send') { await api(`/api/admin/print-runs/${run.id}/ask`, { method: 'POST', body: { price: Number(b.dataset.price) } }); reload(); }
      else if (act === 'launch-send') {
        try { await api(`/api/admin/print-runs/${run.id}/launch`, { method: 'POST', body: { token: b.dataset.token } }); reload(); }
        catch (x) { if (x && x.status === 409) return launchPreview(errorText(x)); throw x; }
      } else if (act === 'msg-send') {
        const text = panel.querySelector('#pr-msg').value;
        const r = await api(`/api/admin/print-runs/${run.id}/message`, { method: 'POST', body: { text, key: msgKey } });
        draw(base()); actNote(tt(`Отправлено: ${r.recipients}`, `Sent: ${r.recipients}`), { at: panel });
      } else if (act === 'new') { await api('/api/admin/print-runs/new', { method: 'POST' }); reload(); }
    } catch (x) { fail(x); }
  });
}

/** Экран ответственного за печать: /print-requests (у администратора — /admin/decks). Только чтение. */
export async function staffPage(ctx) {
  if (!session.user) return needLogin(ctx.main, tt('Заявки на печатные колоды — для ответственного за печать.', 'Printed deck requests — for the person responsible for printing.'));
  if (!session.user.roles.includes('print') && !session.user.roles.includes('admin')) return noRole(ctx.main, tt('ответственный за печатные колоды', 'responsible for printed decks'));
  ctx.back = session.user.roles.includes('curator') ? { href: u('/curator'), label: tt('Кабинет куратора', 'Curator space') } : null;
  loading(ctx.main);
  const runQ = /^[1-9]\d{0,9}$/.test(ctx.query.get('run') || '') ? `?run=${ctx.query.get('run')}` : '';
  let d;
  try { d = await api('/api/print-requests' + runQ); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  ctx.main.innerHTML = `<div class="wrap page"><h1>${esc(tt('Печатные колоды', 'Printed decks'))}</h1>
    ${summaryHtml(d)}${runsHtml(d, '/print-requests')}${staffListHtml(d.requests, { canMark: false })}</div>`;
}
