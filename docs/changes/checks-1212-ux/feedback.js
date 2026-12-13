// UX-аудит 12.12.2026, п.9: раздел «Отзывы», форма «Ваш отзыв», разрешение участника и публикация администратором.
// Сервер — локальный, своя DATA_DIR, ADMIN_PASSWORD. Запуск: B=http://localhost:<порт> OUT=<папка>/ ADMIN_PASSWORD=… node feedback.js
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3171'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
(async () => {
  const br = await chromium.launch();
  const H = { Origin: B, 'Content-Type': 'application/json' };
  for (const [name, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    // --- гость: меню, пустой список, форма ---
    const c = await br.newContext({ ...opts, locale: 'ru-RU' }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/'); await p.click('[data-menu]'); await p.waitForSelector('.panel');
    const menu = await p.locator('.panel').innerText();
    ok(/Отзывы/.test(menu) && !/Оставить отзыв/.test(menu), `${name}: гость — в меню «Отзывы», без «Оставить отзыв»`);
    await p.locator('.panel a', { hasText: 'Отзывы' }).click(); await p.waitForURL(/\/feedback$/);
    await p.waitForSelector('#sfl:not([aria-busy])');
    ok(await p.locator('h1').innerText() === 'Отзывы', `${name}: страница «Отзывы»`);
    const empty = name === 'iphone';
    if (empty) ok(/Опубликованных отзывов пока нет/.test(await p.locator('main').innerText()), `${name}: пустой список`);
    ok(await p.locator('.sf-add', { hasText: 'Оставить отзыв' }).locator('svg').count() === 1, `${name}: кнопка с плюсом «Оставить отзыв»`);
    await p.screenshot({ path: OUT + name + '-list-empty.png' });
    await p.click('.sf-add'); await p.waitForURL(/\/feedback\/new$/); await p.waitForSelector('#sf-text');
    const txt = await p.locator('main').innerText();
    ok(!/Отзыв о проекте|Карты Диалога|Регистрация не нужна/.test(txt), `${name}: нет «Отзыв о проекте», «Карты Диалога», «Регистрация не нужна»`);
    ok((txt.match(/Ваш отзыв/g) || []).length === 1 && txt.trim().startsWith('Ваш отзыв'), `${name}: «Ваш отзыв» — первая подпись, один раз`);
    ok(!(await p.locator('#sf-text').getAttribute('placeholder')), `${name}: в поле нет подсказки`);
    const order = await p.evaluate(() => ['#sf-text', '#h-sft', '#sf-pub', '#sf-name', '#sff button[type=submit]'].map((q) => document.querySelector(q).getBoundingClientRect().top));
    ok(order.every((v, i) => i === 0 || v > order[i - 1]), `${name}: порядок поле → подпись → галочка → имя → «Отправить»`);
    ok(await p.evaluate(() => { const b = document.querySelector('#sff button[type=submit]'); return !b.parentElement.nextElementSibling; }), `${name}: после «Отправить» форма заканчивается`);
    ok(await p.locator('label[for=sf-name]').innerText() === 'Имя (по желанию)', `${name}: подпись «Имя (по желанию)»`);
    // высота поля
    const h = () => p.locator('#sf-text').evaluate((t) => t.getBoundingClientRect().height);
    const lh = await p.locator('#sf-text').evaluate((t) => parseFloat(getComputedStyle(t).lineHeight));
    const h0 = await h();
    ok(h0 > lh * 2 - 2 && h0 < lh * 2 + 32, `${name}: пустое поле — две строки (${Math.round(h0)}, строка ${lh})`);
    await p.locator('#sf-text').pressSequentially('Первая'); await p.keyboard.press('Enter'); await p.keyboard.type('Вторая');
    const h2 = await h(); ok(Math.abs(h2 - h0) < 2, `${name}: две строки — высота прежняя`);
    await p.keyboard.press('Enter'); await p.keyboard.type('Третья');
    const h3 = await h(); ok(h3 > h0 + lh * 0.8, `${name}: третья строка — поле выросло (${Math.round(h0)} → ${Math.round(h3)})`);
    await p.locator('#sf-text').fill('строка\n'.repeat(6) + 'седьмая'); await p.locator('#sf-text').dispatchEvent('input');
    const h7 = await h(); ok(h7 > h3 + lh * 3, `${name}: вставка многострочного текста — поле выросло (${Math.round(h7)})`);
    const sh = await p.locator('#sf-text').evaluate((t) => t.scrollHeight <= t.clientHeight + 1); ok(sh, `${name}: весь текст виден без прокрутки внутри поля`);
    await p.locator('#sf-text').fill('очень длинное слово '.repeat(30)); await p.locator('#sf-text').dispatchEvent('input');
    ok(await h() > h0 + lh, `${name}: перенос по ширине — поле растёт`);
    await p.locator('#sf-text').fill(''); await p.locator('#sf-text').dispatchEvent('input');
    ok(Math.abs(await h() - h0) < 2, `${name}: после удаления текста — снова две строки`);
    // галочка: подпись меняется; клик по тексту ставит галочку
    const hint = () => p.locator('#h-sft').innerText();
    ok(await hint() === 'Отзыв увидит только администратор проекта.' && !(await p.isChecked('#sf-pub')), `${name}: по умолчанию галочка снята, подпись «только администратор»`);
    await p.locator('label.check', { hasText: 'Разрешаю сделать отзыв публичным' }).locator('span').click();
    ok(await p.isChecked('#sf-pub') && await hint() === 'Администратор проекта сможет опубликовать ваш отзыв.', `${name}: клик по тексту ставит галочку, подпись меняется`);
    await p.locator('label.check span').click();
    ok(!(await p.isChecked('#sf-pub')) && await hint() === 'Отзыв увидит только администратор проекта.', `${name}: снять галочку — исходная подпись`);
    // ошибка: форма открыта, значения на месте
    await p.fill('#sf-text', `Ошибка ${name}`); await p.fill('#sf-name', 'Имя при ошибке');
    await p.route('**/api/site-feedback', (r) => r.request().method() === 'POST' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server"}' }) : r.continue());
    await p.click('#sff button[type=submit]'); await p.waitForTimeout(400);
    ok(/\/feedback\/new$/.test(p.url()) && await p.inputValue('#sf-text') === `Ошибка ${name}` && await p.inputValue('#sf-name') === 'Имя при ошибке' && (await p.locator('#sferr').innerText()).length > 0, `${name}: ошибка — форма открыта, текст и имя на месте`);
    await p.unroute('**/api/site-feedback');
    // поставить → снять → отправить (без разрешения), имя пустое
    await p.fill('#sf-text', `Без разрешения ${name}`); await p.fill('#sf-name', '');
    await p.check('#sf-pub'); await p.uncheck('#sf-pub');
    await p.click('#sff button[type=submit]'); await p.waitForURL(/\/feedback$/);
    ok(/Спасибо, отзыв отправлен/.test(await p.locator('.act-note').innerText()), `${name}: после отправки — «Отзывы» и строка «Спасибо, отзыв отправлен» (не всплывает, 12.12.2026)`);
    // верхняя навигация из формы — к списку
    await p.click('.sf-add'); await p.waitForURL(/\/feedback\/new$/);
    await p.locator('#backbar .nav-ic').last().click(); await p.waitForURL(/\/feedback$/);
    ok(await p.locator('h1').innerText() === 'Отзывы', `${name}: верхняя стрелка из формы — к списку`);
    // с разрешением и с именем
    await p.goto(B + '/feedback/new'); await p.waitForSelector('#sf-text');
    await p.fill('#sf-text', `С разрешением ${name}\nвторая строка`); await p.fill('#sf-name', `Гость ${name}`); await p.check('#sf-pub');
    await p.screenshot({ path: OUT + name + '-form.png' });
    await p.click('#sff button[type=submit]'); await p.waitForURL(/\/feedback$/);
    // и с разрешением без имени
    await p.goto(B + '/feedback/new'); await p.waitForSelector('#sf-text');
    await p.fill('#sf-text', `Без имени ${name}`); await p.check('#sf-pub'); await p.click('#sff button[type=submit]'); await p.waitForURL(/\/feedback$/);
    await p.waitForSelector('#sfl:not([aria-busy])');
    ok(!(await p.locator('#sfl').innerText()).includes(name), `${name}: до публикации публичный список не пополнился`);
    ok(!errs.length, `${name}: гость без ошибок JS ${errs.join('; ')}`);
    // --- вошедший: меню ---
    const email = `fb-${name}@example.org`;
    const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
    await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name: 'Проверка ' + name } });
    await p.goto(B + '/'); await p.click('[data-menu]'); await p.waitForSelector('.panel');
    const m2 = await p.locator('.panel').innerText();
    ok(/Отзывы/.test(m2) && !/Оставить отзыв/.test(m2), `${name}: вошедший — в меню «Отзывы»`);
    await p.locator('.panel a', { hasText: 'Отзывы' }).click(); await p.waitForURL(/\/feedback$/);
    await p.click('.sf-add'); await p.waitForSelector('#sf-text');
    ok(!(await p.inputValue('#sf-name')), `${name}: вошедшему имя не подставляется само`);
    await c.close();

    // --- администратор: оба отзыва видны, публикуем разрешённые ---
    const ca = await br.newContext({ ...opts, locale: 'ru-RU' }); const pa = await ca.newPage(); const aerr = []; pa.on('pageerror', (e) => aerr.push(e.message));
    await ca.request.post(B + '/api/auth/owner', { headers: H, data: { password: process.env.ADMIN_PASSWORD } });
    await pa.goto(B + '/admin/feedback'); await pa.waitForSelector('.sf-admin');
    const row = (t) => pa.locator('.sf-admin .item', { hasText: t });
    ok(await row(`Без разрешения ${name}`).count() === 1 && await row(`Без разрешения ${name}`).locator('[data-sfpub]').count() === 0 && /Без разрешения на публикацию/.test(await row(`Без разрешения ${name}`).innerText()), `${name}: админка — отзыв без разрешения виден, «Опубликовать» нет`);
    ok(/Участник разрешил публикацию/.test(await row(`С разрешением ${name}`).innerText()), `${name}: админка — видно разрешение участника`);
    await pa.screenshot({ path: OUT + name + '-admin.png', fullPage: true });
    for (const t of [`С разрешением ${name}`, `Без имени ${name}`]) {
      await row(t).locator('[data-sfpub][data-on="1"]').click(); await pa.waitForTimeout(500);
      ok(/Опубликован/.test(await row(t).innerText()) && await row(t).locator('[data-on="0"]').count() === 1, `${name}: «${t}» — опубликован, есть «Снять с публикации»`);
    }
    ok(!aerr.length, `${name}: админка без ошибок JS ${aerr.join('; ')}`);
    await ca.close();

    // --- новый гость: видит только опубликованные ---
    const cg = await br.newContext({ ...opts, locale: 'ru-RU' }); const pg = await cg.newPage();
    await pg.goto(B + '/feedback'); await pg.waitForSelector('#sfl:not([aria-busy])');
    const lst = await pg.locator('#sfl').innerText();
    ok(lst.includes(`С разрешением ${name}`) && lst.includes(`Гость ${name}`) && lst.includes(`Без имени ${name}`) && !lst.includes(`Без разрешения ${name}`) && !lst.includes(`Ошибка ${name}`), `${name}: гость видит только опубликованные`);
    const li = pg.locator('.sf-pub li', { hasText: `Без имени ${name}` });
    ok(await li.locator('span').count() === 0, `${name}: отзыв без имени — только текст`);
    ok(await pg.locator('.sf-add').count() === 1, `${name}: «Оставить отзыв» есть и при заполненном списке`);
    await pg.screenshot({ path: OUT + name + '-list.png', fullPage: true });
    // EN
    const ce = await br.newContext({ ...opts, locale: 'en-US' }); const pe = await ce.newPage();
    await pe.addInitScript(() => { try { localStorage.setItem('dc_lang', 'en'); } catch { /* */ } });
    await pe.goto(B + '/feedback/new?lang=en'); await pe.waitForSelector('#sf-text');
    ok(/Your feedback/.test(await pe.locator('main').innerText()) && /Name \(optional\)/.test(await pe.locator('main').innerText()), `${name}: EN — форма на английском`);
    await cg.close(); await ce.close();
  }
  await br.close(); console.log(res.join('\n')); console.log(res.filter((x) => x.startsWith('FAIL')).length + ' FAIL из ' + res.length);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
