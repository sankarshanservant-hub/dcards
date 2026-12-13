// Предварительная заявка на печатную колоду (13.12.2026): общая страница /print-request — гостю (с email для связи) и вошедшему
// любой роли. Входы: галерея (после сетки), меню профиля, кабинет фасилитатора; «Назад» ведёт туда, откуда открыли (?from=).
// Здесь же — список заявок для администратора (/admin/decks) и назначенного ответственного за печать (/print-requests).
import { esc, tt, u, api, errorText, fmtDate, ruPlural } from '../util.js';
import { lang } from '../i18n.js';
import { session, needLogin, noRole, loading, failed, demoPill } from '../ui.js';

const FROM = {
  library: ['/library', 'Галерея карт', 'Card gallery'],
  menu: ['/', 'На главную', 'Home'],
  facilitator: ['/facilitator', 'Кабинет фасилитатора', 'Facilitator space'],
  admin: ['/admin/decks', 'Печатные колоды', 'Printed decks'],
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
const summaryHtml = (r) => `<div class="pr-sum"><b>${esc(tt('Ваша заявка', 'Your request'))}</b>
  <span>${esc(decksText(r.count || 0))} · ${esc([r.city, r.country].filter(Boolean).join(', '))}</span>
  ${r.comment ? `<span class="small muted" style="white-space:pre-wrap">${esc(r.comment)}</span>` : ''}
  ${r.email ? `<span class="small muted">${esc(tt('Email для связи:', 'Contact email:'))} ${esc(r.email)}</span>` : ''}
  <span class="small muted">${esc(tt('Отправлена', 'Sent'))} ${esc(fmtDate(r.createdAt, { day: 'numeric', month: 'long', year: 'numeric' }))} · ${esc(r.status === 'new' ? tt('предварительная заявка', 'preliminary request') : tt('обработана', 'processed'))}</span></div>`;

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
    <p class="sub pr-lead">${esc(tt('Мы собираем предварительные заявки. Сроки печати ещё не определены', 'We are collecting preliminary requests. Printing dates have not been set yet'))}</p>
    <div id="pr-gauge">${gaugeHtml(total)}</div>
    <p class="small muted pr-price-note">${esc(tt('Цена за одну колоду из 40 карт в твёрдой коробке. Доставка оплачивается отдельно.', 'Price per deck of 40 cards in a hard box. Delivery is paid separately.'))}</p>
    <p class="pr-next">${esc(tt('Когда тираж будет готов к запуску, мы проверим доставку в ваш город, сообщим итоговую стоимость и попросим подтвердить заказ в приложении.', 'When the print run is ready to launch, we will check delivery to your city, tell you the final cost and ask you to confirm the order in the app.'))}</p>
    <div id="pr-box"></div></div>`;
  const box = ctx.main.querySelector('#pr-box');
  const contactHtml = () => (user
    ? `<p class="small pr-contact" id="pf-contact">${esc(tt('Как с вами свяжутся: в этом приложении — уведомлением (колокольчик) и в «Написать администрации»', 'How we will contact you: in this app — a notification (the bell) and in “Contact the administration”'))}${d.contact && d.contact.email ? esc(tt(`, а также на email аккаунта ${d.contact.email}.`, `, and at your account email ${d.contact.email}.`)) : '.'}</p>`
    : `<p class="small pr-contact" id="pf-contact">${esc(tt('Как с вами свяжутся: ответ придёт на email, который вы укажете. Входить в приложение не нужно.', 'How we will contact you: the reply will come to the email you enter. You do not need to sign in.'))}</p>`);
  const done = () => {
    box.innerHTML = `<div class="pr-done card-ui flat stack" role="status" tabindex="-1"><p style="margin:0"><b>${esc(tt('Заявка на печатную колоду принята', 'Printed deck request received'))}</b></p>
      <p style="margin:0">${esc(user ? tt('Мы сообщим вам в этом приложении, когда появится возможность заказать печатные колоды, и уточним доставку в ваш город.', 'We will let you know in this app when printed decks become available to order and will check delivery to your city.')
        : tt('Мы напишем на указанный email, когда появится возможность заказать печатные колоды, и уточним доставку в ваш город.', 'We will write to the email you entered when printed decks become available to order and will check delivery to your city.'))}</p></div>
      ${summaryHtml(req)}
      ${req.status === 'new' ? `<div class="row"><button class="btn light sm" type="button" id="pr-edit">${esc(tt('Изменить заявку', 'Edit the request'))}</button></div>` : ''}`;
    const e = box.querySelector('#pr-edit'); if (e) e.addEventListener('click', form);
    const st = box.querySelector('.pr-done'); st.focus({ preventScroll: true });
  };
  function form() {
    const cur = req && req.status === 'new' ? req : {};
    let key = newKey();
    box.innerHTML = `${cur.id ? `<p class="small muted">${esc(tt('Ваша предварительная заявка уже есть — отправка обновит её.', 'You already have a preliminary request — sending will update it.'))}</p>` : ''}
      <form class="form" id="pf" novalidate>
        <div class="field pr-count"><span id="pf-count-l">${esc(tt('Количество колод', 'Number of decks'))}</span>
          <div class="stepper" role="group" aria-labelledby="pf-count-l"><button class="btn light" type="button" data-step="-1" aria-label="${esc(tt('Уменьшить количество колод', 'Fewer decks'))}">−</button>
          <input name="count" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="5" required aria-labelledby="pf-count-l" value="${esc(cur.count != null ? String(cur.count) : '1')}">
          <button class="btn light" type="button" data-step="1" aria-label="${esc(tt('Увеличить количество колод', 'More decks'))}">+</button></div></div>
        <label class="field">${esc(tt('Страна доставки', 'Delivery country'))}<input name="country" required autocomplete="country-name" maxlength="100" value="${esc(cur.country || '')}"></label>
        <label class="field">${esc(tt('Город доставки', 'Delivery city'))}<input name="city" required autocomplete="address-level2" maxlength="100" value="${esc(cur.city || '')}"></label>
        <label class="field">${esc(tt('Комментарий (по желанию)', 'Comment (optional)'))}<textarea name="comment" rows="3" maxlength="2000">${esc(cur.comment || '')}</textarea></label>
        ${user ? '' : `<label class="field">${esc(tt('Email для связи', 'Contact email'))}<input name="email" type="email" required autocomplete="email" maxlength="200" aria-describedby="pf-contact" value="${esc(cur.email || '')}"></label>`}
        ${contactHtml()}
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
      if (!user && !f.email.value.trim()) return bad(tt('Укажите email — на него придёт ответ.', 'Enter your email — the reply will come there.'), f.email);
      if (!user && !f.email.checkValidity()) return bad(tt('Проверьте email.', 'Check the email address.'), f.email);
      const btn = f.querySelector('[type=submit]'); btn.disabled = true; busy = true; err.hidden = true;
      try {
        const body = { count: Number(n), country: f.country.value, city: f.city.value, comment: f.comment.value, key };
        if (!user) body.email = f.email.value;
        const r = await api('/api/print-request', { method: 'POST', body });
        if (!ctx.alive()) return;
        req = r.request; done();
        api('/api/print-request/total').then((t) => { const g = ctx.main.querySelector('#pr-gauge'); if (g && ctx.alive()) g.innerHTML = gaugeHtml(t.decks); }).catch(() => {});
      } catch (x) {
        busy = false; btn.disabled = false; err.textContent = errorText(x); err.hidden = false;
        if (x && x.status === 400) key = newKey(); // данные отклонены — следующая отправка новая; при обрыве связи повтор с тем же ключом
      }
    });
  }
  form();
  if (req && req.status === 'new') box.insertAdjacentHTML('afterbegin', summaryHtml(req));
}

/** Список заявок (администратор и ответственный за печать): количество, страна, город, комментарий, как связаться. */
export function staffListHtml(requests, { canMark }) {
  const total = requests.reduce((n, r) => n + (Number(r.count) || 0), 0);
  const contact = (r) => {
    if (r.guest) return `<span class="small">${esc(tt('Гость', 'Guest'))} · ${r.email ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : '—'}</span>`;
    return `<span class="small">${esc(r.name || '—')}${r.email ? ` · <a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : ` · ${esc(tt('без email — связь в приложении через администратора', 'no email — contact in the app via the administrator'))}`}</span>`;
  };
  return `<p class="muted" style="margin-top:0">${esc(tt(`Заявок: ${requests.length}${total ? ` · колод всего: ${total}` : ''}`, `Requests: ${requests.length}${total ? ` · decks in total: ${total}` : ''}`))}</p>
    <p class="small muted">${esc(tt('Предварительные заявки: печатных колод пока нет, сроки не определены.', 'Preliminary requests: there are no printed decks yet and no dates.'))}</p>
    ${requests.length ? `<div class="list adm-rows">${requests.map((r) => `<div class="item ${r.status === 'new' ? 'unread' : ''}" style="align-items:flex-start" data-pr="${r.id}"><span class="body">
      <b>${esc(decksText(Number(r.count) || 0))} · ${esc([r.country, r.city].filter(Boolean).join(', ') || '—')} ${demoPill(r.isDemo)}</b>
      ${contact(r)}
      <span class="small muted">№${r.id} · ${esc(fmtDate(r.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }))} · ${esc(r.status === 'new' ? tt('новая', 'new') : tt('обработана', 'done'))}</span>
      ${r.comment || r.note ? `<p class="small" style="margin:4px 0 0;white-space:pre-wrap">${esc(r.comment || r.note)}</p>` : ''}
      ${canMark ? `<div class="row" style="margin-top:6px">${r.userId ? `<a class="btn light sm" href="${u('/admin/messages/' + r.userId)}">${esc(tt('Написать в приложении', 'Message in the app'))}</a>` : ''}
        ${r.status === 'new' ? `<button class="btn light sm" type="button" data-pdone="${r.id}">${esc(tt('Отметить обработанной', 'Mark as done'))}</button>` : ''}</div>` : ''}</span></div>`).join('')}</div>`
    : `<p class="empty">${esc(tt('Заявок пока нет.', 'No requests yet.'))}</p>`}`;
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
