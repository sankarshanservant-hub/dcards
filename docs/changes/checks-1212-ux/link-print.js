// 12.12.2026: пересланная личная ссылка обмена ведёт на форму ответа; «Запросить печатную колоду» в меню (с 13.12.2026 — у всех, ведёт на /print-request). Сервер на 3181 с ADMIN_PASSWORD=local-check-pass.
const { chromium, devices } = require('playwright'); const B = process.env.B || 'http://localhost:3181'; const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
(async () => { const br = await chromium.launch(); const H = { Origin: B, 'Content-Type': 'application/json' };
  for (const [n, o] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    // личная ссылка, пересланная другому
    const ca = await br.newContext({ ...o, locale: 'ru-RU' }); const pa = await ca.newPage();
    await pa.goto(B + '/'); const vis = await pa.evaluate(() => localStorage.getItem('dc_visitor'));
    const code = (await (await ca.request.get(B + '/api/cards')).json()).cards[3].code;
    const hdr = { ...H, ...(vis ? { 'X-DC-Visitor': vis } : {}) };
    for (const multi of [false, true]) {
      const x = await (await ca.request.post(B + '/api/exchanges', { headers: hdr, data: { code, text: 'Ответ отправителя ' + n + multi, name: 'Аня', clientKey: 'f' + n + multi, multi } })).json();
      await pa.goto(B + '/x/' + x.secret); await pa.waitForTimeout(800);
      const ownTxt = await pa.locator('main').innerText();
      ok(/\/x\//.test(pa.url()) && pa.url().includes(x.secret) && ownTxt.includes('Ответ отправителя'), `${n} ${multi ? 'много' : 'один'}: отправитель по своей ссылке видит свой экран`);
      const cb = await br.newContext({ ...o, locale: 'ru-RU' }); const pb = await cb.newPage(); const errs = []; pb.on('pageerror', (e) => errs.push(e.message));
      await pb.goto(B + '/x/' + x.secret); await pb.waitForSelector('#xt', { timeout: 5000 }).catch(() => {});
      const t = await pb.locator('main').innerText();
      ok(pb.url().includes(x.invite) && await pb.locator('#xt').count() === 1 && /спрашивает/.test(t) && !t.includes('Ответ отправителя'), `${n} ${multi ? 'много' : 'один'}: другой браузер по личной ссылке — форма ответа, адрес приглашения, ответа отправителя не видно`);
      await pb.fill('#xt', 'Ответ друга'); const nm = pb.locator('#xn'); if (await nm.count()) await nm.fill('Борис');
      await pb.click('#xa button[type=submit]'); await pb.waitForTimeout(1200);
      ok((await pb.locator('main').innerText()).includes('Ответ отправителя'), `${n} ${multi ? 'много' : 'один'}: после ответа друг видит ответ отправителя`);
      ok(!errs.length, `${n}: без ошибок JS ${errs.join(';')}`);
      if (!multi) await pb.screenshot({ path: `${__dirname}/fw-${n}.png` });
      await cb.close();
    }
    await ca.close();
    // меню фасилитатора
    const cf = await br.newContext({ ...o, locale: 'ru-RU' }); const pf = await cf.newPage();
    const email = `pf-${n}@example.org`; const r1 = await (await cf.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
    const v = await (await cf.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name: 'Фас ' + n } })).json();
    await pf.goto(B + '/'); await pf.click('[data-menu]'); await pf.waitForSelector('.panel');
    ok((await pf.locator('.panel a[href*="/print-request"]', { hasText: 'Печатные колоды' }).count()) === 1, `${n}: без роли фасилитатора пункт тоже есть (общая заявка)`);
    const ad = await br.newContext(); await ad.request.post(B + '/api/auth/owner', { headers: H, data: { password: 'local-check-pass' } });
    await ad.request.post(B + `/api/admin/users/${v.user.id}/roles`, { headers: H, data: { role: 'facilitator', grant: true } }); await ad.close();
    await pf.goto(B + '/'); await pf.click('[data-menu]'); await pf.waitForSelector('.panel');
    const item = pf.locator('.panel a[href*="/print-request"]', { hasText: 'Печатные колоды' });
    ok(await item.count() === 1, `${n}: фасилитатору — «Печатные колоды» в меню, один раз (название — 16.12.2026)`);
    await item.click(); await pf.waitForSelector('#pf'); await pf.waitForTimeout(400);
    const h1 = pf.locator('main h1').first(); const bb = await h1.boundingBox(); const vh = pf.viewportSize().height;
    ok(/\/print-request/.test(pf.url()) && /^Печатные колоды$/.test((await h1.innerText()).trim()) && bb.y >= 0 && bb.y < vh, `${n}: открыта форма заявки и видна на экране (y=${Math.round(bb.y)})`);
    await pf.screenshot({ path: `${__dirname}/print-${n}.png` });
    await cf.close();
  }
  await br.close(); console.log(res.join('\n')); console.log(res.filter((x) => x.startsWith('FAIL')).length + ' FAIL из ' + res.length); })();
