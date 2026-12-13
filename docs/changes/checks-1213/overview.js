// п.13 (13.12.2026): «Обзор» — стартовая страница кабинета администратора.
// Запуск: B=http://localhost:3601 ADMIN_PASSWORD=<пароль владельца> OUT=/папка/ node overview.js
// Сервер — свой, с отдельной пустой DATA_DIR (без SMTP_URL: код входа — в ответе как demoCode). Почты — *@example.org.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3601'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || process.env.PASS || '';
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };

async function call(method, url, body, visitor, cookie) {
  const headers = { Origin: B }; if (body) headers['Content-Type'] = 'application/json'; if (visitor) headers['X-DC-Visitor'] = visitor; if (cookie) headers.Cookie = cookie;
  const r = await fetch(B + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: r.status, json: j, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
const vis = (s) => ('visitor-ov' + s + 'xxxxxxxxxxxxxxxxxxxx').slice(0, 24);

async function open(br, mobile, lang = 'ru-RU') {
  const c = await br.newContext({ ...(mobile ? devices['iPhone 13'] : { viewport: { width: 1363, height: 936 } }), locale: lang });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await c.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } });
  return { c, p, errs };
}
const blockText = (p, id) => p.locator(`#ov-${id} [data-box]`).innerText();

(async () => {
  const br = await chromium.launch();
  // 1) чистая база: нули
  for (const [mobile, tag] of [[true, 'iphone13'], [false, 'desktop']]) {
    const { c, p, errs } = await open(br, mobile);
    await p.goto(B + '/'); // вход в кабинет — из меню профиля
    await p.goto(B + '/admin'); await p.waitForSelector('#ov-top [data-box] p, #ov-top [data-box] ol');
    // 15.12.2026: h1 — «Кабинет администратора», название раздела — h2 .adm-sec
    ok((await p.locator('h1').innerText()).trim() === 'Кабинет администратора' && (await p.locator('.adm-sec').innerText()).trim() === 'Обзор', `${tag}: /admin — «Обзор»`);
    ok(/Пока ни одну карту не выбрали/.test(await blockText(p, 'top')), `${tag}: нули — «Пока ни одну карту не выбрали»`);
    await p.waitForSelector('#ov-done:not([hidden]), #ov-att:not([hidden]) .list');
    ok(/Сейчас всё разобрано/.test(await p.locator('#ov-done').innerText()) && await p.locator('#ov-att').isHidden(), `${tag}: пусто — «Сейчас всё разобрано»`);
    await p.waitForSelector('#ov-x .ov-steps');
    const xs = await blockText(p, 'x');
    ok(/из 0 созданных · —/.test(xs) && !/NaN|Infinity/.test(xs), `${tag}: нулевой знаменатель — тире`);
    ok(!errs.length, `${tag}: чистая база без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // 2) непустая выборка: обмены (создан; поделились; открыт и с ответом) и выборы карт
  const cards = (await call('GET', '/api/cards')).json.cards;
  const [k1, k2, k3, k4] = cards.map((x) => x.code);
  const A = vis('a'); const Bv = vis('b');
  await call('POST', '/api/exchanges', { code: k1, text: 'Только создан', name: 'Аня', clientKey: 'ov1' }, A);
  const x2 = (await call('POST', '/api/exchanges', { code: k2, text: 'Отправлен', name: 'Аня', clientKey: 'ov2' }, A)).json;
  await call('POST', `/api/x/${x2.secret}/sent`, { via: 'copy' }, A);
  const x3 = (await call('POST', '/api/exchanges', { code: k3, text: 'С ответом', name: 'Аня', clientKey: 'ov3' }, A)).json;
  await call('POST', `/api/x/${x3.secret}/sent`, { via: 'share' }, A);
  const fw = (await call('GET', `/api/x/${x3.secret}`, null, Bv)).json;
  await call('GET', `/api/x/${fw.redirect}`, null, Bv);
  const an = await call('POST', `/api/x/${fw.redirect}/answer`, { text: 'Ответ Бориса', name: 'Борис', answerKey: 'ovb' }, Bv);
  ok(an.status < 300, `данные: ответ на обмен (${an.status})`);
  for (const [code, n] of [[k4, 3], [k2, 2], [k1, 1], [k3, 1]]) for (let i = 0; i < n; i++) await call('POST', `/api/cards/${code}/choose`, { visitorId: vis(`c${code}${i}`) }, vis(`c${code}${i}`));
  // заявка на роль куратора — очередь «Заявки кураторов» (?type=cur)
  const r1 = await call('POST', '/api/auth/request', { email: 'ov-cur@example.org' });
  const m = await call('POST', '/api/auth/verify', { email: 'ov-cur@example.org', code: r1.json.demoCode, name: 'Кандидат' });
  const ca = await call('POST', '/api/curator/application', { name: 'Кандидат', contact: 'ov-cur@example.org', motivation: 'Хочу помогать кураторам с отбором иллюстраций.' }, null, m.cookie);

  const own = await call('POST', '/api/auth/owner', { password: PASS }); const adm = own.cookie;
  const X = (await call('GET', '/api/admin/exchange-stats?days=30', null, null, adm)).json;
  const T = (await call('GET', '/api/admin/cards', null, null, adm)).json.cards.filter((c) => c.selections > 0).sort((a, b) => b.selections - a.selections || a.number - b.number).slice(0, 3);
  const O = (await call('GET', '/api/admin/overview', null, null, adm)).json;
  const AT = (await call('GET', '/api/admin/attention', null, null, adm)).json;

  for (const [mobile, tag] of [[true, 'iphone13'], [false, 'desktop']]) {
    const { c, p, errs } = await open(br, mobile);
    await p.goto(B + '/');
    // вход в кабинет из меню профиля → обзор
    const menuBtn = p.locator('#menu-btn, [data-menu], .avatar-btn, button[aria-haspopup]').first();
    if (await menuBtn.count()) { await menuBtn.click().catch(() => {}); }
    const link = p.locator(`a[href$="/admin"]`).first();
    if (await link.count() && await link.isVisible().catch(() => false)) { await link.click(); await p.waitForURL(/\/admin$/); }
    else await p.goto(B + '/admin');
    ok(new URL(p.url()).pathname === '/admin', `${tag}: вход в кабинет → /admin`);
    await p.waitForSelector('#ov-x .ov-steps'); await p.waitForSelector('#ov-top [data-box] ol'); await p.waitForSelector('#ov-done:not([hidden]), #ov-att:not([hidden]) .list');
    // навигация: первая группа «Обзор», «Статистика» внутри, «Требует внимания» отдельным пунктом нет
    const groups = await p.locator('.adm-gl').allInnerTexts();
    ok(/^Обзор/.test(groups[0].trim()), `${tag}: первый пункт — «Обзор» (${groups[0].trim()})`);
    ok(!groups.some((g) => /^Требует внимания/.test(g.trim())), `${tag}: пункта «Требует внимания» нет`);
    ok(await p.locator('.adm-subs').count() === 0 && await p.locator('.ov-stats-link a[href$="/admin/stats"]').count() === 1, `${tag}: подпунктов у обзора нет, «Статистика за период» — ссылкой на обзоре`);
    // итоги
    const tot = await p.locator('#ov-totals').innerText();
    ok(tot.includes(String(O.users)) && tot.includes(String(O.cards.published)), `${tag}: итоги = /overview (${O.users} участников, ${O.cards.published} карт)`);
    // обмены: ступени и доли = данные подробностей
    const steps = await p.locator('#ov-x .ov-step > b').allInnerTexts();
    const pa = X.personal.all;
    ok(steps.join(',') === [pa.created, pa.sent, pa.opened, pa.answered].join(','), `${tag}: ступени ${steps.join(' → ')} = данные (${pa.created}/${pa.sent}/${pa.opened}/${pa.answered})`);
    ok(pa.created === 3 && pa.sent === 2 && pa.opened === 1 && pa.answered === 1, `${tag}: выборка непустая 3/2/1/1`);
    const xt = await blockText(p, 'x');
    ok(xt.includes(`ответили на ${pa.answered} из ${pa.opened} открытых`), `${tag}: «ответили на 1 из 1 открытых»`);
    ok(xt.includes(`Ответивших (уникальных): ${X.responders}`), `${tag}: уникальных ответивших — ${X.responders}`);
    ok(!/доставлен/i.test(xt) && !/новым людям/.test(xt), `${tag}: нет «доставки» и «новых людей»`);
    await p.locator('#ov-x summary').click();
    const rows = await p.locator('#ov-x .ov-more tr').allInnerTexts();
    ok(rows[0].includes(String(pa.created)) && rows[3].includes(`${pa.answered} из ${pa.opened}`), `${tag}: «Подробнее» — та же таблица`);
    ok(!/могут пересекаться|гипотезы|Считаются приглашения/.test(await p.locator('#ov-x .ov-more').innerText()), `${tag}: в «Подробнее» — только таблица, без пояснений (15.12.2026)`);
    // выбор карт = таблица
    const topCodes = await p.locator('#ov-top .ov-top b:not(.ov-num b)').allInnerTexts();
    const topNums = await p.locator('#ov-top .ov-num b').allInnerTexts();
    ok(topCodes.join(',') === T.map((x) => x.code).join(',') && topNums.join(',') === T.map((x) => x.selections).join(','), `${tag}: топ-3 = таблица (${topCodes.map((x, i) => x + ':' + topNums[i]).join(', ')})`);
    ok(/за всё время/i.test(await p.locator('#ov-top').innerText()) && !/%/.test(await blockText(p, 'top')), `${tag}: период «за всё время», без процента`);
    // очереди
    ok(AT.curApps === 1 ? await p.locator('#ov-att a[href$="/admin/applications?type=cur"]').count() === 1 : true, `${tag}: заявка куратора — ссылка с ?type=cur (${ca.status})`);
    const sw = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    ok(sw, `${tag}: без горизонтальной прокрутки`);
    await p.screenshot({ path: OUT + `overview-${tag}.png`, fullPage: true });
    // переход «Статистика всех карт» → таблица по числу выборов
    await p.click('#ov-top a[href*="sort=popular"]'); await p.waitForSelector('#rows .item');
    ok(await p.locator('#sort').inputValue() === 'popular', `${tag}: «Статистика всех карт» — сортировка по выборам`);
    const firstRow = await p.locator('#rows .item').first().innerText();
    ok(firstRow.includes(T[0].code), `${tag}: первая строка таблицы — ${T[0].code}`);
    await p.goBack(); await p.waitForSelector('#ov-done:not([hidden]), #ov-att:not([hidden]) .list');
    if (AT.curApps === 1) { await p.click('#ov-att a[href$="type=cur"]'); await p.waitForURL(/type=cur/); ok(true, `${tag}: переход к заявкам кураторов с фильтром`); }
    ok(!errs.length, `${tag}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // 3) ошибка одного блока и «Повторить»
  {
    const { c, p, errs } = await open(br, false);
    let fail = true;
    await p.route('**/api/admin/top-cards', (r) => (fail ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server_error"}' }) : r.continue()));
    await p.goto(B + '/admin'); await p.waitForSelector('#ov-top [data-retry]');
    ok(await p.locator('#ov-x .ov-steps').count() === 1, 'ошибка блока: остальные блоки на месте');
    fail = false; await p.click('#ov-top [data-retry]'); await p.waitForSelector('#ov-top .ov-top');
    ok(true, 'ошибка блока: «Повторить» загрузил блок');
    ok(!errs.length, `ошибка блока: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  // 4) EN
  {
    const { c, p, errs } = await open(br, true, 'en-US');
    await p.goto(B + '/admin?lang=en'); await p.waitForSelector('#ov-x .ov-steps');
    const t = await p.locator('.adm-main').innerText();
    ok(/Overview/.test(t) && /Exchanges, last 30 days/.test(t) && /Card choices/.test(t) && /Need attention/.test(t), 'EN: заголовки блоков');
    // имена авторов карт — данные, не интерфейс: их не проверяем
    const ui = await p.evaluate(() => { const r = document.querySelector('.adm-main').cloneNode(true); r.querySelectorAll('.ov-top .body .muted, .adm-side').forEach((x) => x.remove()); return r.innerText; });
    const ru = ui.match(/[А-Яа-яЁё]{3,}[^\n]*/g);
    ok(!ru, `EN: блоки без русского текста ${ru ? ru.slice(0, 3).join(' | ') : ''}`);
    await p.screenshot({ path: OUT + 'overview-en.png', fullPage: true });
    ok(!errs.length, `EN: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  // 5) участник: ни данных, ни экрана
  {
    const c = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' }); const p = await c.newPage();
    const r = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email: 'ov-member@example.org' } })).json();
    await c.request.post(B + '/api/auth/verify', { headers: H, data: { email: 'ov-member@example.org', code: r.demoCode, name: 'Участник' } });
    ok((await c.request.get(B + '/api/admin/top-cards')).status() === 403, 'участник: /top-cards — 403');
    await p.goto(B + '/admin'); await p.waitForTimeout(800);
    ok(await p.locator('#ov-x').count() === 0, 'участник: обзора нет');
    await c.close();
  }
  await br.close();
  console.log(`\n${res.filter((x) => x.startsWith('PASS')).length} PASS, ${res.filter((x) => x.startsWith('FAIL')).length} FAIL`);
})();
