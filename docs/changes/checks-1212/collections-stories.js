const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3124'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
(async () => {
  const br = await chromium.launch();
  for (const [name, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1280, height: 900 } }]]) {
    const c = await br.newContext({ ...opts, locale: 'ru-RU' }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const H = { Origin: B, 'Content-Type': 'application/json' }; const email = `g4-${name}@example.org`;
    const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
    await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name: 'Проверка ' + name } });
    const { cards } = await (await c.request.get(B + '/api/cards')).json();
    const pers = await (await c.request.get(B + '/api/me/personal')).json();
    const fav = pers.collections.find((x) => x.favorites);
    for (const k of cards.slice(0, 3)) await c.request.post(B + `/api/me/collections/${fav.id}/cards`, { headers: H, data: { code: k.code, on: true } });
    const nc = await (await c.request.post(B + '/api/me/collections', { headers: H, data: { title: 'Пробная встреча' } })).json();
    await c.request.post(B + `/api/me/collections/${nc.id}/cards`, { headers: H, data: { code: cards[4].code, on: true } });
    // §5
    await p.goto(B + '/me/collections'); await p.waitForSelector('.my-folder');
    const rows = p.locator('.my-folder');
    const n = await rows.count();
    const xs = []; for (let i = 0; i < n; i++) xs.push(Math.round((await rows.nth(i).locator('.body b').boundingBox()).x));
    const titles = await rows.locator('.body b').allInnerTexts();
    ok(n >= 4 && new Set(xs).size === 1, `${name}: названия на одной вертикали ${titles.join(',')} x=${xs.join(',')}`);
    ok(await p.locator('.list .mini-strip').count() === 0, `${name}: нет миниатюр в строках`);
    const txt = await p.locator('main').innerText();
    ok(!/→/.test(await p.locator('.folders, .list').allInnerTexts().then((a) => a.join(' '))), `${name}: нет стрелок в строках`);
    const favIc = await rows.first().locator('.ic svg path').getAttribute('d');
    ok(titles[0] === 'Избранные карты' && /^M12 20\.3/.test(favIc || ''), `${name}: у «Избранных карт» сердечко`);
    await p.screenshot({ path: OUT + name + '-collections.png' });
    // клик по правой части строки (не по тексту)
    const bb = await rows.first().boundingBox(); await p.mouse.click(bb.x + bb.width - 10, bb.y + bb.height / 2);
    await p.waitForURL(/c=/); ok(/Избранные карты/.test(await p.locator('h1').innerText()), `${name}: строка открывает «Избранные карты»`);
    await p.goto(B + '/me/collections'); await p.waitForSelector('.my-folder');
    await p.locator('.my-folder', { hasText: 'Пробная встреча' }).click(); await p.waitForURL(/c=/);
    ok(/Пробная встреча/.test(await p.locator('h1').innerText()), `${name}: строка открывает свою подборку`);
    // §7
    await p.goto(B + '/stories'); await p.waitForSelector('[data-write]');
    await p.click('[data-write]'); await p.waitForSelector('[data-pick]');
    await p.locator('[data-pick]').first().click(); await p.waitForSelector('#st-text');
    const order = await p.evaluate(() => { const q = (s) => { const e = document.querySelector('.st-pop ' + s); return e ? e.getBoundingClientRect().top : null; };
      return [q('.st-bar b'), q('[data-zoom]'), q('#st-text'), q('button[type=submit]'), q('[data-change]')]; });
    ok(order.every((v, i) => v != null && (i === 0 || v > order[i - 1])), `${name}: порядок заголовок→карта→поле→Опубликовать→Другая карта ${order.map(Math.round).join(',')}`);
    const pop = await p.locator('.st-pop-in').innerText();
    ok(!/Карта №|Не объясняйте/.test(pop), `${name}: нет номера карты и поясняющего текста`);
    ok(await p.locator('#st-text').getAttribute('placeholder') === 'Ваша история, воспоминания или размышления', `${name}: подсказка поля`);
    const card = await p.locator('[data-zoom]').boundingBox(); const img = await p.locator('[data-zoom] img').evaluate((i) => ({ nw: i.naturalWidth, nh: i.naturalHeight }));
    ok(Math.abs(card.width / card.height - img.nw / img.nh) < 0.02, `${name}: карта в своих пропорциях ${Math.round(card.width)}×${Math.round(card.height)} (img ${img.nw}×${img.nh})`);
    const ta0 = await p.locator('#st-text').boundingBox(); const vh = p.viewportSize().height;
    ok(ta0.y < vh, `${name}: поле видно на первом экране (top ${Math.round(ta0.y)} < ${vh})`);
    const lh = await p.locator('#st-text').evaluate((t) => { const cs = getComputedStyle(t); return parseFloat(cs.lineHeight); });
    ok(ta0.height < lh * 2 + 40 && ta0.height > lh * 2 - 2, `${name}: пустое поле — 2 строки (h ${Math.round(ta0.height)}, line ${lh})`);
    await p.screenshot({ path: OUT + name + '-write.png' });
    await p.locator('#st-text').fill('Строка 1\nСтрока 2\nСтрока 3\nСтрока 4\nСтрока 5'); await p.locator('#st-text').press('End');
    const ta1 = await p.locator('#st-text').boundingBox();
    ok(ta1.height > ta0.height + lh * 2, `${name}: поле растёт (${Math.round(ta0.height)} → ${Math.round(ta1.height)})`);
    const btn = await p.locator('.st-pop button[type=submit]').evaluate((b) => [b.className, b.textContent.trim()]);
    ok(/yellow/.test(btn[0]) && btn[1] === 'Опубликовать', `${name}: «Опубликовать» жёлтая`);
    // полноэкранный просмотр
    await p.click('[data-zoom]'); await p.waitForSelector('.viewer.is-open');
    ok(await p.locator('.st-pop').isHidden(), `${name}: окно написания скрыто на время просмотра`);
    await p.screenshot({ path: OUT + name + '-zoom.png' });
    await p.click('.viewer [data-close]'); await p.waitForSelector('.viewer', { state: 'detached' });
    ok(await p.locator('.st-pop').isVisible() && (await p.locator('#st-text').inputValue()).startsWith('Строка 1'), `${name}: после закрытия — то же окно и текст`);
    ok(/\/stories/.test(p.url()) && !/card=/.test(p.url()), `${name}: адрес после просмотра ${p.url()}`);
    // Escape в просмотре не закрывает окно
    await p.click('[data-zoom]'); await p.waitForSelector('.viewer.is-open'); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    ok(await p.locator('.st-pop').count() === 1, `${name}: Esc в просмотре не закрывает окно написания`);
    if (await p.locator('.viewer.is-open').count()) { await p.click('.viewer [data-close]'); await p.waitForTimeout(400); }
    // Другая карта: текст сохраняется
    await p.click('[data-change]'); await p.waitForSelector('[data-pick]'); await p.locator('[data-pick]').nth(2).click(); await p.waitForSelector('#st-text');
    ok((await p.locator('#st-text').inputValue()).startsWith('Строка 1'), `${name}: «Другая карта» — выбор открыт, текст сохранён`);
    ok(errs.length === 0, `${name}: ошибок JS: ${errs.join('; ')}`);
    await c.close();
  }
  await br.close(); console.log(res.join('\n'));
})();
