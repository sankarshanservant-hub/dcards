// 15.12.2026: «Заявка на печатные колоды» — тексты, гость входит по коду и возвращается к форме, блок состояния заявки, расчёт
// администратора для двух участников с разной доставкой → уведомление → «Подтвердить заказ», ответственные (добавить по email,
// доступ, отзыв), сообщение автору заявки в приложении, EN.
// Запуск: NODE_PATH=/opt/node-tools/node_modules B=http://localhost:42xx ADMIN_PASSWORD=<пароль владельца> DB=<DATA_DIR>/dcards.sqlite OUT=/папка/ node print-order.js
// Сервер — локальный, своя пустая DATA_DIR, без SMTP_URL (код входа — на экране как демо). Почты — *@example.org.
const { chromium, devices } = require('playwright');
const { DatabaseSync } = require('node:sqlite');
const B = process.env.B || 'http://localhost:4271'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || '';
const db = new DatabaseSync(process.env.DB);
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };
const VP = { iphone: devices['iPhone 13'], desktop: { viewport: { width: 1363, height: 936 } } };
const LEAD = 'Мы собираем предварительные заявки. Сроки печати ещё не определены.';
const NEXT = 'Когда тираж будет готов к запуску, мы проверим доставку в ваш город и сообщим итоговую стоимость.';
const ACCEPT_SUB = 'Когда тираж будет готов к запуску, здесь появится итоговая стоимость.';

async function ctxFor(br, kind, locale = 'ru-RU') {
  const c = await br.newContext({ ...VP[kind], locale });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  return { c, p, errs };
}
async function apiLogin(c, email, name) {
  const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
  const r2 = await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name } });
  return (await r2.json()).user;
}
/** Вход через экран входа: email → код (демо: на экране) → имя у нового аккаунта. */
async function uiLogin(p, email, name) {
  await p.waitForSelector('#f1'); await p.fill('#f1 [name=email]', email); await p.click('#f1 [type=submit]');
  await p.waitForSelector('#f2'); const code = (await p.locator('.notice.demo b').last().innerText()).trim();
  await p.fill('#f2 [name=code]', code); await p.click('#f2 [type=submit]');
  if (name) { await p.waitForSelector('#f3'); await p.fill('#f3 [name=name]', name); await p.click('#f3 [type=submit]'); }
}
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const txt = async (p, sel) => (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ').trim();
const rowsOf = (email) => db.prepare('SELECT p.* FROM print_requests p JOIN users u ON u.id = p.user_id WHERE u.email = ?').all(email);
async function fillForm(p, n, city) {
  await p.fill('#pf [name=count]', String(n)); await p.fill('#pf [name=country]', 'Россия'); await p.fill('#pf [name=city]', city);
}
/** Двойное нажатие «Оставить заявку» — одна отправка. */
async function submitTwice(p) {
  await p.evaluate(() => { const f = document.querySelector('#pf'); const b = f.querySelector('[type=submit]'); f.requestSubmit(b); f.requestSubmit(b); b.click(); });
  await p.waitForSelector('.pr-state:not([hidden])');
}
async function stateChecks(p, kind, n, word) {
  const head = await txt(p, '.pr-state .pr-st-head');
  ok(head === `Вы оставили заявку на ${n} ${word}`, `${kind}: блок «${head}»`);
  ok(await p.locator('.pr-st-head b').count() === 1, `${kind}: первая строка полужирная`);
  ok((await txt(p, '.pr-state')).includes(ACCEPT_SUB), `${kind}: подпись блока «${ACCEPT_SUB}»`);
  ok(await p.locator('.pr-state button, .pr-state a').count() === 0, `${kind}: в принятой заявке кнопок нет`);
  ok(await p.evaluate(() => document.activeElement && document.activeElement.classList.contains('pr-st-head')), `${kind}: фокус на первой строке блока`);
  ok(await p.evaluate(() => window.scrollY) === 0, `${kind}: страница прокручена к началу`);
  ok(await p.locator('#pf').count() === 0, `${kind}: формы нет — вместо неё блок`);
  const order = await p.evaluate(() => ['h1', '.pr-state', '.pr-lead', '.pr-gauge'].map((s) => document.querySelector(s).getBoundingClientRect().top));
  ok(order.every((t, i) => i === 0 || t > order[i - 1]), `${kind}: блок под заголовком, до подзаголовка и тиража`);
  ok(await p.locator('.pr-state').evaluate((e) => getComputedStyle(e).borderTopColor) === 'rgb(246, 194, 60)', `${kind}: жёлтая обводка блока`);
}

(async () => {
  const br = await chromium.launch();
  const admin = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' });
  ok((await admin.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } })).ok(), 'вход владельца');
  const ap = await admin.newPage(); const aErrs = []; ap.on('pageerror', (e) => aErrs.push(e.message));
  const buyers = {};

  for (const kind of ['iphone', 'desktop']) {
    // ---- гость по прямой ссылке: тексты, без формы и контактов ----
    const g = await ctxFor(br, kind);
    await g.p.goto(B + '/print-request'); await g.p.waitForSelector('#pr-login');
    ok(await txt(g.p, '.pr-lead') === LEAD, `${kind}: подзаголовок ровно «${LEAD}»`);
    ok(await txt(g.p, '.pr-next') === NEXT, `${kind}: под шкалой ровно «${NEXT}»`);
    ok(await g.p.locator('.pr-next').evaluate((e) => getComputedStyle(e).color) === 'rgb(255, 255, 255)', `${kind}: это предложение — белым`);
    const page = await txt(g.p, '.pr-page');
    ok(!/Как с вами свяжутся/.test(page) && await g.p.locator('[name=email]').count() === 0, `${kind}: нет «Как с вами свяжутся» и поля email`);
    ok(/1 400 ₽/.test(page) && /Доставка оплачивается отдельно/.test(page) && await g.p.locator('.pr-gauge').count() === 1, `${kind}: гость видит тираж, цены и условия`);
    ok(await txt(g.p, '#pr-login') === 'Войти и оставить заявку' && await g.p.locator('#pf').count() === 0, `${kind}: вместо формы — «Войти и оставить заявку»`);
    ok(await g.p.locator('.pr-state:not([hidden])').count() === 0, `${kind}: у гостя блока заявки нет`);
    ok(await noHScroll(g.p), `${kind}: гость — без горизонтальной прокрутки`);
    await g.p.screenshot({ path: OUT + `po-guest-${kind}.png`, fullPage: true });
    // отмена входа: на экране входа — «Назад» браузера; и после запроса кода — тоже без заявки
    await g.p.click('#pr-login'); await g.p.waitForURL(/\/login\?next=/);
    await g.p.goBack(); await g.p.waitForSelector('#pr-login');
    ok(/\/print-request$/.test(g.p.url()), `${kind}: отмена входа — снова страница заявки гостя`);
    await g.p.click('#pr-login'); await g.p.waitForSelector('#f1'); await g.p.fill('#f1 [name=email]', `po-cancel-${kind}@example.org`); await g.p.click('#f1 [type=submit]'); await g.p.waitForSelector('#f2');
    await g.p.goBack(); await g.p.waitForSelector('#pr-login');
    ok(rowsOf(`po-cancel-${kind}@example.org`).length === 0 && await g.p.locator('#pf').count() === 0, `${kind}: отменённый вход — заявки нет`);
    ok(!g.errs.length, `${kind}: гость — без ошибок JS ${g.errs.join('; ')}`);
    await g.c.close();

    // ---- новый участник из галереи: первый вход по коду → возврат с формой → одна заявка ----
    const n = await ctxFor(br, kind); const newEmail = `po-new-${kind}@example.org`;
    await n.p.goto(B + '/library'); await n.p.waitForSelector('.gallery-end');
    await n.p.click('.gallery-end .btn.yellow'); await n.p.waitForSelector('#pr-login');
    await n.p.click('#pr-login'); await uiLogin(n.p, newEmail, `Новый ${kind}`);
    await n.p.waitForSelector('#pf');
    ok(/\/print-request\?from=library$/.test(n.p.url()), `${kind}: после первого входа — снова страница заявки из галереи (${new URL(n.p.url()).pathname + new URL(n.p.url()).search})`);
    const formTxt = await txt(n.p, '#pf');
    ok(!/Как с вами свяжутся/.test(formTxt) && await n.p.locator('#pf [name=email]').count() === 0, `${kind}: форма без контактов и email`);
    const lastTwo = await n.p.evaluate(() => { const els = [...document.querySelectorAll('#pf > *')].filter((e) => !e.hidden); return els.slice(-2).map((e) => e.name || e.className); });
    ok(/comment/.test(await n.p.evaluate(() => { const els = [...document.querySelectorAll('#pf > *')].filter((e) => !e.hidden); return els[els.length - 2].innerHTML; })) && /pr-submit/.test(lastTwo[1]), `${kind}: после комментария — сразу «Оставить заявку»`);
    ok(rowsOf(newEmail).length === 0, `${kind}: вход сам заявку не создал`);
    await fillForm(n.p, 2, `Новый-${kind}`); await submitTwice(n.p);
    await stateChecks(n.p, kind, 2, 'колоды');
    ok(rowsOf(newEmail).length === 1, `${kind}: двойное нажатие — одна заявка`);
    ok(await noHScroll(n.p), `${kind}: блок — без горизонтальной прокрутки`);
    await n.p.screenshot({ path: OUT + `po-accepted-${kind}.png`, fullPage: true });
    // перезагрузка и повторный вход — блок на месте, формы нет
    await n.p.reload(); await n.p.waitForSelector('.pr-state:not([hidden])');
    ok(await txt(n.p, '.pr-st-head') === 'Вы оставили заявку на 2 колоды' && await n.p.locator('#pf').count() === 0, `${kind}: после перезагрузки — блок, формы нет`);
    await n.c.clearCookies(); await n.p.goto(B + '/print-request'); await n.p.waitForSelector('#pr-login');
    await n.p.click('#pr-login'); await uiLogin(n.p, newEmail, null);
    await n.p.waitForSelector('.pr-state:not([hidden])');
    ok(await txt(n.p, '.pr-st-head') === 'Вы оставили заявку на 2 колоды' && await n.p.locator('#pf').count() === 0, `${kind}: повторный вход — блок, формы нет`);
    ok(!n.errs.length, `${kind}: новый участник — без ошибок JS ${n.errs.join('; ')}`);
    buyers[`new-${kind}`] = { ctx: n, email: newEmail, count: 2 };

    // ---- существующий участник: повторный вход (без шага «Имя») по прямой ссылке → 5 колод ----
    const ex = await ctxFor(br, kind); const exEmail = `po-old-${kind}@example.org`;
    const pre = await br.newContext(); await apiLogin(pre, exEmail, `Прежний ${kind}`); await pre.close();
    await ex.p.goto(B + '/print-request'); await ex.p.click('#pr-login'); await uiLogin(ex.p, exEmail, null);
    await ex.p.waitForSelector('#pf');
    ok(/\/print-request$/.test(ex.p.url()), `${kind}: повторный вход существующего — возврат к форме`);
    await fillForm(ex.p, 5, `Прежний-${kind}`); await ex.p.click('#pf [type=submit]'); await ex.p.waitForSelector('.pr-state:not([hidden])');
    ok(await txt(ex.p, '.pr-st-head') === 'Вы оставили заявку на 5 колод', `${kind}: склонение для 5 — «колод»`);
    buyers[`old-${kind}`] = { ctx: ex, email: exEmail, count: 5 };

    // ---- 1 колода: из меню ----
    const one = await ctxFor(br, kind); await apiLogin(one.c, `po-one-${kind}@example.org`, 'Один');
    await one.p.goto(B + '/'); await one.p.click('[data-menu]'); await one.p.waitForSelector('#sheet-menu');
    await one.p.click('#sheet-menu .mi:has-text("Запросить печатную колоду")'); await one.p.waitForSelector('#pf');
    await fillForm(one.p, 1, 'Один'); await one.p.click('#pf [type=submit]'); await one.p.waitForSelector('.pr-state:not([hidden])');
    ok(await txt(one.p, '.pr-st-head') === 'Вы оставили заявку на 1 колоду', `${kind}: склонение для 1 — «колоду»`);
    ok(!one.errs.length && !ex.errs.length, `${kind}: без ошибок JS ${one.errs.concat(ex.errs).join('; ')}`);
    await one.c.close();
  }

  // ---- администратор: расчёт для двух участников с разной доставкой → опубликовать ----
  const A = buyers['new-iphone']; const Bb = buyers['old-desktop'];
  const idA = rowsOf(A.email)[0].id; const idB = rowsOf(Bb.email)[0].id;
  await ap.goto(B + '/admin/decks'); await ap.waitForSelector(`[data-pr="${idA}"] form[data-quote]`);
  ok(await ap.locator(`[data-pr="${idA}"] [data-publish]`).isDisabled(), 'администратор: «Опубликовать расчёт» недоступна, пока суммы не сохранены');
  for (const [id, delivery] of [[idA, '400'], [idB, '900']]) {
    await ap.fill(`[data-pr="${id}"] [name=price]`, '1200'); await ap.fill(`[data-pr="${id}"] [name=delivery]`, delivery);
    await ap.click(`[data-pr="${id}"] form[data-quote] [type=submit]`);
    await ap.waitForFunction((i) => { const b = document.querySelector(`[data-pr="${i}"] [data-publish]`); return b && !b.disabled; }, id);
  }
  ok(/Итог: 2 800 ₽/.test(await txt(ap, `[data-pr="${idA}"]`)) && /Итог: 6 900 ₽/.test(await txt(ap, `[data-pr="${idB}"]`)), 'администратор: итог сохранённого расчёта (2 × 1 200 + 400; 5 × 1 200 + 900)');
  const bellBefore = (email) => db.prepare("SELECT COUNT(*) AS n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = ? AND n.kind = 'print_decks'").get(email).n;
  ok(bellBefore(A.email) === 0, 'сохранение расчёта уведомление не шлёт');
  for (const id of [idA, idB]) {
    await ap.click(`[data-pr="${id}"] [data-publish]`);
    await ap.waitForFunction((i) => { const s = document.querySelector(`[data-pr="${i}"] .pr-status`); return s && s.dataset.status === 'quoted'; }, id);
  }
  ok(await txt(ap, `[data-pr="${idA}"] .pr-status`) === 'расчёт отправлен', 'администратор: статус «расчёт отправлен»');
  ok(await ap.locator(`[data-pr="${idA}"] [data-publish]`).isDisabled(), 'тот же расчёт второй раз опубликовать нельзя');
  await admin.request.post(B + `/api/admin/print-requests/${idA}/publish`, { headers: H, data: {} });
  ok(bellBefore(A.email) === 1 && bellBefore(Bb.email) === 1, 'по одному уведомлению каждому (повторная публикация — без второго)');
  await ap.screenshot({ path: OUT + 'po-admin-quoted.png', fullPage: true });

  // ---- каждый получает уведомление → блок с расчётом → «Подтвердить заказ» двойным нажатием ----
  for (const [b, total, delivery] of [[A, '2 800 ₽', '400 ₽'], [Bb, '6 900 ₽', '900 ₽']]) {
    const { p, errs } = b.ctx; const kind = b === A ? 'iphone' : 'desktop';
    await p.goto(B + '/bell'); await p.waitForSelector('.bell-item');
    const item = p.locator('.bell-item', { hasText: 'Колоды готовы к печати. Подтвердите ваш заказ' });
    ok(await item.count() === 1, `${kind}: в колокольчике «Колоды готовы к печати. Подтвердите ваш заказ»`);
    await item.click(); await p.waitForURL(/\/print-request\?from=bell#order$/); await p.waitForSelector('#pr-confirm');
    const st = await txt(p, '.pr-state');
    ok(st.includes(`${b.count} колод`) && st.includes('1 200 ₽') && st.includes(delivery) && st.includes(total), `${kind}: в блоке количество, цена за колоду, доставка ${delivery}, итог ${total}`);
    ok(await p.evaluate(() => document.activeElement && document.activeElement.classList.contains('pr-st-head')) && await p.evaluate(() => window.scrollY) === 0, `${kind}: фокус на блоке, страница вверху`);
    ok(await noHScroll(p), `${kind}: расчёт — без горизонтальной прокрутки`);
    await p.screenshot({ path: OUT + `po-quote-${kind}.png`, fullPage: true });
    await p.dblclick('#pr-confirm'); await p.waitForFunction(() => /Заказ подтверждён/.test(document.querySelector('.pr-state').innerText));
    const cf = await txt(p, '.pr-state');
    ok(/Заказ подтверждён/.test(cf) && cf.includes(total) && cf.includes(`${b.count} колод`), `${kind}: «Заказ подтверждён», количество и сумма ${total}`);
    const row = db.prepare('SELECT status, confirmed_total FROM print_requests WHERE id = ?').get(b === A ? idA : idB);
    ok(row.status === 'confirmed' && String(row.confirmed_total) === total.replace(/\D/g, ''), `${kind}: в базе — подтверждена, сумма ${row.confirmed_total}`);
    await p.reload(); await p.waitForSelector('.pr-state:not([hidden])');
    ok(/Заказ подтверждён/.test(await txt(p, '.pr-state')) && await p.locator('#pr-confirm, #pf').count() === 0, `${kind}: после перезагрузки — «Заказ подтверждён», кнопок и формы нет`);
    ok(!errs.length, `${kind}: без ошибок JS ${errs.join('; ')}`);
  }
  await ap.goto(B + '/admin/decks'); await ap.waitForSelector(`[data-pr="${idA}"]`);
  ok(await txt(ap, `[data-pr="${idA}"] .pr-status`) === 'подтверждена' && /подтверждено: 2 800 ₽/.test(await txt(ap, `[data-pr="${idA}"]`)), 'администратор: статус «подтверждена» и сумма');
  ok(await ap.locator(`[data-pr="${idA}"] form[data-quote]`).count() === 0, 'администратор: после подтверждения расчёт не правится');

  // ---- чужая заявка недоступна ----
  const other = buyers['old-iphone'].ctx.c;
  ok((await other.request.post(B + `/api/print-request/${idA}/confirm`, { headers: H, data: { version: 1 } })).status() === 404, 'чужая заявка: подтвердить нельзя (not_found)');
  ok((await other.request.get(B + `/api/print-requests/${idA}`)).status() === 403, 'чужая заявка: по прямому адресу не открыть');
  ok((await (await other.request.get(B + '/api/print-request')).json()).request.id !== idA, 'своя страница показывает только свою заявку');

  // ---- ответственные: добавить по email → видит список и контакты → отозвать ----
  db.prepare("INSERT OR IGNORE INTO users (email, name) VALUES ('po-unconfirmed@example.org', 'Не входил')").run();
  const resp = await ctxFor(br, 'iphone'); const ru = await apiLogin(resp.c, 'po-resp@example.org', 'Ответственная');
  await admin.request.post(B + `/api/admin/users/${ru.id}/roles`, { headers: H, data: { role: 'curator', grant: true } });
  ok((await resp.c.request.get(B + '/api/print-requests')).status() === 403, 'куратор без назначения: заявок не видит');
  await ap.goto(B + '/admin/decks'); await ap.waitForSelector('.pr-staff');
  await ap.click('.pr-staff summary');
  await ap.fill('#pr-staff-add [name=email]', 'po-unconfirmed@example.org'); await ap.click('#pr-staff-add [type=submit]');
  await ap.waitForSelector('#pr-staff-err:not([hidden])');
  ok(/подтверждённый аккаунт/.test(await txt(ap, '#pr-staff-err')), 'ответственные: неподтверждённый email — отказ у формы');
  await ap.fill('#pr-staff-add [name=email]', 'po-resp@example.org'); await ap.click('#pr-staff-add [type=submit]');
  await ap.waitForSelector(`[data-staff="${ru.id}"]`);
  ok(/Ответственная/.test(await txt(ap, `[data-staff="${ru.id}"]`)) && /po-resp@example.org/.test(await txt(ap, `[data-staff="${ru.id}"]`)) && await ap.locator('.pr-staff[open]').count() === 1, 'ответственные: в списке имя и email, настройка раскрыта');
  await ap.screenshot({ path: OUT + 'po-admin-staff.png', fullPage: true });
  await resp.p.goto(B + '/print-requests'); await resp.p.waitForSelector(`[data-pr="${idA}"]`);
  const rt = await txt(resp.p, 'main');
  ok(rt.includes(A.email) && rt.includes('Новый iphone') && rt.includes(Bb.email), 'ответственный видит заявки и контакты (имя и email аккаунта)');
  ok(/подтверждена/.test(await txt(resp.p, `[data-pr="${idA}"]`)) && /2 800 ₽/.test(await txt(resp.p, `[data-pr="${idA}"]`)), 'ответственный видит статус и суммы');
  ok(await resp.p.locator('form[data-quote], [data-publish], [data-pdone]').count() === 0, 'ответственный — только чтение');
  ok(await noHScroll(resp.p), 'ответственный (iPhone) — без горизонтальной прокрутки');
  await ap.click(`[data-revoke="${ru.id}"]`); await ap.waitForFunction((i) => !document.querySelector(`[data-staff="${i}"]`), ru.id);
  ok(true, 'ответственные: «Отозвать» убрал из списка');
  ok((await resp.c.request.get(B + '/api/print-requests')).status() === 403 && (await resp.c.request.get(B + `/api/print-requests/${idA}`)).status() === 403, 'после отзыва: список и запись по прямому адресу закрыты');
  await resp.p.goto(B + '/print-requests'); await resp.p.waitForTimeout(600);
  ok(await resp.p.locator('[data-pr]').count() === 0, 'после отзыва: экран заявок пуст (нет роли)');
  ok(!resp.errs.length, `ответственный — без ошибок JS ${resp.errs.join('; ')}`);

  // ---- администратор пишет автору заявки в приложении ----
  await ap.goto(B + '/admin/decks'); await ap.waitForSelector(`[data-pr="${idB}"] a[href$="/admin/messages/${rowsOf(Bb.email)[0].user_id}"]`);
  await ap.click(`[data-pr="${idB}"] a:has-text("Написать")`); await ap.waitForSelector('#dmtext');
  await ap.fill('#dmtext', 'Колоды отправим на следующей неделе'); await ap.click('#dmsend');
  await ap.waitForSelector('.dm-msg.me');
  const bp = Bb.ctx.p; await bp.goto(B + '/me/messages'); await bp.waitForSelector('.dm-msg');
  ok(/Колоды отправим на следующей неделе/.test(await txt(bp, 'main')), 'администратор написал автору заявки — сообщение у участника в приложении');

  // ---- EN ----
  const e = await ctxFor(br, 'iphone', 'en-US');
  await e.p.goto(B + '/'); await e.p.evaluate(() => { try { localStorage.setItem('dc_lang', 'en'); } catch { /* */ } });
  await e.p.goto(B + '/print-request'); await e.p.waitForSelector('#pr-login');
  const en = await txt(e.p, '.pr-page');
  ok(/We are collecting preliminary requests\. Printing dates have not been set yet\./.test(en) && /Sign in and leave a request/.test(en), 'EN: гостю — тексты и «Sign in and leave a request»');
  ok(!/[А-Яа-яЁё]/.test(en), 'EN: на странице нет русского текста');
  await apiLogin(e.c, 'po-en@example.org', 'English');
  await e.p.reload(); await e.p.waitForSelector('#pf');
  await fillForm(e.p, 1, 'Chiang Mai'); await e.p.click('#pf [type=submit]'); await e.p.waitForSelector('.pr-state:not([hidden])');
  ok(await txt(e.p, '.pr-st-head') === 'You have left a request for 1 deck' && (await txt(e.p, '.pr-state')).includes('When the print run is ready to launch, the final cost will appear here.'), 'EN: блок «You have left a request for 1 deck»');
  ok(!e.errs.length, `EN: без ошибок JS ${e.errs.join('; ')}`);
  ok(!aErrs.length, `администратор — без ошибок JS ${aErrs.join('; ')}`);

  await br.close();
  const fails = res.filter((r) => r.startsWith('FAIL'));
  console.log(`\n${res.length - fails.length} PASS, ${fails.length} FAIL`);
  process.exit(fails.length ? 1 : 0);
})().catch((x) => { console.error(x); process.exit(2); });
