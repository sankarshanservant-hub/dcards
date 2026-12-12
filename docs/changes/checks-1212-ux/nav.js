// UX-аудит 12.12.2026, п. 1 и 4 (+ каталоги игр из п. 9). Запуск: B=http://localhost:3141 OUT=/путь/ node nav.js
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3141'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const h1 = (p) => p.locator('main h1').first().innerText().catch(() => '');
const path = (p) => { const x = new URL(p.url()); return x.pathname + x.search; };
const settle = (p) => p.waitForTimeout(400);
(async () => {
  const br = await chromium.launch();
  for (const [name, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    const c = await br.newContext({ ...opts, locale: 'ru-RU' }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const H = { Origin: B, 'Content-Type': 'application/json' }; const email = `nav-${name}@example.org`;
    const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
    await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name: 'Проверка ' + name } });
    const { cards } = await (await c.request.get(B + '/api/cards')).json();
    const pers = await (await c.request.get(B + '/api/me/personal')).json();
    const fav = pers.collections.find((x) => x.favorites);
    await c.request.post(B + `/api/me/collections/${fav.id}/cards`, { headers: H, data: { code: cards[0].code, on: true } });
    const full = await (await c.request.post(B + '/api/me/collections', { headers: H, data: { title: 'Полная' } })).json();
    await c.request.post(B + `/api/me/collections/${full.id}/cards`, { headers: H, data: { code: cards[1].code, on: true } });
    const empty = await (await c.request.post(B + '/api/me/collections', { headers: H, data: { title: 'Пустая' } })).json();
    // образ — через гостевое хранилище не годится (вошли), создаём через API, если есть; иначе через игру пропускаем
    const im = await c.request.put(B + '/api/me/images/i' + Date.now().toString(36), { headers: H, data: { code: cards[2].code, words: ['свет', 'путь'], text: 'Образ для проверки ' + name } });
    const imgOk = im.ok();
    // п.1: список → запись → верхняя стрелка
    const backTop = async () => { await p.locator('#backbar .nav-ic:not([data-home])').first().click(); await settle(p); };
    for (const [label, title] of [['Избранное', 'Избранное'], ['Полная', 'Полная'], ['Пустая', 'Пустая']]) {
      await p.goto(B + '/me/collections'); await p.waitForSelector('.my-folder');
      await p.locator('.item', { hasText: label }).first().click(); await p.waitForURL(/c=/); await settle(p);
      ok(await h1(p) === title, `${name}: открыта «${label}»`);
      await backTop();
      ok(path(p) === '/me/collections' && await h1(p) === 'Мои подборки' && await p.locator('#ren, #del, [data-rm]').count() === 0, `${name}: верхняя стрелка из «${label}» → список (адрес ${path(p)}, h1 «${await h1(p)}»)`);
      // сразу соседняя запись
      const other = label === 'Полная' ? 'Пустая' : 'Полная';
      await p.locator('.item', { hasText: other }).first().click(); await p.waitForURL(/c=/); await settle(p);
      ok(await h1(p) === other, `${name}: из списка сразу открывается соседняя «${other}»`);
    }
    // Назад / Вперёд браузера
    await p.goto(B + '/me/collections'); await p.waitForSelector('.my-folder');
    await p.locator('.item', { hasText: 'Полная' }).first().click(); await p.waitForURL(/c=/); await settle(p);
    await p.goBack(); await settle(p);
    ok(path(p) === '/me/collections' && await h1(p) === 'Мои подборки', `${name}: «Назад» браузера → список (${path(p)}, «${await h1(p)}»)`);
    await p.goForward(); await settle(p);
    ok(/c=/.test(path(p)) && await h1(p) === 'Полная', `${name}: «Вперёд» браузера → подборка (${path(p)}, «${await h1(p)}»)`);
    // новая вкладка — сразу запись, без истории
    const p2 = await c.newPage(); await p2.goto(B + '/me/collections?c=' + full.id); await p2.waitForSelector('main h1'); await settle(p2);
    await p2.locator('#backbar .nav-ic:not([data-home])').first().click(); await settle(p2);
    ok(path(p2) === '/me/collections' && await h1(p2) === 'Мои подборки', `${name}: новая вкладка с подборкой → верхняя стрелка → список`);
    await p2.close();
    // образы
    if (imgOk) {
      await p.goto(B + '/me/images'); await p.waitForSelector('.img-item');
      await p.locator('.img-item').first().click(); await p.waitForURL(/i=/); await settle(p);
      ok(await p.locator('[data-del]').count() === 1, `${name}: открыт образ (есть «Удалить»)`);
      await backTop();
      ok(path(p) === '/me/images' && await h1(p) === 'Мои образы' && await p.locator('[data-del]').count() === 0 && await p.locator('.img-item').count() >= 1, `${name}: верхняя стрелка из образа → список образов (${path(p)})`);
      // верхняя стрелка — шаг назад по истории, поэтому «Вперёд» снова открывает образ, а «Назад» — список
      await p.goForward(); await settle(p); ok(/i=/.test(path(p)) && await p.locator('[data-del]').count() === 1, `${name}: «Вперёд» браузера → снова образ`);
      await p.goBack(); await settle(p); ok(path(p) === '/me/images' && await p.locator('[data-del]').count() === 0, `${name}: «Назад» браузера → список образов`);
      const id = await (await c.request.get(B + '/api/me/personal')).json().then((s) => s.images[0].id);
      const p3 = await c.newPage(); await p3.goto(B + '/me/images?i=' + id); await p3.waitForSelector('[data-del]');
      await p3.locator('#backbar .nav-ic:not([data-home])').first().click(); await settle(p3);
      ok(path(p3) === '/me/images' && await p3.locator('[data-del]').count() === 0, `${name}: новая вкладка с образом → список образов`);
      await p3.close();
    } else ok(false, `${name}: не удалось создать образ через API (${im.status()})`);
    // п.9: каталоги игр
    await p.goto(B + '/games'); await settle(p);
    await p.goto(B + '/group'); await settle(p); const gh = await h1(p);
    const one = p.locator('main a, main button', { hasText: /Одна карта на всех/ }).first();
    if (await one.count()) {
      await one.click(); await settle(p); const u1 = path(p);
      await p.goBack(); await settle(p); ok(path(p) === '/group' && await h1(p) === gh, `${name}: «Одна карта на всех» → Назад → каталог (${u1} → ${path(p)})`);
      await p.goForward(); await settle(p); ok(path(p) === u1, `${name}: Вперёд → снова игра (${path(p)})`);
    } else ok(false, `${name}: не нашёл «Одна карта на всех» в /group`);
    for (const g of ['/group', '/group/online']) {
      await p.goto(B + '/games'); await settle(p); await p.goto(B + g); await settle(p);
      await p.locator('#backbar .nav-ic:not([data-home])').first().click(); await settle(p);
      ok(path(p) === '/games', `${name}: из ${g} верхняя стрелка → выбор игр (${path(p)})`);
    }
    await p.screenshot({ path: OUT + name + '-nav.png' });
    ok(!errs.length, `${name}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  // п.4: гость, две вкладки
  for (const [name, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    const c = await br.newContext({ ...opts, locale: 'ru-RU' }); const A = await c.newPage(); const errs = []; A.on('pageerror', (e) => errs.push(e.message));
    await A.goto(B + '/library'); await A.waitForSelector('.tile'); await settle(A);
    const Bp = await c.newPage(); await Bp.goto(B + '/me/collections'); await Bp.waitForSelector('#nct');
    // заранее сохранённое «Избранное» — в A
    await A.locator('.tile').nth(5).click(); await A.waitForSelector('[data-fav]');
    const code = await A.evaluate(() => new URL(location.href).searchParams.get('card'));
    // B создаёт подборку
    await Bp.fill('#nct', 'Из вкладки Б'); await Bp.click('#nc button[type=submit]'); await Bp.waitForSelector('.item:has-text("Из вкладки Б")');
    await A.click('[data-fav]'); await A.waitForSelector('[data-col]'); // первое нажатие: в избранное + меню
    const has = await A.locator('label.check', { hasText: 'Из вкладки Б' }).count();
    ok(has === 1, `${name}: гость — подборка из вкладки Б видна в меню сердца вкладки А`);
    if (has) {
      await A.locator('label.check', { hasText: 'Из вкладки Б' }).locator('input').check(); await settle(A);
      await A.click('[data-fav-close]'); await A.click('[data-fav]'); await A.waitForSelector('[data-col]');
      const lab = A.locator('label.check', { hasText: 'Из вкладки Б' });
      ok(await lab.locator('input').isChecked() && /· 1/.test(await lab.innerText()), `${name}: повторное меню — отметка и счётчик 1 («${(await lab.innerText()).trim()}»)`);
      ok(new URL(A.url()).searchParams.get('card') === code, `${name}: открытая карта осталась ${code}`);
      await Bp.reload(); await Bp.locator('.item', { hasText: 'Из вкладки Б' }).click(); await Bp.waitForURL(/c=/); await settle(Bp);
      ok(await Bp.locator('[data-i]').count() === 1, `${name}: в Б в подборке ровно 1 карта`);
      // переименование в Б → A видит новое имя
      Bp.once('dialog', (d) => d.accept('Переименована в Б')); await Bp.click('#ren'); await settle(Bp);
      await A.click('[data-fav-close]'); await A.click('[data-fav]'); await A.waitForSelector('[data-col]');
      ok(await A.locator('label.check', { hasText: 'Переименована в Б' }).count() === 1, `${name}: после переименования в Б меню А показывает новое имя`);
      const favLab = A.locator('label.check', { hasText: 'Избранное' });
      ok(await favLab.locator('input').isChecked(), `${name}: «Избранное» на месте и с этой картой`);
    }
    ok(!errs.length, `${name}: гость — без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  await br.close(); console.log(res.join('\n')); process.exit(res.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(2); });
