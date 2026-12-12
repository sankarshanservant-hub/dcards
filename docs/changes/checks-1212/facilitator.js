// 12.12 F1: «Подборки для встреч» (§1) и форма «Новая встреча» (§4). Сервер: PORT=3121 (или B=…), демо-режим.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3121';
const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const login = (p, as) => p.evaluate(async (as) => (await fetch('/api/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: location.origin }, body: JSON.stringify({ as }) })).status, as);
const vis = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); return !!e && !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length); }, sel);
const before = (p, a, b) => p.evaluate(([a, b]) => !!(document.querySelector(a).compareDocumentPosition(document.querySelector(b)) & Node.DOCUMENT_POSITION_FOLLOWING), [a, b]);
(async () => {
  const br = await chromium.launch();
  for (const [name, dev] of [['iPhone', devices['iPhone 13']], ['desktop', { viewport: { width: 1280, height: 900 } }]]) {
    const c = await br.newContext({ ...dev, locale: 'ru-RU' }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/?lang=ru'); await login(p, 'facilitator');
    // §1
    await p.goto(B + '/facilitator/collections'); await p.waitForSelector('#newcol');
    ok((await p.textContent('.page-head h1')).trim() === 'Подборки для встреч', `${name} §1 заголовок`);
    const lines = await p.locator('.col-intro p').allInnerTexts();
    ok(JSON.stringify(lines) === JSON.stringify(['До 40 карт из галереи.', 'Участники открывают подборку по ссылке или QR-коду без регистрации.', 'Карты из раздела «Мои подборки» сюда не попадают.']), `${name} §1 три строки: ${JSON.stringify(lines)}`);
    const main = await p.locator('main').innerText();
    ok(!/Личные подборки из меню/.test(main), `${name} §1 нет «Личные подборки из меню»`);
    ok((await p.textContent('#newcol label')).trim() === 'Название новой подборки', `${name} §1 заголовок поля`);
    ok(await before(p, '.col-intro', '#newcol label') && await before(p, '#newcol label', '#newcol-title') && await before(p, '#newcol-title', '#newcol [type=submit]'), `${name} §1 порядок: описание → заголовок → поле → кнопка`);
    ok(/Создать подборку/.test(await p.textContent('#newcol [type=submit]')), `${name} §1 кнопка «Создать подборку»`);
    await p.screenshot({ path: `${OUT}col-${name}.png`, fullPage: true });
    // подборка открывается по ссылке без аккаунта
    const cols = await p.evaluate(async () => (await (await fetch('/api/collections')).json()).collections);
    const withCards = cols.find((x) => x.cardCount > 0);
    if (withCards) {
      await p.click(`[data-share="${withCards.slug}"]`); await p.waitForSelector('.qr-overlay');
      const qrText = await p.locator('.qr-overlay').innerText();
      ok(qrText.includes('/s/' + withCards.slug) || (await p.locator(`.qr-overlay [href*="/s/${withCards.slug}"], .qr-overlay [value*="/s/${withCards.slug}"]`).count()) > 0 || (await p.locator('.qr-overlay img, .qr-overlay svg, .qr-overlay canvas').count()) > 0, `${name} §1 QR подборки показан`);
      const g = await br.newContext(dev); const gp = await g.newPage();
      await gp.goto(`${B}/s/${withCards.slug}`); await gp.waitForTimeout(1500);
      const n = await gp.locator('main img').count();
      ok(n > 0, `${name} §1 гость открыл подборку по ссылке без входа: картинок ${n}`);
      await g.close();
    } else ok(false, `${name} §1 нет демо-подборки с картами для проверки ссылки`);
    // §4
    await p.goto(B + '/facilitator/m/new'); await p.waitForSelector('#mf');
    const legends = await p.locator('#mf legend').allInnerTexts();
    ok(legends[0] === 'Формат встречи', `${name} §4 первый раздел «Формат встречи»: ${JSON.stringify(legends)}`);
    ok(!legends.includes('Как проходит') && legends.filter((x) => /^Формат/.test(x)).length === 1, `${name} §4 один заголовок «Формат…», нет «Как проходит»`);
    ok(await p.locator('#mf [name=format]').count() === 2, `${name} §4 выбор «самостоятельная / часть события» на месте`);
    const borders = await p.evaluate(() => [...document.querySelectorAll('#mf fieldset')].map((f) => getComputedStyle(f).borderTopWidth));
    ok(borders.every((b) => b === '0px'), `${name} §4 нет промежуточных рамок: ${borders.join(',')}`);
    ok(await p.evaluate(() => getComputedStyle(document.querySelector('#mf')).borderTopWidth) !== '0px' || await p.evaluate(() => getComputedStyle(document.querySelector('#mf')).boxShadow) !== 'none', `${name} §4 общая рамка формы есть`);
    // живая
    ok(!(await vis(p, '[name=platformPick]')) && !(await vis(p, '[name=joinInfo]')), `${name} §4 живая: платформа и подключение скрыты`);
    ok(await vis(p, '[name=city]') && await before(p, '.date-btn', '[name=city]'), `${name} §4 живая: «Когда» → «Где»`);
    // онлайн
    await p.check('[name=mode][value=online]');
    ok(await vis(p, '[name=platformPick]') && await vis(p, '[name=joinInfo]') && !(await vis(p, '[name=city]')), `${name} §4 онлайн: платформа и подключение видны, «Где» скрыто`);
    ok(await before(p, '[name=platformPick]', '[name=joinInfo]') && await before(p, '[name=joinInfo]', '.date-btn'), `${name} §4 онлайн: платформа → подключение → «Когда»`);
    // дата работает в онлайн-формате
    const day = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    await p.locator('.date-btn').scrollIntoViewIfNeeded();
    const hit = await p.evaluate(() => { const b = document.querySelector('.date-btn').getBoundingClientRect(); const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return el && el.matches('[data-date-input]'); });
    ok(hit, `${name} §4 онлайн: касание кнопки даты попадает в поле даты`);
    await p.fill('[data-date-input]', day); await p.fill('[data-time-input]', '19:00');
    ok(await p.evaluate(() => document.querySelector('[name=firstDate]').value) === `${day}T19:00`, `${name} §4 онлайн: дата и время заполнены`);
    await p.fill('[name=joinInfo]', 'https://zoom.example.org/j/999');
    await p.screenshot({ path: `${OUT}meet-online-${name}.png`, fullPage: true });
    // обратно на живую: дата сохранилась и работает, подключение не уходит
    await p.check('[name=mode][value=live]');
    ok(await p.evaluate(() => document.querySelector('[name=firstDate]').value) === `${day}T19:00`, `${name} §4 живая: дата сохранилась после переключения`);
    await p.fill('[data-time-input]', '18:30');
    ok(await p.evaluate(() => document.querySelector('[name=firstDate]').value) === `${day}T18:30`, `${name} §4 живая: время меняется`);
    await p.fill('[name=city]', 'Казань'); await p.locator('[name=city]').blur();
    await p.waitForSelector('#place .ok', { timeout: 15000 }).catch(() => {});
    ok(await p.locator('#place .ok').count() === 1, `${name} §4 живая: город определился`);
    await p.fill('#mf-title', `Проверка F1 ${name}`);
    const reqP = p.waitForRequest((r) => r.url().endsWith('/api/fac/meetings') && r.method() === 'POST');
    await p.click('#mf [type=submit]');
    const body = JSON.parse((await reqP).postData());
    ok(body.mode === 'live' && !body.joinInfo && !body.platform && !body.platformPick, `${name} §4 в запросе живой встречи нет данных подключения: ${JSON.stringify({ joinInfo: body.joinInfo, platform: body.platform, platformPick: body.platformPick })}`);
    await p.waitForURL(/\/facilitator\/m\/\d+/, { timeout: 15000 }).catch(() => {});
    const mid = (p.url().match(/\/facilitator\/m\/(\d+)/) || [])[1];
    if (mid) {
      const saved = await p.evaluate(async (id) => (await fetch('/api/fac/meetings/' + id)).json(), mid);
      ok(saved.mode === 'live' && saved.joinInfo === '' && saved.platform === '', `${name} §4 сохранённая живая встреча без подключения`);
    } else ok(false, `${name} §4 встреча не создалась: ${await p.textContent('#err')}`);
    // ширина на телефоне
    await p.goto(B + '/facilitator/m/new'); await p.waitForSelector('#mf');
    const w = await p.evaluate(() => { const f = document.querySelector('#mf'); const i = document.querySelector('#mf [name=city]'); return { page: document.documentElement.scrollWidth > innerWidth, form: Math.round(f.getBoundingClientRect().width), input: Math.round(i.getBoundingClientRect().width), vw: innerWidth }; });
    ok(!w.page && (name !== "iPhone" || w.input >= w.form - 60), `${name} §4 ширина: форма ${w.form}px, поле города ${w.input}px, экран ${w.vw}px`);
    await p.screenshot({ path: `${OUT}meet-live-${name}.png`, fullPage: true });
    ok(errs.length === 0, `${name} ошибок JS: ${errs.join('; ')}`);
    await c.close();
  }
  await br.close();
  console.log(res.join('\n'));
  if (res.some((r) => r.startsWith('FAIL'))) process.exitCode = 1;
})();
