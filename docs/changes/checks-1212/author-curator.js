const { chromium, devices } = require('playwright');
const sharp = require('/home/user/dcards/.claude/worktrees/agent-ac9be314bcc1775e0/node_modules/sharp');
const fs = require('fs');
const B = process.env.B || 'http://localhost:3123'; const G = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const login = (p, as) => p.evaluate(async ([B, as]) => (await fetch('/api/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ as }) })).status, [B, as]);
const clipped = (p, sel) => p.$$eval(sel, (els) => els.map((e) => ({ t: e.textContent.trim(), clip: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1, h: e.getBoundingClientRect().height, w: e.getBoundingClientRect().width })));
const noResume = async (p, where) => ok(!(await p.locator('text=Вернуться к подаче').count()), `${where}: нет «Вернуться к подаче»`);
(async () => {
  fs.writeFileSync(G + 'v1.jpg', await sharp({ create: { width: 700, height: 1200, channels: 3, background: '#a75' } }).jpeg().toBuffer());
  const br = await chromium.launch();
  for (const [name, opts] of [['m', { ...devices['iPhone 13'] }], ['d', { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }]]) {
    const c = await br.newContext({ ...opts, locale: 'ru-RU' }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/?lang=ru'); await p.waitForTimeout(800);
    // ---- главная и меню профиля (гость)
    const homeHrefs = await p.$$eval('a', (as) => as.filter((a) => a.textContent.includes('Предложить иллюстрацию')).map((a) => a.getAttribute('href')));
    ok(homeHrefs.length && homeHrefs.every((h) => h.endsWith('/artist/about')), `${name}: главная — «Предложить иллюстрацию» → /artist/about (${homeHrefs.join(',')})`);
    // ---- автор: вход
    ok((await login(p, 'artist')) === 200, `${name}: демо-вход автора`);
    await p.goto(B + '/'); await p.waitForTimeout(600);
    const menuHref = await p.$$eval('a', (as) => as.filter((a) => a.textContent.includes('Предложить иллюстрацию')).map((a) => a.getAttribute('href')));
    ok(menuHref.length && menuHref.every((h) => h.endsWith('/artist/about')), `${name}: меню и главная (автор) → /artist/about (${menuHref.join(',')})`);
    // ---- «Стать автором карты»
    await p.goto(B + '/artist/about'); await p.waitForSelector('.ab-acts');
    const ab = await p.evaluate(() => { const y = document.querySelector('.ab-acts > .btn.yellow').getBoundingClientRect(); const m = document.querySelector('.ab-acts .ag-mat').getBoundingClientRect();
      const bs = [...document.querySelectorAll('.ab-acts .ag-mat .btn')].map((b) => ({ t: b.textContent.trim(), cls: b.className, top: b.getBoundingClientRect().top }));
      return { below: m.top >= y.bottom, bs, link: [...document.querySelectorAll('main a')].some((a) => a.textContent.includes('Полный гайд для авторов')), crit: [...document.querySelectorAll('main a')].some((a) => a.textContent.includes('Краткие критерии для авторов')) }; });
    ok(ab.below && ab.bs.length === 2 && ab.bs[0].t === 'Полный гайд' && /y-line/.test(ab.bs[0].cls) && ab.bs[1].t === 'Краткие критерии' && /light/.test(ab.bs[1].cls) && ab.bs[0].top === ab.bs[1].top, `${name}: «Стать автором»: под жёлтой — ряд «Полный гайд» | «Краткие критерии»`);
    ok(!ab.link && !ab.crit, `${name}: «Стать автором»: нет текстовой ссылки на гайд и «Краткие критерии для авторов»`);
    const cl = await clipped(p, '.ab-acts .ag-mat .btn');
    ok(cl.every((x) => !x.clip && x.h >= 44), `${name}: подписи целиком, высота ≥44 (${cl.map((x) => x.t + ':' + Math.round(x.w) + 'x' + Math.round(x.h)).join(' ')})`);
    await p.screenshot({ path: G + `shots/${name}-about.png` }); await noResume(p, name + ' about');
    // → полный гайд и обратно
    await p.click('.ab-acts .ag-mat >> text=Полный гайд'); await p.waitForSelector('.ag-doc');
    ok(p.url().endsWith('/artist/guide'), `${name}: «Полный гайд» → /artist/guide`);
    const gtop = await p.locator('.ag-guide > .ag-dl').innerText();
    ok(gtop.includes('Скачать PDF') && !gtop.includes('Краткие критерии'), `${name}: в полном гайде «Скачать PDF», без «Краткие критерии» (${gtop.replace(/\n/g, '|')})`);
    await noResume(p, name + ' guide');
    const pdf = await p.getAttribute('.ag-guide [data-pdf-dl]', 'href');
    const st = await p.evaluate(async (h) => { const r = await fetch(h); return [r.status, (await r.arrayBuffer()).byteLength]; }, pdf);
    ok(st[0] === 200 && st[1] === 1314859, `${name}: PDF из гайда — 200, тот же файл (${st})`);
    await p.click('#backbar [data-back]'); await p.waitForSelector('.ab-acts'); ok(p.url().endsWith('/artist/about'), `${name}: стрелка из гайда → «Стать автором»`);
    // → краткие критерии
    await p.click('.ab-acts .ag-mat >> text=Краткие критерии'); await p.waitForSelector('#secs');
    const ct = await p.locator('.ag-page > .ag-dl').innerText();
    ok(ct.includes('Открыть полный гайд') && ct.includes('Скачать PDF'), `${name}: краткие критерии — «Открыть полный гайд» и «Скачать PDF»`);
    const st2 = await p.evaluate(async () => { const a = document.querySelector('.ag-page > .ag-dl [data-pdf-dl]'); const r = await fetch(a.href); return [r.status, (await r.arrayBuffer()).byteLength]; });
    ok(st2[0] === 200 && st2[1] === 1314859, `${name}: PDF из кратких критериев (${st2})`);
    await p.click('.ag-page > .ag-dl >> text=Открыть полный гайд'); await p.waitForSelector('.ag-doc'); ok(p.url().endsWith('/artist/guide'), `${name}: «Открыть полный гайд» → та же страница гайда`);
    // ---- кабинет автора
    await p.goto(B + '/artist'); await p.waitForSelector('.ac-cab');
    const cab = await p.evaluate(() => ({ sub: document.querySelector('.ac-cab a.btn.yellow').getAttribute('href'), mat: [...document.querySelectorAll('.ac-cab .ag-mat .btn')].map((b) => b.textContent.trim()), pdf: document.querySelectorAll('.ac-cab [data-pdf-dl]').length, old: document.body.innerText.includes('Гайд для авторов') }));
    ok(cab.sub.endsWith('/artist/submit') && cab.mat.join('|') === 'Полный гайд|Краткие критерии' && !cab.pdf && !cab.old, `${name}: кабинет автора — подача напрямую, ряд материалов, без «Скачать PDF» (${JSON.stringify(cab)})`);
    await p.screenshot({ path: G + `shots/${name}-cabinet.png` });
    // ---- подача: шаг 2 → гайд → назад; шаг 3 с файлом → меню → назад
    await p.click('.ac-cab a.btn.yellow'); await p.waitForSelector('.sb-flow');
    if (await p.locator('#terms').count()) { if (!(await p.isChecked('#terms'))) await p.check('#terms'); await p.click('#next'); }
    await p.waitForSelector('text=Шаг 2 из 4');
    ok((await p.locator('.sb-flow >> text=Открыть полный гайд').count()) === 1, `${name}: шаг 2 — «Открыть полный гайд»`);
    await p.click('.sb-flow >> text=Открыть полный гайд'); await p.waitForSelector('.ag-doc'); await noResume(p, name + ' guide из подачи');
    await p.click('#backbar [data-back]'); await p.waitForSelector('text=Шаг 2 из 4'); ok(true, `${name}: из гайда стрелкой — снова шаг 2`);
    await p.waitForFunction(() => !document.querySelector('#next') || !document.querySelector('#next').disabled);
    await p.click('#next'); await p.waitForSelector('text=Шаг 3 из 4');
    await p.setInputFiles('#files', G + 'v1.jpg'); await p.waitForSelector('#prev .cell');
    // уйти по меню (в галерею) и вернуться стрелкой
    await p.evaluate(() => { const a = document.createElement('a'); a.href = document.querySelector('meta[name="dc-base"]') ? (document.querySelector('meta[name="dc-base"]').content || '') + '/library' : '/library'; document.querySelector('main').append(a); a.click(); });
    await p.waitForFunction(() => location.pathname.endsWith('/library')); await p.waitForTimeout(600);
    await p.click('#backbar [data-back]'); await p.waitForSelector('.sb-flow');
    ok((await p.locator('text=Шаг 3 из 4').count()) === 1 && (await p.locator('#prev .cell').count()) === 1, `${name}: вернулись стрелкой — шаг 3, файл на месте`);
    await p.click('#next'); await p.waitForSelector('text=Шаг 4 из 4');
    await p.click('#storyT'); await p.fill('[data-sst="0"]', 'проба рассказа');
    await p.evaluate(() => { const a = document.createElement('a'); a.href = (document.querySelector('meta[name="dc-base"]')?.content || '') + '/me'; document.querySelector('main').append(a); a.click(); }); await p.waitForFunction(() => location.pathname.endsWith('/me')); await p.waitForTimeout(800); await noResume(p, name + ' профиль');
    ok((await p.locator('.sb-resume-box').count()) === 1, `${name}: профиль — подсказка о подаче без кнопки`);
    await p.click('#backbar [data-back]'); await p.waitForSelector('.sb-flow'); await p.waitForTimeout(300);
    ok((await p.locator('text=Шаг 4 из 4').count()) === 1 && (await p.locator('#prev .cell').count()) === 1 && (await p.inputValue('[data-sst="0"]')) === 'проба рассказа', `${name}: назад из профиля — шаг 4, файл и рассказ на месте`);
    await p.screenshot({ path: G + `shots/${name}-step4.png` });
    // ---- куратор
    ok((await login(p, 'curator')) === 200, `${name}: демо-вход куратора`);
    await p.goto(B + '/curator'); await p.waitForSelector('.cur-guide');
    const cg = await p.evaluate(() => ({ mat: [...document.querySelectorAll('.cur-guide .ag-mat .btn')].map((b) => b.textContent.trim() + ':' + b.className), pdf: document.querySelectorAll('.cur-guide [data-pdf-dl]').length }));
    ok(cg.mat.length === 2 && /Полный гайд:.*y-line/.test(cg.mat[0]) && /Краткие критерии:.*light/.test(cg.mat[1]) && !cg.pdf, `${name}: куратор — ряд материалов, без скачивания`);
    const gap = await p.evaluate(() => { const t = document.querySelector('.cur-tabs').getBoundingClientRect(); const h = document.querySelector('.cur-tabs').nextElementSibling.getBoundingClientRect(); return Math.round(h.top - t.bottom); });
    ok(gap >= 20, `${name}: отступ после вкладок (последняя — «История рассмотрения») до «Работы на рассмотрении»: ${gap}px`);
    await p.screenshot({ path: G + `shots/${name}-curator.png` });
    const q = await p.evaluate(async () => (await fetch('/api/curation/queue')).json());
    const w = q.queue.find((x) => x.status === 'submitted' && !(x.versionsCount > 1) && x.kind !== 'replacement') || q.queue[0];
    await p.goto(`${B}/curator/works/${w.id}`); await p.waitForSelector('#cmp img'); await p.waitForFunction(() => document.querySelector('#cmp figure:not([style*="none"]) img').complete);
    const pv = await p.evaluate(() => { const fig = [...document.querySelectorAll('#cmp figure')].find((f) => getComputedStyle(f).display !== 'none'); const fr = fig.querySelector('.frame'); const img = fig.querySelector('img'); const fs = getComputedStyle(fig); const frs = getComputedStyle(fr); const r = img.getBoundingClientRect();
      return { figBorder: fs.borderTopWidth, figBg: fs.backgroundColor, frBg: frs.backgroundColor, ar: +(r.width / r.height).toFixed(3), nat: +(img.naturalWidth / img.naturalHeight).toFixed(3), w: Math.round(r.width), h: Math.round(r.height), frW: Math.round(fr.getBoundingClientRect().width) }; });
    ok(pv.figBorder === '0px' && /rgba\(0, 0, 0, 0\)|transparent/.test(pv.figBg) && /rgba\(0, 0, 0, 0\)|transparent/.test(pv.frBg), `${name}: превью без подложки и рамки (${pv.figBorder}, ${pv.figBg}, ${pv.frBg})`);
    ok(Math.abs(pv.ar - pv.nat) < 0.02 && pv.h <= 480, `${name}: картинка целиком в своих пропорциях, компактно (${pv.w}×${pv.h}, ${pv.ar} vs ${pv.nat})`);
    await p.screenshot({ path: G + `shots/${name}-review.png` });
    await p.click('#cmp figure:not([style*="none"]) img'); await p.waitForTimeout(500);
    ok(await p.locator('.viewer, [role="dialog"]').count() > 0, `${name}: нажатие открывает увеличение`);
    await p.keyboard.press('Escape');
    ok(await p.locator('.reasons, [data-reason], #df').count() > 0, `${name}: форма решения с причинами на месте`);
    ok(!errs.length, `${name}: ошибок JS: ${errs.join(' | ')}`);
    await c.close();
  }
  await br.close(); console.log(res.join('\n'));
})().catch((e) => { console.log(res.join('\n')); console.log('ERR', e.message); process.exit(1); });
