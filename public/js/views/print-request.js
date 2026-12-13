// Предварительная заявка на печатную колоду: общая страница /print-request (13.12.2026). 15.12.2026: гость видит тираж и цены и
// входит по коду («Войти и оставить заявку» → /login?next=… → снова здесь, с формой); заявка привязана к аккаунту; действующая
// заявка показывается блоком состояния вместо формы (принята → итоговая стоимость с «Подтвердить заказ» → заказ подтверждён).
// Входы: галерея, меню профиля, кабинет фасилитатора, колокольчик (?from=bell#order); «Назад» — туда, откуда открыли (?from=).
// Здесь же — список заявок для администратора (/admin/decks) и назначенного ответственного за печать (/print-requests).
import { esc, tt, u, api, errorText, fmtDate, ruPlural } from '../util.js';
import { lang } from '../i18n.js';
import { session, needLogin, noRole, loading, failed, demoPill } from '../ui.js';

const FROM = {
  library: ['/library', 'Галерея карт', 'Card gallery'],
  menu: ['/', 'На главную', 'Home'],
  facilitator: ['/facilitator', 'Кабинет фасилитатора', 'Facilitator space'],
  admin: ['/admin/decks', 'Печатные колоды', 'Printed decks'],
  bell: ['/bell', 'Уведомления', 'Notifications'],
};
// Тираж (13.12.2026, макет владельца): рубежи шкалы 0–100 и цена одной колоды по тиражу. Рубеж заказ не запускает.
const MARKS = [30, 50, 100];
const PRICES = [[30, 49, '1 400'], [50, 99, '1 200'], [100, null, '1 000']];
const decksWord = (n) => (lang === 'en' ? (n === 1 ? 'deck' : 'decks') : ruPlural(n, 'колода', 'колоды', 'колод'));
const priceRange = (a, b) => (b ? tt(`${a}–${b} колод`, `${a}–${b} decks`) : tt(`${a} и больше`, `${a} or more`));
/** Блок «колоды в заявках»: число, шкала с рубежами, цены. n — сумма колод (null — не загрузилось). */
export function gaugeHtml(n) {
  const known = Number.isFinite(n); const v = known ? n : 0;
  const fill = Math.min(100, Math.max(0, v));
  const passed = MARKS.filter((m) => v >= m);
  const label = known ? tt(`В предварительных заявках ${v} ${decksWord(v)}. ${passed.length ? `Пройдены рубежи: ${passed.join(', ')}.` : 'Рубеж 30 ещё не пройден.'}`, `Preliminary requests: ${v} ${decksWord(v)}. ${passed.length ? `Milestones reached: ${passed.join(', ')}.` : 'The 30 milestone is not reached yet.'}`)
    : tt('Сумма колод в заявках не загрузилась.', 'The number of decks in requests did not load.');
  const check = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return `<section class="pr-gauge card-ui" aria-label="${esc(tt('Тираж', 'Print run'))}">
    <p class="pr-g-head"><b class="pr-g-n" data-decks>${known ? esc(String(v)) : '—'}</b> <span>${esc(known ? tt(`${decksWord(v)} в заявках`, `${decksWord(v)} requested`) : tt('колод в заявках', 'decks requested'))}</span></p>
    <div class="pr-g-scale" role="img" aria-label="${esc(label)}">
      <div class="pr-g-track"><div class="pr-g-fill" style="width:${fill}%"></div></div>
      ${MARKS.map((m) => `<span class="pr-g-mark ${v >= m ? 'on' : ''}" style="left:${m}%" data-mark="${m}">${v >= m ? check : ''}</span><span class="pr-g-lbl ${v >= m ? 'on' : ''}" style="left:${m}%">${m}</span>`).join('')}
    </div>
    <dl class="pr-g-prices">${PRICES.map(([a, b, p]) => `<div><dt>${esc(priceRange(a, b))}</dt><dd>${esc(p)} ₽</dd></div>`).join('')}</dl>
  </section>`;
}
export const decksText = (n) => (lang === 'en' ? `${n} ${n === 1 ? 'deck' : 'decks'}` : `${n} ${ruPlural(n, 'колода', 'колоды', 'колод')}`);
const newKey = () => {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch { /* */ }
  return Array.from({ length: 24 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('');
};
const ACTIVE = ['new', 'quoted', 'confirmed'];
export const rub = (n) => `${Number(n || 0).toLocaleString('ru-RU').replace(/ |,/g, ' ')} ₽`;
/** «Вы оставили заявку на 5 колод» — склонение по числу (и по-английски). */
export const leftText = (n) => (lang === 'en' ? `You have left a request for ${n} ${n === 1 ? 'deck' : 'decks'}` : `Вы оставили заявку на ${n} ${ruPlural(n, 'колоду', 'колоды', 'колод')}`);
/**
 * Блок состояния заявки (15.12.2026): под заголовком, до подзаголовка и тиража. Заявка принята → можно подтвердить (опубликован
 * расчёт) → заказ подтверждён. Первая строка получает фокус.
 */
function stateHtml(r) {
  const row = (ru, en, v) => `<div><dt>${esc(tt(ru, en))}</dt><dd>${esc(v)}</dd></div>`;
  if (r.status === 'quoted' && r.quote) {
    return `<p class="pr-st-head" tabindex="-1"><b>${esc(tt('Итоговая стоимость заказа', 'Final order cost'))}</b></p>
      <dl class="pr-st-sum">${row('Количество', 'Quantity', decksText(r.count || 0))}${row('Цена за колоду', 'Price per deck', rub(r.quote.pricePerDeck))}${row('Доставка', 'Delivery', rub(r.quote.delivery))}${row('Итого', 'Total', rub(r.quote.total))}</dl>
      <p class="small err" id="pr-cerr" role="alert" hidden></p>
      <button class="btn yellow big wide" type="button" id="pr-confirm">${esc(tt('Подтвердить заказ', 'Confirm the order'))}</button>`;
  }
  if (r.status === 'confirmed') {
    return `<p class="pr-st-head" tabindex="-1"><b>${esc(tt('Заказ подтверждён', 'Order confirmed'))}</b></p>
      <dl class="pr-st-sum">${row('Количество', 'Quantity', decksText(r.count || 0))}${row('Сумма заказа', 'Order total', rub(r.confirmedTotal))}</dl>`;
  }
  return `<p class="pr-st-head" tabindex="-1"><b>${esc(leftText(Number(r.count) || 0))}</b></p>
    <p>${esc(tt('Когда тираж будет готов к запуску, здесь появится итоговая стоимость.', 'When the print run is ready to launch, the final cost will appear here.'))}</p>`;
}

/** Общая страница заявки. */
export async function page(ctx) {
  const from = FROM[ctx.query.get('from')] ? ctx.query.get('from') : 'library';
  const [bh, bru, ben] = FROM[from];
  ctx.back = { href: u(bh), label: tt(bru, ben) };
  loading(ctx.main);
  let d; let total = null;
  try {
    const [a, t] = await Promise.all([api('/api/print-request'), api('/api/print-request/total').catch(() => null)]);
    d = a; total = t ? t.decks : null;
  } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  let req = d.request; const user = session.user;
  const title = lang === 'en' ? esc('Request for printed decks') : `${esc('Заявка на')}<br>${esc('печатные колоды')}`;
  ctx.main.innerHTML = `<div class="wrap page narrow pr-page"><h1>${title}</h1>
    <section class="pr-state" id="pr-order" aria-live="polite" hidden></section>
    <p class="sub pr-lead">${esc(tt('Мы собираем предварительные заявки. Сроки печати ещё не определены.', 'We are collecting preliminary requests. Printing dates have not been set yet.'))}</p>
    <div id="pr-gauge">${gaugeHtml(total)}</div>
    <p class="small muted pr-price-note">${esc(tt('Цена за одну колоду из 40 карт в твёрдой коробке. Доставка оплачивается отдельно.', 'Price per deck of 40 cards in a hard box. Delivery is paid separately.'))}</p>
    <p class="pr-next">${esc(tt('Когда тираж будет готов к запуску, мы проверим доставку в ваш город и сообщим итоговую стоимость.', 'When the print run is ready to launch, we will check delivery to your city and tell you the final cost.'))}</p>
    <div id="pr-box"></div></div>`;
  const box = ctx.main.querySelector('#pr-box'); const stateEl = ctx.main.querySelector('#pr-order'); // не id="order": ссылка колокольчика #order ведёт к началу страницы, а не прокручивает к блоку
  const refreshGauge = () => api('/api/print-request/total').then((t) => { const g = ctx.main.querySelector('#pr-gauge'); if (g && ctx.alive()) g.innerHTML = gaugeHtml(t.decks); }).catch(() => {});
  /** Действующая заявка — блок состояния вместо формы; фокус на первую строку, страница — к началу. */
  function showState() {
    stateEl.innerHTML = stateHtml(req); stateEl.hidden = false; box.innerHTML = '';
    const c = stateEl.querySelector('#pr-confirm');
    if (c) {
      let busy = false;
      c.addEventListener('click', async () => {
        if (busy) return; // двойное нажатие — одно подтверждение
        busy = true; c.disabled = true; const er = stateEl.querySelector('#pr-cerr'); er.hidden = true;
        try {
          const r = await api(`/api/print-request/${req.id}/confirm`, { method: 'POST', body: { version: req.quote.version } });
          if (!ctx.alive()) return;
          req = r.request; showState();
        } catch (x) {
          if (!ctx.alive()) return;
          if (x && x.data && x.data.request) { req = x.data.request; showState(); const e2 = stateEl.querySelector('#pr-cerr'); if (e2) { e2.textContent = errorText(x); e2.hidden = false; } return; }
          busy = false; c.disabled = false; er.textContent = errorText(x); er.hidden = false;
        }
      });
    }
    const head = stateEl.querySelector('.pr-st-head');
    try { window.scrollTo({ top: 0 }); } catch { window.scrollTo(0, 0); }
    if (head) head.focus({ preventScroll: true });
  }
  /** Гость: тираж и цены видны, вместо формы — вход по коду с возвратом сюда. */
  function guest() {
    const back = '/print-request' + (ctx.query.get('from') && FROM[ctx.query.get('from')] ? `?from=${ctx.query.get('from')}` : '');
    box.innerHTML = `<a class="btn yellow big wide pr-submit" id="pr-login" href="${esc(u('/login?next=' + encodeURIComponent(back)))}">${esc(tt('Войти и оставить заявку', 'Sign in and leave a request'))}</a>`;
  }
  function form() {
    const key = { v: newKey() };
    box.innerHTML = `<form class="form" id="pf" novalidate>
        <div class="field pr-count"><span id="pf-count-l">${esc(tt('Количество колод', 'Number of decks'))}</span>
          <div class="stepper" role="group" aria-labelledby="pf-count-l"><button class="btn light" type="button" data-step="-1" aria-label="${esc(tt('Уменьшить количество колод', 'Fewer decks'))}">−</button>
          <input name="count" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="5" required aria-labelledby="pf-count-l" value="1">
          <button class="btn light" type="button" data-step="1" aria-label="${esc(tt('Увеличить количество колод', 'More decks'))}">+</button></div></div>
        <label class="field">${esc(tt('Страна доставки', 'Delivery country'))}<input name="country" required autocomplete="country-name" maxlength="100"></label>
        <label class="field">${esc(tt('Город доставки', 'Delivery city'))}<input name="city" required autocomplete="address-level2" maxlength="100"></label>
        <label class="field">${esc(tt('Комментарий (по желанию)', 'Comment (optional)'))}<textarea name="comment" rows="3" maxlength="2000"></textarea></label>
        <p class="small err" id="pf-err" role="alert" hidden></p>
        <button class="btn yellow big wide pr-submit" type="submit">${esc(tt('Оставить заявку', 'Leave a request'))}</button></form>`;
    const f = box.querySelector('#pf'); const err = box.querySelector('#pf-err');
    const clamp = (v) => Math.min(10000, Math.max(1, Number.isFinite(v) ? Math.round(v) : 1));
    f.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => { const v = parseInt(f.count.value, 10); f.count.value = String(clamp((Number.isFinite(v) ? v : 0) + Number(b.dataset.step))); }));
    let busy = false;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (busy) return; // повторное нажатие во время отправки — та же отправка
      const n = f.count.value.trim(); const bad = (m, el) => { err.textContent = m; err.hidden = false; el.focus(); };
      if (!/^\d+$/.test(n) || Number(n) < 1) return bad(tt('Укажите количество колод — целое число от 1.', 'Enter the number of decks — a whole number from 1.'), f.count);
      if (!f.country.value.trim()) return bad(tt('Укажите страну доставки.', 'Enter the delivery country.'), f.country);
      if (!f.city.value.trim()) return bad(tt('Укажите город доставки.', 'Enter the delivery city.'), f.city);
      const btn = f.querySelector('[type=submit]'); btn.disabled = true; busy = true; err.hidden = true;
      try {
        const r = await api('/api/print-request', { method: 'POST', body: { count: Number(n), country: f.country.value, city: f.city.value, comment: f.comment.value, key: key.v } });
        if (!ctx.alive()) return;
        req = r.request; showState(); refreshGauge();
      } catch (x) {
        busy = false; btn.disabled = false; err.textContent = errorText(x); err.hidden = false;
        if (x && x.status === 401) { guest(); return; }
        if (x && x.status === 400) key.v = newKey(); // данные отклонены — следующая отправка новая; при обрыве связи повтор с тем же ключом
      }
    });
  }
  if (req && ACTIVE.includes(req.status)) showState();
  else if (user) form();
  else guest();
}

const STATUS = { new: ['новая', 'new'], quoted: ['расчёт отправлен', 'cost sent'], confirmed: ['подтверждена', 'confirmed'], done: ['обработана', 'done'] };
export const statusText = (st) => tt(...(STATUS[st] || STATUS.new));
/**
 * Список заявок (администратор и ответственный за печать): количество, страна, город, комментарий, контакт заявителя (имя и
 * email аккаунта), статус и суммы. canMark — администратор: расчёт (цена за колоду, доставка → «Сохранить»), «Опубликовать
 * расчёт», «Написать» в приложении, «Отметить обработанной». Ответственный за печать — только чтение.
 */
export function staffListHtml(requests, { canMark }) {
  const total = requests.reduce((n, r) => n + (r.status === 'done' ? 0 : Number(r.count) || 0), 0);
  const contact = (r) => {
    if (r.guest) return `<span class="small">${esc(tt('Гость (заявка до 15.12.2026)', 'Guest (request before 15 Dec 2026)'))} · ${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : '—'}</span>`;
    return `<span class="small">${esc(r.name || '—')}${r.email ? ` · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ` · ${esc(tt('без email', 'no email'))}`}</span>`;
  };
  const sums = (r) => {
    const parts = [];
    if (r.status === 'confirmed' || (r.status === 'done' && r.confirmedTotal != null)) parts.push(tt(`подтверждено: ${rub(r.confirmedTotal)}`, `confirmed: ${rub(r.confirmedTotal)}`));
    if (r.quote) parts.push(tt(`расчёт: ${rub(r.quote.pricePerDeck)} за колоду + доставка ${rub(r.quote.delivery)} = ${rub(r.quote.total)}`, `cost: ${rub(r.quote.pricePerDeck)} per deck + delivery ${rub(r.quote.delivery)} = ${rub(r.quote.total)}`));
    return parts.length ? `<span class="small pr-sums">${esc(parts.join(' · '))}</span>` : '';
  };
  const quoteForm = (r) => {
    if (!canMark || r.guest || r.status === 'confirmed' || r.status === 'done') return '';
    const dr = r.draft || {}; const saved = dr.pricePerDeck != null && dr.delivery != null;
    const same = r.quote && saved && r.quote.pricePerDeck === dr.pricePerDeck && r.quote.delivery === dr.delivery && r.quote.total === dr.total;
    return `<form class="pr-quote" data-quote="${r.id}" novalidate>
      <label class="field">${esc(tt('Цена за колоду, ₽', 'Price per deck, ₽'))}<input name="price" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="9" value="${dr.pricePerDeck != null ? esc(String(dr.pricePerDeck)) : ''}"></label>
      <label class="field">${esc(tt('Доставка, ₽', 'Delivery, ₽'))}<input name="delivery" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="9" value="${dr.delivery != null ? esc(String(dr.delivery)) : ''}"></label>
      <button class="btn light sm" type="submit">${esc(tt('Сохранить', 'Save'))}</button>
      ${saved ? `<span class="small">${esc(tt(`Итог: ${rub(dr.total)}`, `Total: ${rub(dr.total)}`))}</span>` : ''}
      <button class="btn yellow sm" type="button" data-publish="${r.id}" ${saved && !same ? '' : 'disabled'}>${esc(tt('Опубликовать расчёт', 'Publish the cost'))}</button>
      <p class="small err" data-qerr role="alert" hidden></p></form>`;
  };
  return `<p class="muted" style="margin-top:0">${esc(tt(`Заявок: ${requests.length}${total ? ` · колод в действующих: ${total}` : ''}`, `Requests: ${requests.length}${total ? ` · decks in active requests: ${total}` : ''}`))}</p>
    ${requests.length ? `<div class="list adm-rows">${requests.map((r) => `<div class="item ${r.status === 'new' ? 'unread' : ''}" style="align-items:flex-start" data-pr="${r.id}"><span class="body">
      <b>${esc(decksText(Number(r.count) || 0))} · ${esc([r.country, r.city].filter(Boolean).join(', ') || '—')} ${demoPill(r.isDemo)}</b>
      ${contact(r)}
      <span class="small muted">№${r.id} · ${esc(fmtDate(r.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }))} · <span class="pr-status" data-status="${esc(r.status)}">${esc(statusText(r.status))}</span></span>
      ${sums(r)}
      ${r.comment || r.note ? `<p class="small" style="margin:4px 0 0;white-space:pre-wrap">${esc(r.comment || r.note)}</p>` : ''}
      ${quoteForm(r)}
      ${canMark ? `<div class="row" style="margin-top:6px">${r.userId ? `<a class="btn light sm" href="${u('/admin/messages/' + r.userId)}">${esc(tt('Написать', 'Message'))}</a>` : ''}
        ${r.status !== 'done' ? `<button class="btn light sm" type="button" data-pdone="${r.id}">${esc(tt('Отметить обработанной', 'Mark as done'))}</button>` : ''}</div>` : ''}</span></div>`).join('')}</div>`
    : `<p class="empty">${esc(tt('Заявок пока нет.', 'No requests yet.'))}</p>`}`;
}
/** Обработчики расчёта в списке администратора: «Сохранить» и «Опубликовать расчёт»; после ответа — список заново. */
export function bindQuotes(root, rerender) {
  root.querySelectorAll('form[data-quote]').forEach((f) => {
    const id = f.dataset.quote; const er = f.querySelector('[data-qerr]');
    const fail = (x) => { er.textContent = errorText(x); er.hidden = false; f.querySelectorAll('button').forEach((b) => { b.disabled = false; }); };
    let busy = false;
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); if (busy) return; busy = true; er.hidden = true;
      f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try { await api(`/api/admin/print-requests/${id}/quote`, { method: 'POST', body: { pricePerDeck: f.price.value.trim(), delivery: f.delivery.value.trim() } }); rerender(); } catch (x) { busy = false; fail(x); }
    });
    const pub = f.querySelector('[data-publish]');
    pub.addEventListener('click', async () => {
      if (busy) return; busy = true; er.hidden = true;
      f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try { await api(`/api/admin/print-requests/${id}/publish`, { method: 'POST' }); rerender(); } catch (x) { busy = false; fail(x); }
    });
    // правка сумм — «Опубликовать» ждёт сохранения
    f.querySelectorAll('input').forEach((i) => i.addEventListener('input', () => { pub.disabled = true; }));
  });
}

/** Экран ответственного за печать: /print-requests (у администратора — /admin/decks). */
export async function staffPage(ctx) {
  if (!session.user) return needLogin(ctx.main, tt('Заявки на печатные колоды — для ответственного за печать.', 'Printed deck requests — for the person responsible for printing.'));
  if (!session.user.roles.includes('print') && !session.user.roles.includes('admin')) return noRole(ctx.main, tt('ответственный за печатные колоды', 'responsible for printed decks'));
  ctx.back = session.user.roles.includes('curator') ? { href: u('/curator'), label: tt('Кабинет куратора', 'Curator space') } : null;
  loading(ctx.main);
  let d;
  try { d = await api('/api/print-requests'); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  ctx.main.innerHTML = `<div class="wrap page"><h1>${esc(tt('Заявки на печатные колоды', 'Printed deck requests'))}</h1>${staffListHtml(d.requests, { canMark: false })}</div>`;
}
