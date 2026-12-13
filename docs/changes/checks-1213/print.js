// п.10 UX-аудита (обновление 13.12.2026): печатная колода — общая страница заявки и доступ ответственного за печать.
// 15.12.2026: гость оставляет заявку только после входа по коду; заявка — блоком состояния; ответственные — в «Печатных колодах».
// Запуск: B=http://localhost:35xx ADMIN_PASSWORD=<пароль владельца> OUT=/папка/ node print.js
// Сервер — локальный, с отдельной DATA_DIR (без SMTP_URL: код входа — в ответе как demoCode). Почты — *@example.org.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3501'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || '';
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };
const VP = { iphone: devices['iPhone 13'], desktop: { viewport: { width: 1363, height: 936 } } };

async function ctxFor(br, kind, locale = 'ru-RU') {
  const c = await br.newContext({ ...VP[kind], locale });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  return { c, p, errs };
}
async function emailLogin(c, email, name) {
  const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
  const r2 = await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name } });
  return (await r2.json()).user;
}
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
async function menuItems(p) {
  await p.click('[data-menu]'); await p.waitForSelector('#sheet-menu');
  const items = await p.locator('#sheet-menu .mi b').allInnerTexts();
  const secs = await p.evaluate(() => { const out = []; let sec = 'top'; for (const el of document.querySelectorAll('#sheet-menu .panel > *')) { if (el.classList.contains('sec')) sec = el.textContent.trim(); else if (el.classList.contains('mi')) out.push([sec, el.textContent.trim()]); } return out; });
  await p.keyboard.press('Escape');
  return { items, secs };
}
async function fillForm(p, { count = 2, country = 'Таиланд', city = 'Чиангмай', comment = '', email = null }) {
  await p.fill('#pf [name=count]', String(count)); await p.fill('#pf [name=country]', country); await p.fill('#pf [name=city]', city);
  if (comment) await p.fill('#pf [name=comment]', comment);
  if (email != null) await p.fill('#pf [name=email]', email);
}

(async () => {
  const br = await chromium.launch();
  const admin = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' });
  ok((await admin.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } })).ok(), 'вход владельца');
  const aPage = await admin.newPage();

  for (const kind of ['iphone', 'desktop']) {
    // ---- гость: галерея → форма ----
    const g = await ctxFor(br, kind);
    await g.p.goto(B + '/library'); await g.p.waitForSelector('.gallery-end');
    const endBtns = await g.p.locator('.gallery-end .btn').allInnerTexts();
    ok(endBtns.length === 2 && /Запросить печатную колоду/.test(endBtns[0]) && /Участвовать в проекте/.test(endBtns[1]), `${kind}: в конце галереи две кнопки по порядку (${endBtns.map((x) => x.trim()).join(' | ')})`);
    ok(await g.p.locator('.gallery-end .btn.yellow').first().innerText().then((t) => /печатную/.test(t)), `${kind}: печатная колода — жёлтая заливка`);
    ok(await g.p.locator('.gallery-end .btn.y-line').count() === 1, `${kind}: «Участвовать» — жёлтая обводка`);
    ok(await g.p.locator('.gallery-end .btn.y-line').getAttribute('href').then((h) => /\/start#join$/.test(h)), `${kind}: «Участвовать» ведёт на /start#join`);
    ok(await g.p.locator('.gallery-end p br').count() === 1, `${kind}: подпись с переносом строки`);
    const gridBottom = await g.p.evaluate(() => { const gr = document.querySelector('#gal'); const e = document.querySelector('.gallery-end'); return gr && e ? e.getBoundingClientRect().top >= gr.getBoundingClientRect().bottom - 1 : false; });
    ok(gridBottom, `${kind}: кнопки после сетки карт`);
    ok(await noHScroll(g.p), `${kind}: галерея без горизонтальной прокрутки`);
    // режим выбора карты для друга и открытки — кнопок нет; после закрытия режима — снова есть
    for (const mode of ['friend', 'postcard']) {
      await g.p.goto(B + '/library?play=' + mode); await g.p.waitForSelector('.pick-mode');
      ok(!(await g.p.locator('.gallery-end').isVisible()), `${kind}: режим «${mode}» — кнопок в конце нет`);
    }
    await g.p.click('[data-pick-close]');
    ok(await g.p.locator('.gallery-end').isVisible(), `${kind}: режим закрыт — кнопки вернулись`);
    await g.p.goto(B + '/library'); await g.p.waitForSelector('.gallery-end');
    await g.p.click('.gallery-end .btn.yellow'); await g.p.waitForSelector('#pr-login');
    ok(/\/print-request\?from=library/.test(g.p.url()), `${kind}: гость открыл страницу заявки из галереи без входа`);
    ok(/предварительные заявки/i.test(await g.p.locator('.pr-page').innerText()), `${kind}: текст о предварительных заявках`);
    ok(await g.p.locator('#pf, [name=email], #pf-contact').count() === 0 && /Войти и оставить заявку/.test(await g.p.locator('#pr-login').innerText()), `${kind}: гостю — «Войти и оставить заявку» вместо формы и контакта`);
    // вход по коду → возврат к форме → двойная отправка — одна заявка
    await emailLogin(g.c, `guest-${kind}@example.org`, 'Был гостем');
    await g.p.goto(B + new URL(await g.p.locator('#pr-login').getAttribute('href'), B).searchParams.get('next')); await g.p.waitForSelector('#pf');
    await fillForm(g.p, { comment: 'для клуба' });
    await g.p.evaluate(() => { const b = document.querySelector('#pf [type=submit]'); const f = document.querySelector('#pf'); f.requestSubmit(b); f.requestSubmit(b); b.click(); });
    await g.p.waitForSelector('.pr-state:not([hidden])');
    ok(/Вы оставили заявку на 2 колоды/.test(await g.p.locator('.pr-state').innerText()), `${kind}: после входа — «Вы оставили заявку на 2 колоды»`);
    await g.p.screenshot({ path: OUT + `print-guest-${kind}.png`, fullPage: true });
    ok(await noHScroll(g.p), `${kind}: страница без горизонтальной прокрутки`);
    await g.c.clearCookies(); await g.p.goto(B + '/library'); await g.p.waitForSelector('.gallery-end');
    // гостевое меню: пункт есть, один, порядок
    const gm = await menuItems(g.p);
    const gi = gm.items.map((x) => x.trim());
    const ia = gi.indexOf('Предложить иллюстрацию'); const ip = gi.indexOf('Запросить печатную колоду'); const ifb = gi.indexOf('Отзывы');
    ok(ip > 0 && ip === ia + 1 && ifb === ip + 1 && gi.filter((x) => x === 'Запросить печатную колоду').length === 1, `${kind}: гостевое меню — «Предложить иллюстрацию» → «Запросить печатную колоду» → «Отзывы»`);
    // «Назад» из формы — в галерею
    await g.p.goto(B + '/library'); await g.p.waitForSelector('.gallery-end'); await g.p.click('.gallery-end .btn.yellow'); await g.p.waitForSelector('#pr-login');
    await g.p.click('#backbar [data-back], #backbar [data-local]'); await g.p.waitForURL(/\/library/);
    ok(/\/library/.test(g.p.url()), `${kind}: «Назад» из формы — в галерею`);
    ok(!g.errs.length, `${kind}: гость — без ошибок JS ${g.errs.join('; ')}`);
    await g.c.close();

    // ---- участник: меню → форма ----
    const m = await ctxFor(br, kind);
    await emailLogin(m.c, `pr-member-${kind}@example.org`, 'Участник');
    await m.p.goto(B + '/'); await m.p.waitForSelector('[data-menu]');
    const mm = await menuItems(m.p);
    const mi = mm.items.map((x) => x.trim());
    const ja = mi.indexOf('Предложить иллюстрацию'); const jp = mi.indexOf('Запросить печатную колоду');
    ok(jp === ja + 1 && mi[jp + 1] === 'Отзывы' && mi.filter((x) => x === 'Запросить печатную колоду').length === 1, `${kind}: меню участника — порядок и один раз`);
    await m.p.click('[data-menu]'); await m.p.waitForSelector('#sheet-menu');
    await m.p.click('#sheet-menu a.mi:has-text("Запросить печатную колоду")'); await m.p.waitForSelector('#pf');
    ok(await m.p.locator('#pf [name=email]').count() === 0, `${kind}: участнику email не спрашивают`);
    ok(await m.p.locator('#pf-contact').count() === 0, `${kind}: блока «Как с вами свяжутся» нет`);
    await fillForm(m.p, { count: 4, country: 'Россия', city: 'Казань' });
    await m.p.click('#pf [type=submit]'); await m.p.waitForSelector('.pr-state:not([hidden])');
    ok(/Вы оставили заявку на 4 колоды/.test(await m.p.locator('.pr-state').innerText()), `${kind}: участник — заявка принята`);
    ok(!m.errs.length, `${kind}: участник — без ошибок JS ${m.errs.join('; ')}`);
    await m.c.close();

    // ---- фасилитатор: кабинет → та же форма, меню без дубля в «Мои кабинеты» ----
    const f = await ctxFor(br, kind);
    const fu = await emailLogin(f.c, `pr-fac-${kind}@example.org`, 'Фасилитатор');
    await admin.request.post(B + `/api/admin/users/${fu.id}/roles`, { headers: H, data: { role: 'facilitator', grant: true } });
    await f.p.goto(B + '/facilitator'); await f.p.waitForSelector('[data-k="print"]');
    await f.p.click('[data-k="print"]'); await f.p.waitForSelector('#pf');
    ok(/from=facilitator/.test(f.p.url()), `${kind}: из кабинета фасилитатора — та же страница заявки`);
    await fillForm(f.p, { count: 1, country: 'Индия', city: 'Маяпур' }); await f.p.click('#pf [type=submit]'); await f.p.waitForSelector('.pr-state:not([hidden])');
    await f.p.click('#backbar [data-back], #backbar [data-local]'); await f.p.waitForURL(/\/facilitator/);
    ok(/\/facilitator/.test(f.p.url()), `${kind}: «Назад» — в кабинет фасилитатора`);
    await f.p.click('[data-k="print"]'); await f.p.waitForSelector('.pr-state:not([hidden])');
    ok(/Вы оставили заявку на 1 колоду/.test(await f.p.locator('.pr-state').innerText()), `${kind}: своя заявка — блоком на странице заявки (в кабинете — только вход)`);
    await f.p.goto(B + '/facilitator'); await f.p.waitForSelector('[data-k="print"]');
    const fm = await menuItems(f.p);
    const inCab = fm.secs.filter(([s, t]) => /Мои кабинеты/.test(s) && /печатную колоду/.test(t)).length;
    ok(inCab === 0 && fm.items.filter((x) => x.trim() === 'Запросить печатную колоду').length === 1, `${kind}: у фасилитатора пункт один и не в «Мои кабинеты»`);
    // старая ссылка ?print=1 переводит на общую страницу
    await f.p.goto(B + '/facilitator?print=1'); await f.p.waitForURL(/\/print-request/);
    ok(/\/print-request\?from=facilitator/.test(f.p.url()), `${kind}: старая ссылка /facilitator?print=1 — на общую страницу`);
    ok(!f.errs.length, `${kind}: фасилитатор — без ошибок JS ${f.errs.join('; ')}`);
    await f.c.close();
  }

  // ---- доступ к заявкам: администратор, назначенный ответственный, другой куратор, участник, гость ----
  await aPage.goto(B + '/admin/decks'); await aPage.waitForSelector('.adm-main .adm-sec');
  const adminRows = await aPage.locator('[data-pr]').count();
  ok(adminRows >= 6, `администратор: в «Печатных колодах» ${adminRows} заявок (бывшие гости после входа, участники, фасилитаторы)`);
  const admText = await aPage.locator('.adm-main').innerText();
  ok(/guest-iphone@example.org/.test(admText), 'администратор: виден email аккаунта заявителя');
  ok((admText.match(/guest-iphone@example\.org/g) || []).length === 1 && (admText.match(/guest-desktop@example\.org/g) || []).length === 1, 'двойная отправка — по одной записи');
  const curA = await ctxFor(br, 'desktop'); const cu = await emailLogin(curA.c, 'pr-cur-a@example.org', 'Куратор А');
  const curB = await ctxFor(br, 'iphone'); const cb = await emailLogin(curB.c, 'pr-cur-b@example.org', 'Куратор Б');
  for (const u of [cu, cb]) await admin.request.post(B + `/api/admin/users/${u.id}/roles`, { headers: H, data: { role: 'curator', grant: true } });
  // до назначения
  ok((await curA.c.request.get(B + '/api/print-requests')).status() === 403, 'до назначения: куратор А — данных нет');
  await curA.p.goto(B + '/curator'); await curA.p.waitForSelector('.page-head');
  ok(await curA.p.locator('a[href$="/print-requests"]').count() === 0, 'до назначения: в кабинете куратора входа нет');
  await curA.p.goto(B + '/print-requests'); await curA.p.waitForTimeout(500);
  ok(await curA.p.locator('[data-pr]').count() === 0, 'до назначения: экрана заявок у куратора нет');
  // назначение (15.12.2026): «Печатные колоды» → «Ответственные» → «Добавить по email»
  await aPage.goto(B + '/admin/decks'); await aPage.waitForSelector('.pr-staff');
  await aPage.click('.pr-staff summary'); await aPage.fill('#pr-staff-add [name=email]', 'pr-cur-a@example.org'); await aPage.click('#pr-staff-add [type=submit]');
  await aPage.waitForSelector(`[data-staff="${cu.id}"]`, { timeout: 5000 }).catch(() => {});
  ok(await aPage.locator(`[data-staff="${cu.id}"]`).count() === 1, 'администратор назначил ответственного в «Печатных колодах»');
  await curA.p.goto(B + '/curator'); await curA.p.waitForSelector('a[href$="/print-requests"]');
  await curA.p.click('a[href$="/print-requests"]'); await curA.p.waitForSelector('[data-pr]');
  const curRows = await curA.p.locator('[data-pr]').count();
  ok(curRows === adminRows, `назначенный куратор: тот же список (${curRows} = ${adminRows})`);
  const ids = async (pg) => pg.locator('[data-pr]').evaluateAll((els) => els.map((e) => e.dataset.pr).join(','));
  await aPage.goto(B + '/admin/decks'); await aPage.waitForSelector('[data-pr]');
  ok(await ids(curA.p) === await ids(aPage), 'записи в двух кабинетах совпадают');
  ok(/guest-desktop@example.org/.test(await curA.p.locator('main').innerText()), 'назначенный куратор: видит контакт заявителя');
  ok(await curA.p.locator('[data-pdone]').count() === 0, 'назначенный куратор: только просмотр (без «Отметить обработанной»)');
  ok((await curA.c.request.get(B + '/api/admin/stats?from=2026-12-01&to=2026-12-01&tz=UTC')).status() === 403, 'назначенный куратор: другие разделы администратора закрыты');
  await curA.p.screenshot({ path: OUT + 'print-staff-desktop.png', fullPage: true });
  ok((await curB.c.request.get(B + '/api/print-requests')).status() === 403, 'другой куратор: данных нет');
  await curB.p.goto(B + '/curator'); await curB.p.waitForSelector('.page-head');
  ok(await curB.p.locator('a[href$="/print-requests"]').count() === 0, 'другой куратор: входа нет');
  const mem = await ctxFor(br, 'desktop'); await emailLogin(mem.c, 'pr-plain@example.org', 'Участник 2');
  ok((await mem.c.request.get(B + '/api/print-requests')).status() === 403, 'участник: данных нет');
  const guest = await ctxFor(br, 'desktop');
  ok((await guest.c.request.get(B + '/api/print-requests')).status() === 401, 'гость: данных нет');
  ok(!curA.errs.length && !curB.errs.length, `куратор: без ошибок JS ${curA.errs.concat(curB.errs).join('; ')}`);

  // ---- EN ----
  const en = await ctxFor(br, 'iphone', 'en-US');
  await en.p.goto(B + '/library'); await en.p.evaluate(() => { try { localStorage.setItem('dc_lang', 'en'); } catch { /* */ } }); await en.p.goto(B + '/library');
  await en.p.waitForSelector('.gallery-end');
  const enBtns = (await en.p.locator('.gallery-end .btn').allInnerTexts()).map((x) => x.trim());
  ok(/Request a printed deck/.test(enBtns[0]) && /Take part in the project/.test(enBtns[1]), `EN: кнопки галереи (${enBtns.join(' | ')})`);
  await en.p.click('.gallery-end .btn.yellow'); await en.p.waitForSelector('#pr-login');
  ok(/Request for printed decks/.test(await en.p.locator('h1').innerText()) && /Sign in and leave a request/.test(await en.p.locator('#pr-login').innerText()), 'EN: страница на английском, гостю — вход');
  await emailLogin(en.c, 'guest-en@example.org', 'English'); await en.p.reload(); await en.p.waitForSelector('#pf');
  await fillForm(en.p, { country: 'Thailand', city: 'Chiang Mai' }); await en.p.click('#pf [type=submit]'); await en.p.waitForSelector('.pr-state:not([hidden])');
  ok(/You have left a request for 2 decks/.test(await en.p.locator('.pr-state').innerText()), 'EN: блок заявки');
  ok(!en.errs.length, `EN: без ошибок JS ${en.errs.join('; ')}`);

  await br.close();
  console.log(`\n${res.filter((x) => x.startsWith('PASS')).length} PASS, ${res.filter((x) => x.startsWith('FAIL')).length} FAIL`);
})().catch((e) => { console.error(e); process.exit(1); });
