// 12.12.2026 (третий пакет), п.1: страница «Стать автором Карт Диалога» (/artist/about) + причина у автора при возврате и отказе.
// Сервер — локальный, своя DATA_DIR, демо-режим (по умолчанию локально). Запуск: B=http://localhost:3191 OUT=<папка>/ node author-page.js
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3191'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const STEPS = [
  'Ознакомьтесь с условиями использования работы и гайдом для автора.',
  'Загрузите иллюстрацию (необходимо войти по email).',
  'После рассмотрения работы кураторы опубликуют её в онлайн-галерее, вернут на доработку или отклонят. В случае возврата или отказа вы увидите причину.',
  'Статус каждой работы будет отображён в кабинете автора.',
];
(async () => {
  const br = await chromium.launch();
  const H = { Origin: B, 'Content-Type': 'application/json' };
  for (const [name, opts] of [['iphone13', devices['iPhone 13']], ['iphoneSE', devices['iPhone SE']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    for (const signed of [false, true]) {
      const tag = `${name}-${signed ? 'вошедший' : 'гость'}`;
      const c = await br.newContext({ ...opts, locale: 'ru-RU' }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
      if (signed) {
        const email = `ab-${name}@example.org`;
        const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
        await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name: 'Автор ' + name } });
      }
      await p.goto(B + '/artist/about'); await p.waitForSelector('.ab-page');
      ok(await p.locator('h1').innerText() === 'Стать автором Карт Диалога', `${tag}: заголовок`);
      ok(await p.locator('.ab-page .lead').innerText() === 'Есть иллюстрация, с которой может начаться разговор? Покажите её кураторам.', `${tag}: подзаголовок`);
      ok(await p.locator('.ab-page h2').first().innerText() === 'Шаги' && !(await p.locator('main').innerText()).includes('Как это устроено'), `${tag}: «Шаги» вместо «Как это устроено»`);
      const li = await p.locator('.ab-page ol.steps li').allInnerTexts();
      ok(JSON.stringify(li) === JSON.stringify(STEPS), `${tag}: четыре шага дословно`);
      ok(!/администратор/i.test(await p.locator('.ab-page').innerText()), `${tag}: внутренний этап администратора не описан`);
      // порядок: шаги → «Добавить работу» → материалы → приглашение
      const tops = await p.evaluate(() => ['ol.steps', '.ab-add', '.ag-mat', '.ab-ws'].map((q) => document.querySelector('.ab-page ' + q).getBoundingClientRect().top));
      ok(tops.every((v, i) => i === 0 || v > tops[i - 1]), `${tag}: порядок шаги → «Добавить работу» → гайды → приглашение`);
      const add = p.locator('.ab-add');
      ok((await add.innerText()).trim() === 'Добавить работу' && await add.locator('svg').count() === 1 && /\byellow\b/.test(await add.getAttribute('class')), `${tag}: «＋ Добавить работу», жёлтая`);
      const bg = await add.evaluate((e) => getComputedStyle(e).backgroundColor);
      ok(bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent', `${tag}: у «Добавить работу» заливка (${bg})`);
      const mats = p.locator('.ab-page .ag-mat a');
      const mt = await mats.allInnerTexts(); const mc = await mats.evaluateAll((as) => as.map((a) => a.className));
      ok(mt[0] === 'Полный гайд' && mt[1] === 'Краткие критерии' && /y-line/.test(mc[0]) && /light/.test(mc[1]), `${tag}: слева «Полный гайд» (жёлтая обводка), справа «Краткие критерии»`);
      const row = await mats.evaluateAll((as) => as.map((a) => { const r = a.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), full: a.scrollWidth <= a.clientWidth + 1 && a.scrollHeight <= a.clientHeight + 1 }; }));
      ok(row[0].top === row[1].top && row[0].left < row[1].left, `${tag}: две кнопки в одном ряду`);
      ok(row.every((x) => x.full), `${tag}: подписи видны целиком`);
      const ws = await p.locator('.ab-ws p').innerText();
      ok(ws === 'Хотите узнать больше о метафорическом мышлении и создании карт на онлайн-занятиях? Оставьте заявку.', `${tag}: приглашение на онлайн-занятия`);
      ok(await p.locator('.ab-ws a.btn').innerText() === 'Хочу на онлайн-занятие', `${tag}: кнопка «Хочу на онлайн-занятие»`);
      await p.screenshot({ path: OUT + tag + '.png', fullPage: true });
      // переходы
      await p.click('.ab-ws a.btn'); await p.waitForURL(/\/workshops/); ok(true, `${tag}: → онлайн-занятия`);
      await p.goBack(); await p.waitForSelector('.ab-page');
      await mats.nth(0).click(); await p.waitForURL(/\/artist\/guide/); ok(true, `${tag}: → полный гайд`);
      await p.goBack(); await p.waitForSelector('.ab-page');
      await p.locator('.ab-page .ag-mat a').nth(1).click(); await p.waitForURL(/\/artist\/criteria/); ok(true, `${tag}: → краткие критерии`);
      await p.goBack(); await p.waitForSelector('.ab-page');
      await p.click('.ab-add'); await p.waitForURL(/\/artist\/submit/);
      if (!signed) {
        const login = p.locator('a', { hasText: 'Войти по email' }); await login.waitFor();
        await login.click(); await p.waitForURL(/\/login\?next=/);
        ok(decodeURIComponent(p.url()).includes('next=/artist/submit'), `${tag}: гость — вход по email с возвратом к подаче`);
      } else {
        await p.waitForSelector('.sb-flow'); ok(true, `${tag}: вошедший — открылась подача работы`);
      }
      ok(!errs.length, `${tag}: без ошибок JS ${errs.join('; ')}`);
      await c.close();
    }
  }

  // EN
  const ce = await br.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' }); const pe = await ce.newPage();
  await pe.goto(B + '/artist/about?lang=en'); await pe.waitForSelector('.ab-page');
  ok(await pe.locator('h1').innerText() === 'Become an author of Dialogue Cards' && await pe.locator('.ab-page h2').first().innerText() === 'Steps', 'EN: заголовок и «Steps»');
  const er = await pe.locator('.ab-page .ag-mat a').evaluateAll((as) => as.every((a) => a.scrollWidth <= a.clientWidth + 1));
  ok(er, 'EN: подписи материалов целиком');
  await pe.screenshot({ path: OUT + 'en.png', fullPage: true }); await ce.close();

  // причина у автора: возврат и отказ
  const sharp = require('sharp'); const fs = require('fs');
  const sq = OUT + 'ab-square.jpg'; fs.writeFileSync(sq, await sharp({ create: { width: 700, height: 1200, channels: 3, background: '#a73' } }).jpeg().toBuffer());
  const c = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' }); const p = await c.newPage();
  p.on('dialog', (d) => d.accept());
  const demo = (as) => p.evaluate(async ([B, as]) => (await fetch('/api/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ as }) })).status, [B, as]);
  await p.goto(B + '/');
  for (const [act, label, rx] of [['return', 'возврат', /доработк/i], ['reject', 'отказ', /отклон/i]]) {
    ok((await demo('artist')) === 200, `${label}: демо-вход автора`);
    await p.goto(B + '/artist/submit'); await p.waitForSelector('.sb-flow');
    if (await p.locator('#terms').count()) { if (!(await p.isChecked('#terms'))) await p.check('#terms'); await p.click('#tnext, #next'); }
    // 15.12.2026: у демо-автора уже есть подачи — повторная подача короче («Шаг 1 из 2»); идём до загрузки, сколько бы ни было шагов
    for (let i = 0; i < 3; i++) {
      await p.waitForFunction(() => document.querySelector('#files') || (document.querySelector('#next') && !document.querySelector('#next').disabled));
      if (await p.locator('#files').count()) break;
      await p.click('#next');
    }
    await p.setInputFiles('#files', sq);
    await Promise.race([p.waitForSelector('[data-apply]'), p.waitForSelector('#prev .cell img')]);
    if (await p.locator('[data-apply]').count()) await p.click('[data-apply]');
    await p.waitForSelector('#prev .cell img');
    await p.click('#next'); await p.waitForSelector('#send');
    const wr = p.waitForResponse((r) => r.url().endsWith('/api/artist/works') && r.request().method() === 'POST');
    await p.click('#send'); const wid = ((await (await wr).json()).ids || [])[0];
    ok(!!wid, `${label}: работа отправлена, №${wid}`);
    ok((await demo('curator')) === 200, `${label}: демо-вход куратора`);
    await p.goto(B + '/curator/works/' + wid); await p.waitForSelector('#df');
    await p.check(`#df input[name=action][value=${act}]`); await p.waitForSelector('#crit-wrap:not([hidden])');
    const reason = (await p.locator('#df input[name=reason]').first().locator('xpath=..').innerText()).trim().split('\n')[0];
    await p.locator('#df input[name=reason]').first().check();
    await p.fill('#df textarea[name=comment]', `Комментарий: ${label}`);
    await p.click('#dsubmit'); await p.waitForTimeout(1200);
    ok(!(await p.locator('#df').count()), `${label}: решение куратора отправлено`);
    await demo('artist'); await p.goto(B + '/artist/works/' + wid); await p.waitForSelector('main h1');
    const s = (await p.locator('main').innerText()).replace(/\s+/g, ' ');
    const short = reason.replace(/^\d+\s*/, '').slice(0, 20);
    ok(rx.test(s) && s.includes(`Комментарий: ${label}`) && (!short || s.includes(short)), `${label}: у автора статус, причина «${short}» и комментарий`);
    await p.goto(B + '/artist'); await p.waitForTimeout(800);
    const cab = (await p.locator('main').innerText()).replace(/\s+/g, ' ');
    ok(act === 'reject' ? /отклон/i.test(cab) : /доработк/i.test(cab), `${label}: статус в кабинете автора`);
    await p.screenshot({ path: OUT + `reason-${act}.png`, fullPage: true });
  }
  await c.close();
  await br.close(); console.log(res.join('\n')); console.log(res.filter((x) => x.startsWith('FAIL')).length + ' FAIL из ' + res.length);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
