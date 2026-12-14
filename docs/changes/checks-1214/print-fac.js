// Дополнение 13.12.2026, пп. 2 и 3 (15.12.2026 — заявка только после входа): страница «Заявка на печатные колоды» по макету (шкала тиража, цены, степпер, входы, возврат)
// и кабинет фасилитатора по макету (два состояния: без пульта / идёт встреча; порядок, стили, переходы).
// Запуск: B=http://localhost:38xx ADMIN_PASSWORD=<пароль владельца> DB=<DATA_DIR>/dcards.sqlite OUT=/папка/ node print-fac.js
// Сервер — локальный, своя DATA_DIR (без SMTP_URL: код входа — в ответе). Почты — *@example.org. Сумму тиража задаёт прямо в
// тестовой базе (одна служебная строка), чтобы проверить шкалу при 0, 42, 50, 120.
const { chromium, devices } = require('playwright');
const { DatabaseSync } = require('node:sqlite');
const B = process.env.B || 'http://localhost:3801'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || '';
const db = new DatabaseSync(process.env.DB);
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
const css = (p, sel, prop) => p.locator(sel).first().evaluate((e, pr) => getComputedStyle(e)[pr], prop);
const YELLOW = 'rgb(246, 194, 60)';
const setTotal = (n) => {
  db.prepare("DELETE FROM print_requests WHERE comment = '__gauge__'").run();
  // 16.12.2026: заявка принадлежит тиражу — строка шкалы кладётся в текущий тираж
  if (n) db.prepare("INSERT INTO print_requests (user_id, count, country, city, comment, contact_email, run_id) VALUES (NULL, ?, 'Тест', 'Тест', '__gauge__', 'gauge@example.org', (SELECT id FROM print_runs ORDER BY id DESC LIMIT 1))").run(n);
};

(async () => {
  const br = await chromium.launch();
  const admin = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' });
  ok((await admin.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } })).ok(), 'вход владельца');

  // ---- шкала тиража: 0, 42, 50, 120 ----
  for (const kind of ['iphone', 'desktop']) {
    // 15.12.2026: форма — только вошедшему; шкала, тексты и степпер проверяются у участника без заявки
    const g = await ctxFor(br, kind); await emailLogin(g.c, `pf-gauge-${kind}@example.org`, 'Шкала');
    for (const [n, passed] of [[0, []], [42, [30]], [50, [30, 50]], [120, [30, 50, 100]]]) {
      setTotal(n);
      await g.p.goto(B + '/print-request'); await g.p.waitForSelector('.pr-gauge');
      const shown = (await g.p.locator('[data-decks]').innerText()).trim();
      const fill = await g.p.locator('.pr-g-fill').evaluate((e) => e.style.width);
      const on = await g.p.locator('.pr-g-mark.on').evaluateAll((els) => els.map((e) => Number(e.dataset.mark)));
      ok(shown === String(n) && fill === `${Math.min(100, n)}%` && JSON.stringify(on) === JSON.stringify(passed), `${kind}: шкала при ${n} — число ${shown}, заполнение ${fill}, пройдены ${on.join(',') || 'нет'}`);
      if (n === 42) {
        const pos = await g.p.locator('.pr-g-mark').evaluateAll((els) => els.map((e) => e.style.left));
        ok(JSON.stringify(pos) === JSON.stringify(['30%', '50%', '100%']), `${kind}: рубежи на 30 %, 50 %, 100 %`);
        ok(await css(g.p, '.pr-g-mark.on', 'backgroundColor') === YELLOW && (await css(g.p, '.pr-g-mark.on', 'boxShadow')).includes(YELLOW) && await g.p.locator('.pr-g-mark.on svg').count() === 1, `${kind}: пройденный рубеж — жёлтый с галочкой и внешним кольцом`);
        ok(await css(g.p, '.pr-g-mark:not(.on)', 'backgroundColor') !== YELLOW && parseFloat(await css(g.p, '.pr-g-mark:not(.on)', 'borderTopWidth')) >= 2, `${kind}: предстоящий — полый круг с обводкой`);
        ok(/42 колоды/.test(await g.p.locator('.pr-g-scale').getAttribute('aria-label')), `${kind}: шкала прочитается диктором («42 колоды…»)`);
        const prices = (await g.p.locator('.pr-g-prices').innerText()).replace(/\s+/g, ' ');
        ok(/30–49 колод 1 400 ₽/.test(prices) && /50–99 колод 1 200 ₽/.test(prices) && /100 и больше 1 000 ₽/.test(prices), `${kind}: цены по тиражу (${prices.trim()})`);
        ok(/колоды в заявках/.test(await g.p.locator('.pr-g-head').innerText()), `${kind}: склонение «42 колоды в заявках»`);
        await g.p.screenshot({ path: OUT + `pf-gauge-${kind}.png`, fullPage: true });
      }
    }
    setTotal(0);
    // заголовок, тексты, порядок
    const h1 = (await g.p.locator('h1').innerText()).trim();
    ok(h1 === 'Печатные колоды' && await g.p.locator('h1').count() === 1, `${kind}: заголовок «Печатные колоды» (16.12.2026)`);
    const page = await g.p.locator('.pr-page').innerText();
    ok(/Мы собираем предварительные заявки\.\nКогда их будет достаточно для запуска тиража, вы получите уведомление с ценой за колоду\./.test(page), `${kind}: подзаголовок (14.12.2026)`);
    ok(/Цена за одну колоду из 40 карт в твёрдой коробке\.\nДоставка оплачивается отдельно\./.test(page), `${kind}: строка о цене (14.12.2026)`);
    ok(!/здесь появится цена за колоду/.test(page) && !/проверим доставку/.test(page), `${kind}: без отдельной фразы перед формой и без прежнего объяснения о доставке`);
    const order = await g.p.evaluate(() => ['h1', '.pr-lead', '.pr-gauge', '.pr-price-note', '#pf'].map((s) => document.querySelector(s).getBoundingClientRect().top));
    ok(order.every((t, i) => i === 0 || t > order[i - 1]), `${kind}: порядок — заголовок, подзаголовок, шкала, цена, форма`);
    // степпер
    ok(await g.p.locator('#pf [name=count]').inputValue() === '1', `${kind}: количество по умолчанию 1`);
    await g.p.click('[data-step="-1"]');
    ok(await g.p.locator('#pf [name=count]').inputValue() === '1', `${kind}: «−» не опускает ниже 1`);
    await g.p.click('[data-step="1"]'); await g.p.click('[data-step="1"]');
    ok(await g.p.locator('#pf [name=count]').inputValue() === '3', `${kind}: «+» дважды — 3`);
    ok(/Уменьшить/.test(await g.p.locator('[data-step="-1"]').getAttribute('aria-label')) && /Увеличить/.test(await g.p.locator('[data-step="1"]').getAttribute('aria-label')), `${kind}: у кнопок степпера доступные имена`);
    ok(/Оставить заявку/.test(await g.p.locator('#pf [type=submit]').innerText()) && await css(g.p, '#pf [type=submit]', 'backgroundColor') === YELLOW, `${kind}: жёлтая «Оставить заявку»`);
    ok(/Комментарий \(по желанию\)/.test(await g.p.locator('#pf').innerText()), `${kind}: «Комментарий (по желанию)»`);
    ok(await noHScroll(g.p), `${kind}: страница заявки без горизонтальной прокрутки`);
    ok(!g.errs.length, `${kind}: страница заявки без ошибок JS ${g.errs.join('; ')}`);
    await g.c.close();
  }

  // ---- входы и возврат; отправка гостем и участником — одна запись у администратора и ответственного ----
  const printer = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' });
  const pu = await emailLogin(printer, 'pf-printer@example.org', 'Ответственный');
  await admin.request.post(B + `/api/admin/users/${pu.id}/roles`, { headers: H, data: { role: 'print', grant: true } });
  for (const kind of ['iphone', 'desktop']) {
    // гость из галереи (15.12.2026): вместо формы — вход по коду с возвратом к форме
    const g = await ctxFor(br, kind);
    await g.p.goto(B + '/library'); await g.p.waitForSelector('.gallery-end');
    await g.p.click('.gallery-end .btn.yellow'); await g.p.waitForSelector('#pf');
    ok(/from=library/.test(g.p.url()) && /Войти и оставить заявку/.test(await g.p.locator('#pf [type=submit]').innerText()), `${kind}: гость из галереи — тираж и форма с «Войти и оставить заявку» (16.12.2026)`);
    const next = '/print-request?from=library';
    await emailLogin(g.c, `pf-guest-${kind}@example.org`, 'Был гостем');
    await g.p.goto(B + next); await g.p.waitForSelector('#pf');
    await g.p.fill('#pf [name=country]', 'Таиланд'); await g.p.fill('#pf [name=city]', `Гость-${kind}`);
    await g.p.evaluate(() => { const f = document.querySelector('#pf'); const b = f.querySelector('[type=submit]'); f.requestSubmit(b); f.requestSubmit(b); });
    await g.p.waitForSelector('.pr-state:not([hidden])');
    ok(/Вы оставили заявку на 1 колоду/.test(await g.p.locator('.pr-state').innerText()), `${kind}: после входа — заявка принята`);
    await g.p.click('#backbar [data-back], #backbar [data-local]'); await g.p.waitForURL(/\/library/);
    ok(/\/library/.test(g.p.url()), `${kind}: возврат — в галерею`);
    await g.c.close();
    // участник из меню
    const m = await ctxFor(br, kind);
    await emailLogin(m.c, `pf-member-${kind}@example.org`, 'Участник');
    await m.p.goto(B + '/'); await m.p.click('[data-menu]'); await m.p.waitForSelector('#sheet-menu');
    const items = (await m.p.locator('#sheet-menu .mi b').allInnerTexts()).map((x) => x.trim());
    const ia = items.indexOf('Предложить иллюстрацию');
    ok(ia >= 0 && items[ia + 1] === 'Печатные колоды', `${kind}: в меню «Печатные колоды» сразу после «Предложить иллюстрацию»`);
    await m.p.click('#sheet-menu .mi[href*="/print-request"]'); await m.p.waitForSelector('#pf');
    ok(/from=menu/.test(m.p.url()), `${kind}: участник — форма из меню`);
    ok(await m.p.locator('#pf-contact').count() === 0 && await m.p.locator('#pf [name=email]').count() === 0, `${kind}: участнику контакт не спрашивают, блока «Как с вами свяжутся» нет`);
    await m.p.fill('#pf [name=country]', 'Россия'); await m.p.fill('#pf [name=city]', `Участник-${kind}`);
    await m.p.click('#pf [type=submit]'); await m.p.waitForSelector('.pr-state:not([hidden])');
    ok(/Вы оставили заявку на 1 колоду/.test(await m.p.locator('.pr-state').innerText()), `${kind}: участник — заявка принята`);
    await m.p.click('#backbar [data-back], #backbar [data-local]'); await m.p.waitForURL((u) => new URL(u).pathname === '/');
    ok(new URL(m.p.url()).pathname === '/', `${kind}: из меню — возврат на главную`);
    await m.c.close();
    // у администратора и ответственного — по одной записи
    for (const city of [`Гость-${kind}`, `Участник-${kind}`]) {
      const a = (await (await admin.request.get(B + '/api/print-requests')).json()).requests.filter((r) => r.city === city).length;
      const pr = (await (await printer.request.get(B + '/api/print-requests')).json()).requests.filter((r) => r.city === city).length;
      ok(a === 1 && pr === 1, `${kind}: «${city}» — одна запись у администратора и у ответственного`);
    }
  }
  // администратор (16.12.2026): в управлении «Печатные колоды» кнопки личной заявки нет; прежняя ссылка ?from=admin открывается
  // и «Назад» ведёт в раздел
  const ap = await admin.newPage();
  await ap.goto(B + '/admin/decks'); await ap.waitForSelector('.pr-run');
  ok(await ap.locator('.list.adm-rows .item').count() >= 4, 'админка: список заявок в разделе остаётся');
  ok(await ap.locator('.adm-main a[href*="/print-request?from=admin"]').count() === 0, 'админка: дублирующей кнопки подачи личной заявки нет');
  await ap.goto(B + '/print-request?from=admin'); await ap.waitForSelector('#pf');
  ok(await ap.locator('#pf [name=email]').count() === 0, 'админка: прежняя ссылка — форма от имени текущего пользователя (без email гостя)');
  await ap.click('#backbar [data-back], #backbar [data-local]'); await ap.waitForURL(/\/admin\/decks/);
  ok(/\/admin\/decks/.test(ap.url()), 'админка: возврат — в «Печатные колоды»');

  // ---- кабинет фасилитатора: два состояния ----
  for (const kind of ['iphone', 'desktop']) {
    const f = await ctxFor(br, kind);
    const fu = await emailLogin(f.c, `pf-fac-${kind}@example.org`, 'Фасилитатор');
    await admin.request.post(B + `/api/admin/users/${fu.id}/roles`, { headers: H, data: { role: 'facilitator', grant: true } });
    const col = (await (await f.c.request.post(B + '/api/collections', { headers: H, data: { title: `Подборка ${kind}` } })).json()).id;
    await f.c.request.put(B + `/api/collections/${col}/cards`, { headers: H, data: { codes: ['DC-0010', 'DC-0011'] } });
    // запланированная встреча — на акцент не влияет
    const day = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    await f.c.request.post(B + '/api/fac/meetings', { headers: H, data: { title: 'Плановая', country: 'Россия', city: 'Казань', venue: 'Кафе', language: 'ru', timezone: 'Europe/Moscow', capacity: 5, firstDate: `${day}T19:00` } });
    await f.p.goto(B + '/facilitator'); await f.p.waitForSelector('.fac-cab');
    const seq = async () => f.p.evaluate(() => [...document.querySelectorAll('.fac-cab h1, .fac-cab h2, .fac-cab .fac-chat, .fac-cab .fac-live, .fac-cab .fac-back, .fac-cab .fac-create, .fac-cab .fac-newcol, .fac-cab [data-k], .fac-cab [data-col], .fac-cab .fac-q, .fac-changes-l')]
      .map((e) => e.matches('h1,h2') ? e.textContent.trim() : e.dataset.k || (e.matches('[data-col]') ? 'col' : e.className.split(' ').find((c) => c.startsWith('fac-')))));
    const s0 = await seq();
    const exp0 = ['Кабинет фасилитатора', 'fac-chat', 'Мои встречи', 'fac-create', 'upcoming', 'past', 'Подборки для встреч', 'fac-newcol', 'col', 'Материалы для встречи', 'fac-q', 'noprint', 'print', 'fac-changes-l'];
    ok(JSON.stringify(s0) === JSON.stringify(exp0), `${kind}: порядок без пульта (${s0.join(' · ')})`);
    ok(await css(f.p, '.fac-create', 'backgroundColor') === YELLOW, `${kind}: без пульта — «Создать встречу» с жёлтой заливкой (плановая встреча не меняет акцент)`);
    ok(await css(f.p, '.fac-newcol', 'borderTopColor') === YELLOW && await css(f.p, '.fac-newcol', 'backgroundColor') !== YELLOW, `${kind}: «Создать подборку» — жёлтая обводка`);
    ok(await css(f.p, '.fac-chat', 'borderTopColor') !== YELLOW && await f.p.locator('.fac-chat svg').count() === 1, `${kind}: «Чат фасилитаторов» — пиктограмма, обычная обводка`);
    ok((await f.p.locator('[data-k="upcoming"] .fr-n').innerText()) === '1' && (await f.p.locator('[data-k="past"] .fr-n').innerText()) === '0', `${kind}: счётчики «Предстоящие» 1, «Прошедшие» 0`);
    const chl = f.p.locator('.fac-changes-l a');
    ok(await css(f.p, '.fac-changes-l a', 'color') === 'rgb(255, 255, 255)' && /underline/.test(await css(f.p, '.fac-changes-l a', 'textDecorationLine')) && await css(f.p, '.fac-changes-l', 'borderTopWidth') === '0px', `${kind}: «Изменения в коллекции» — белая подчёркнутая ссылка без рамки`);
    ok(!/[→›»]/.test(await f.p.locator('.fac-cab').innerText()), `${kind}: в кабинете нет декоративных стрелок`);
    ok(await noHScroll(f.p), `${kind}: кабинет без горизонтальной прокрутки`);
    await f.p.screenshot({ path: OUT + `pf-cab-idle-${kind}.png`, fullPage: true });
    // переходы: подборка, создание подборки, PDF, заявка, без колоды, изменения
    await f.p.click('[data-col]'); await f.p.waitForURL(/\/facilitator\/c\/\d+/); await f.p.waitForSelector('#live-start', { timeout: 8000 }).catch(() => {});
    ok(await f.p.locator('#live-start').count() === 1 && /Начать встречу/.test(await f.p.locator('#live-start').innerText()), `${kind}: подборка открывается, внутри — «Начать встречу»`);
    await f.p.goto(B + '/facilitator'); await f.p.waitForSelector('.fac-newcol');
    await f.p.click('.fac-newcol'); await f.p.waitForURL(/\/facilitator\/collections\?new=1/);
    ok(true, `${kind}: «Создать подборку» → создание подборки`);
    await f.p.goto(B + '/facilitator'); await f.p.waitForSelector('.fac-q');
    await f.p.click('.fac-q > summary');
    ok(await f.p.locator('.fac-q [data-qbg]').first().isVisible(), `${kind}: «Вопросы для встречи» раскрываются — выбор фона`);
    const pdf = await f.p.locator('.fac-q [data-qdl-wrap] a, .fac-q [data-qdl-wrap] button').first();
    const href = await pdf.getAttribute('href').catch(() => null) || await pdf.getAttribute('data-url').catch(() => null) || '/guide/questions-white.pdf';
    const pr = await f.c.request.get(B + (href.startsWith('http') ? new URL(href).pathname : href));
    ok(pr.ok() && /pdf/.test(pr.headers()['content-type'] || ''), `${kind}: PDF вопросов доступен (${href})`);
    await f.p.click('[data-k="noprint"]'); await f.p.waitForURL(/\/facilitator\/with-app/);
    ok(true, `${kind}: «Как провести встречу без колоды» → руководство`);
    await f.p.goto(B + '/facilitator'); await f.p.click('[data-k="print"]'); await f.p.waitForURL(/\/print-request\?from=facilitator/);
    await f.p.waitForSelector('#pf');
    await f.p.click('#backbar [data-back], #backbar [data-local]'); await f.p.waitForURL(/\/facilitator$/);
    ok(/\/facilitator$/.test(f.p.url()), `${kind}: заявка из кабинета и возврат в кабинет`);
    await f.p.click('.fac-changes-l a'); await f.p.waitForURL(/\/facilitator\/changes/);
    ok(true, `${kind}: «Изменения в коллекции» открываются`);
    // идёт встреча
    const live = await (await f.c.request.post(B + '/api/fac/live', { headers: H, data: { collectionId: col } })).json();
    await f.p.goto(B + '/facilitator'); await f.p.waitForSelector('.fac-live');
    const s1 = await seq();
    const exp1 = ['Кабинет фасилитатора', 'fac-chat', 'Мои встречи', 'fac-live', 'fac-back', 'fac-create', 'upcoming', 'past', 'Подборки для встреч', 'fac-newcol', 'col', 'Материалы для встречи', 'fac-q', 'noprint', 'print', 'fac-changes-l'];
    ok(JSON.stringify(s1) === JSON.stringify(exp1), `${kind}: порядок во время встречи (${s1.join(' · ')})`);
    const lt = await f.p.locator('.fac-live').innerText();
    ok(/Идёт встреча/.test(lt) && lt.includes(`Подборка ${kind}`) && /сегодня, \d{1,2}:\d{2}/.test(lt), `${kind}: «Идёт встреча», название и время начала (${lt.replace(/\s+/g, ' ')})`);
    ok(await css(f.p, '.fac-back', 'backgroundColor') === YELLOW && await css(f.p, '.fac-create', 'backgroundColor') !== YELLOW && await css(f.p, '.fac-create', 'borderTopColor') === YELLOW, `${kind}: «Вернуться в пульт» — заливка, «Создать встречу» — обводка`);
    await f.p.screenshot({ path: OUT + `pf-cab-live-${kind}.png`, fullPage: true });
    await f.p.click('.fac-back'); await f.p.waitForURL(new RegExp(`/facilitator/live/${live.id}`));
    ok(true, `${kind}: «Вернуться в пульт» открывает пульт этой встречи`);
    await f.c.request.post(B + `/api/fac/live/${live.id}/end`, { headers: H, data: {} });
    await f.p.goto(B + '/facilitator'); await f.p.waitForSelector('.fac-create');
    ok(await f.p.locator('.fac-live, .fac-back').count() === 0 && await css(f.p, '.fac-create', 'backgroundColor') === YELLOW, `${kind}: после завершения блок исчез, «Создать встречу» снова с заливкой`);
    ok(!f.errs.length, `${kind}: кабинет без ошибок JS ${f.errs.join('; ')}`);
    await f.c.close();
  }

  // ---- EN ----
  const e = await ctxFor(br, 'iphone', 'en-US');
  await e.p.goto(B + '/print-request?lang=en'); await e.p.waitForSelector('.pr-gauge');
  if (!/Printed decks/.test(await e.p.locator('h1').innerText())) { await e.p.evaluate(() => { try { localStorage.setItem('dc_lang', 'en'); } catch { /* */ } }); await e.p.reload(); await e.p.waitForSelector('.pr-gauge'); }
  const en = await e.p.locator('.pr-page').innerText();
  ok(/Printed decks/.test(en) && !(await e.p.locator('h1 br').count()), 'EN: заголовок «Printed decks» одной строкой');
  ok(/Price for one deck of 40 cards in a hard box\.\nDelivery is paid separately\./.test(en) && /30–49 decks/.test(en) && /Sign in and leave a request/.test(en), 'EN: тексты страницы на английском');
  ok(!/[А-Яа-яЁё]/.test(en), 'EN: на странице нет русского текста');
  ok(!e.errs.length, `EN: без ошибок JS ${e.errs.join('; ')}`);
  await br.close();
  const fails = res.filter((r) => r.startsWith('FAIL'));
  console.log(`\n${res.length - fails.length} PASS, ${fails.length} FAIL`);
  process.exit(fails.length ? 1 : 0);
})().catch((x) => { console.error(x); process.exit(2); });
