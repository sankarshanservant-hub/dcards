// Задание 15.12.2026, промпты 3 и 4: подпись галереи «N карт», поиск часового пояса в форме онлайн-встречи, подзаголовок
// «Печатных колод», «История рассмотрения» в кабинете куратора (снятые автором работы — с датой снятия).
// Запуск: сервер со своей пустой DATA_DIR и DEMO_MODE=1; B=http://localhost:4501 ADMIN_PASSWORD=<пароль> DB=<DATA_DIR>/dcards.sqlite
// OUT=<папка> NODE_PATH=/opt/node-tools/node_modules node gallery-tz-curator.js. Почты — только *@example.org.
const { chromium, devices } = require('playwright');
const { DatabaseSync } = require('node:sqlite');
const B = process.env.B || 'http://localhost:4501'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || process.env.PASS || ''; const DB = process.env.DB;
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };
const VIEWS = [['w320', { viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }], ['iphone13', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]];
const ru = (n) => { const a = n % 100; const b = n % 10; return a > 10 && a < 20 ? 'карт' : b === 1 ? 'карта' : b >= 2 && b <= 4 ? 'карты' : 'карт'; };
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function ctxFor(br, opts, { lang = 'ru-RU', theme, owner = false, tz = 'Europe/Moscow' } = {}) {
  const c = await br.newContext({ ...opts, locale: lang, timezoneId: tz });
  await c.addInitScript(([t, l]) => { try { if (t) localStorage.setItem('dc_theme', t); localStorage.setItem('dc_lang', l); } catch { /* */ } }, [theme || '', lang.slice(0, 2)]);
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  if (owner) { const o = await c.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } }); if (!o.ok()) throw new Error('вход владельца ' + o.status()); }
  return { c, p, errs };
}

(async () => {
  const br = await chromium.launch();

  // ---- 1. Галерея: «Галерея карт» и «N карт»; склонения на подменённом списке ----
  for (const [tag, opts] of VIEWS) {
    for (const theme of ['dark', 'light']) {
      const { c, p, errs } = await ctxFor(br, opts, { theme });
      await p.goto(B + '/library'); await p.waitForSelector('.gal-hint');
      const real = await p.evaluate(async () => (await (await fetch('/api/cards')).json()).cards.length);
      const hint = (await p.locator('.gal-hint').innerText()).trim();
      ok(hint === `${real} ${ru(real)}`, `${tag}/${theme}: подпись «${hint}» = «${real} ${ru(real)}»`);
      const page = await p.locator('main').innerText();
      ok(!/Количество карт/.test(page) && !/Нажми на карту/.test(page), `${tag}/${theme}: без «Количество карт:» и «Нажми на карту…»`);
      ok((await p.locator('h1').innerText()).trim() === 'Галерея карт', `${tag}/${theme}: заголовок «Галерея карт»`);
      ok(await noHScroll(p), `${tag}/${theme}: без горизонтальной прокрутки`);
      ok(!errs.length, `${tag}/${theme}: без ошибок JS ${errs.join('; ')}`);
      await c.close();
    }
  }
  {
    const { c, p } = await ctxFor(br, VIEWS[1][1]);
    const all = await (await c.request.get(B + '/api/cards')).json();
    for (const n of [1, 2, 5, 11, 21, 40]) {
      await p.unroute('**/api/cards').catch(() => {});
      await p.route('**/api/cards', (r) => r.fulfill({ json: { ...all, cards: Array.from({ length: n }, (_, i) => ({ ...all.cards[i % all.cards.length], code: `DC-T${i}`, id: 90000 + i })) } }));
      await p.goto(B + '/library'); await p.waitForSelector('.gal-hint');
      const t = (await p.locator('.gal-hint').innerText()).trim();
      ok(t === `${n} ${ru(n)}`, `склонение: ${n} → «${t}»`);
    }
    await p.unroute('**/api/cards');
    await p.goto(B + '/'); await p.waitForSelector('main');
    ok(/Открой любую карту/.test(await p.locator('main').innerText()), 'главная: «Открой любую карту» на месте');
    await c.close();
    const e = await ctxFor(br, VIEWS[1][1], { lang: 'en-US' });
    await e.p.goto(B + '/library?lang=en'); await e.p.waitForSelector('.gal-hint');
    ok(/^\d+ cards?$/.test((await e.p.locator('.gal-hint').innerText()).trim()), `EN: «${(await e.p.locator('.gal-hint').innerText()).trim()}»`);
    await e.c.close();
  }

  // ---- 2. Поиск часового пояса: создание и редактирование ----
  for (const [tag, opts] of [VIEWS[1], VIEWS[2], VIEWS[0]]) {
    const { c, p, errs } = await ctxFor(br, opts, { owner: true });
    await p.goto(B + '/facilitator/m/new'); await p.waitForSelector('#mf');
    await p.check('#mf input[name=mode][value=online]');
    const q = p.locator('#mf [data-tz-q]');
    ok(await q.isVisible(), `${tag}: поле поиска пояса видно в онлайн-встрече`);
    ok(await p.locator('#mf select[name=timezone] option[data-tz-common]').count() > 5 && await p.locator('#mf select[name=timezone] option').count() > 100, `${tag}: частые и полный список сохранены`);
    ok(await p.locator('#mf select[name=timezone]').inputValue() === 'Europe/Moscow', `${tag}: автоопределение — пояс браузера (Europe/Moscow)`);
    await p.fill('#mf [data-date-input]', '2027-07-15'); await p.fill('#mf [data-time-input]', '18:30'); await p.locator('#mf [data-time-input]').dispatchEvent('change');
    for (const s of ['Бангкок', 'bangkok', 'BANGKOK', 'Asia/Bangkok', 'asia/bang']) {
      await q.fill(''); await p.selectOption('#mf select[name=timezone]', 'Europe/Moscow');
      await q.fill(s);
      const first = await p.locator('#mf [data-tz-res] [role=option]').first().getAttribute('data-z').catch(() => null);
      ok(first === 'Asia/Bangkok', `${tag}: «${s}» → первым Asia/Bangkok (${first})`);
      if (s === 'Бангкок') await q.press('Enter'); else await p.locator('#mf [data-tz-res] [role=option]').first().click();
      ok(await p.locator('#mf select[name=timezone]').inputValue() === 'Asia/Bangkok', `${tag}: «${s}» → выбран Asia/Bangkok`);
      ok(/Бангкок/.test(await p.locator('#datehint').innerText()), `${tag}: подпись у времени обновилась (${await p.locator('#datehint').innerText()})`);
    }
    // клавиатура: стрелки и Enter; очистка — крестиком и Escape
    await q.fill('лон'); await q.press('ArrowDown'); await q.press('ArrowUp');
    const act = await q.getAttribute('aria-activedescendant'); ok(!!act, `${tag}: стрелки двигают выбор в списке (${act})`);
    await q.fill('London'); await q.press('Enter');
    ok(await p.locator('#mf select[name=timezone]').inputValue() === 'Europe/London', `${tag}: «London» + Enter → Europe/London`);
    ok(/Лондон.*GMT\+1/.test(await p.locator('#datehint').innerText()), `${tag}: смещение на дату встречи (летом GMT+1): ${await p.locator('#datehint').innerText()}`);
    await q.fill('нью'); ok(await p.locator('#mf [data-tz-clear]').isVisible(), `${tag}: крестик очистки виден, когда есть текст`);
    await p.locator('#mf [data-tz-clear]').click();
    ok(await q.inputValue() === '' && await p.locator('#mf [data-tz-res]').isHidden(), `${tag}: крестик очищает поиск и список`);
    await q.fill('нью'); await q.press('Escape');
    ok(await q.inputValue() === '' && await p.locator('#mf [data-tz-res]').isHidden(), `${tag}: Escape очищает поиск`);
    ok(await p.locator('#mf select[name=timezone]').inputValue() === 'Europe/London', `${tag}: очистка не меняет выбранный пояс`);
    await q.fill('нетакогогорода'); ok(/Ничего не нашлось/.test(await p.locator('#mf [data-tz-res]').innerText()), `${tag}: пустой результат — «Ничего не нашлось»`);
    await q.fill('');
    const fs = await q.evaluate((e) => parseFloat(getComputedStyle(e).fontSize)); ok(fs >= 16, `${tag}: шрифт поля ≥ 16px (без увеличения на iPhone): ${fs}`);
    ok(await noHScroll(p), `${tag}: без горизонтальной прокрутки`);
    if (tag === 'desktop') {
      // сохранение: хранится идентификатор пояса; редактирование — тот же поиск
      await q.fill('Bangkok'); await q.press('Enter');
      const r = await p.evaluate(async () => (await fetch('/api/fac/meetings', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: location.origin },
        body: JSON.stringify({ mode: 'online', title: 'Проверка поиска пояса', platform: 'Zoom', language: 'ru', timezone: document.querySelector('#mf select[name=timezone]').value, priceType: 'free', capacity: 5, firstDate: '2027-07-15T18:30' }) })).json());
      const ed = await p.evaluate(async (id) => (await fetch('/api/fac/meetings/' + id)).json(), r.id);
      ok(ed.timezone === 'Asia/Bangkok' && ed.dates && ed.dates[0].startsAt === '2027-07-15T11:30:00.000Z', `сохранён идентификатор Asia/Bangkok, 18:30 по Бангкоку = 11:30 UTC (${ed.timezone}, ${ed.dates && ed.dates[0].startsAt})`);
      await p.goto(B + '/facilitator/m/' + r.id); await p.waitForSelector('#mf');
      ok(await p.locator('#mf select[name=timezone]').inputValue() === 'Asia/Bangkok', 'редактирование: выбран сохранённый пояс');
      const q2 = p.locator('#mf [data-tz-q]'); ok(await q2.isVisible(), 'редактирование: поиск пояса есть');
      await q2.fill('Asia/Tokyo'); await q2.press('Enter');
      ok(await p.locator('#mf select[name=timezone]').inputValue() === 'Asia/Tokyo', 'редактирование: «Asia/Tokyo» + Enter → Asia/Tokyo');
      await p.screenshot({ path: `${OUT}tz-edit-desktop.png`, fullPage: true });
    }
    ok(!errs.length, `${tag}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  // EN и тёмная/светлая тема — поле и список читаются
  for (const theme of ['dark', 'light']) {
    const { c, p, errs } = await ctxFor(br, VIEWS[1][1], { owner: true, lang: 'en-US', theme });
    await p.goto(B + '/facilitator/m/new?lang=en'); await p.waitForSelector('#mf');
    await p.check('#mf input[name=mode][value=online]');
    const q = p.locator('#mf [data-tz-q]');
    ok(/city or zone/i.test(await q.getAttribute('placeholder')), `EN/${theme}: подсказка поля по-английски`);
    await q.fill('бангкок'); await q.press('Enter');
    ok(await p.locator('#mf select[name=timezone]').inputValue() === 'Asia/Bangkok', `EN/${theme}: русское название тоже находит пояс`);
    await q.fill('Ban');
    const [fg, bg] = await p.locator('#mf [data-tz-res] [role=option]').first().evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e.parentElement).backgroundColor]);
    ok(fg !== bg, `EN/${theme}: текст списка отличается от фона (${fg} на ${bg})`);
    await p.screenshot({ path: `${OUT}tz-search-${theme}.png` });
    ok(!errs.length, `EN/${theme}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // ---- 3. Печатные колоды: подзаголовок, подпись под шкалой, входы и возврат ----
  for (const [tag, opts] of [VIEWS[1], VIEWS[2]]) {
    const { c, p, errs } = await ctxFor(br, opts);
    await p.goto(B + '/print-request?from=menu'); await p.waitForSelector('.pr-gauge');
    ok((await p.locator('.pr-lead').innerText()).trim() === 'Мы собираем предварительные заявки.\nКогда их будет достаточно для запуска тиража, вы получите уведомление с итоговой ценой.', `${tag}: подзаголовок — две строки, «с итоговой ценой»`);
    ok((await p.locator('.pr-price-note').innerText()).trim() === 'Цена за одну колоду из 40 карт в твёрдой коробке.\nДоставка оплачивается отдельно.', `${tag}: подпись под шкалой — две строки`);
    ok(await p.locator('#backbar [data-home]').isVisible(), `${tag}: домик на месте`);
    for (const [from, back] of [['library', '/library'], ['facilitator', '/facilitator']]) {
      await p.goto(B + `/print-request?from=${from}`); await p.waitForSelector('.pr-gauge');
      const href = await p.locator('#backbar .back-bar a:not([data-home])').getAttribute('href');
      ok(href && href.endsWith(back), `${tag}: из «${from}» стрелка ведёт в ${back} (${href})`);
    }
    ok(!errs.length, `${tag}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // ---- 4. История рассмотрения ----
  {
    const db = new DatabaseSync(DB);
    const { c, p, errs } = await ctxFor(br, VIEWS[1][1], { owner: true });
    const me = await (await c.request.get(B + '/api/me')).json();
    const uid = (me.user || me).id;
    const iso = (d) => new Date(Date.now() - d * 864e5).toISOString();
    const mk = (status, events) => {
      const sub = db.prepare("INSERT INTO submissions (artist_id, terms_version, terms_accepted_at) VALUES (?, '1', ?)").run(uid, iso(20)).lastInsertRowid;
      const id = db.prepare('INSERT INTO works (submission_id, artist_id, status, updated_at) VALUES (?, ?, ?, ?)').run(sub, uid, status, iso(0.5)).lastInsertRowid;
      db.prepare("INSERT INTO work_versions (work_id, n, image_full, image_thumb, width, height) VALUES (?, 1, 'x', 'x', 7, 12)").run(id);
      for (const [a, at] of events) db.prepare('INSERT INTO decisions (work_id, version_n, actor_id, action, created_at) VALUES (?, 1, ?, ?, ?)').run(id, uid, a, at);
      return Number(id);
    };
    const wd = mk('withdrawn', [['submitted', iso(9)], ['withdraw', '2026-12-11T09:00:00.000Z']]);
    const wd2 = mk('withdrawn', [['submitted', iso(9)], ['withdraw', iso(1)]]);
    const st0 = await (await c.request.get(B + `/api/admin/stats?from=${iso(29).slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}&tz=UTC`)).json();
    ok(st0.sections.works.returned + st0.sections.works.rejected === 0, `две снятые работы и ноль решений: в статистике решений 0 (${st0.sections.works.returned}+${st0.sections.works.rejected})`);
    await p.goto(B + '/curator?tab=recent'); await p.waitForSelector('.cur-tabs');
    const tabs = await p.locator('.cur-tabs a').allInnerTexts();
    ok(tabs[0].includes('На рассмотрении') && tabs[1].includes('На обсуждении у кураторов') && /История рассмотрения\s*2/.test(tabs[2]), `вкладки: ${tabs.map((t) => t.replace(/\s+/g, ' ')).join(' | ')}`);
    ok(!/Принятые решения/.test(await p.locator('main').innerText()), 'нет «Принятые решения»');
    ok((await p.locator('main h2').nth(1).innerText()).trim() === 'История рассмотрения', 'заголовок списка — «История рассмотрения»');
    ok(/опубликованные, возвращённые на доработку, отклонённые и снятые автором/i.test(await p.locator('main').innerText()), 'описание — все четыре исхода');
    const row = p.locator(`a.work[href$="/curator/works/${wd}"]`);
    const rt = await row.innerText();
    ok(/Снята автором с рассмотрения/.test(rt) && /версия 1 · снята 11 декабря 2026/.test(rt) && !/решение/.test(rt), `строка снятой работы: «${rt.replace(/\s+/g, ' ')}»`);
    ok(/За последние 30 дней: 2/.test(await p.locator('main').innerText()), 'счётчик = показанная история (2)');
    // смешанный список
    mk('published', [['submitted', iso(8)], ['approve', iso(3)]]); mk('needs_changes', [['submitted', iso(8)], ['return', iso(3)]]); mk('rejected', [['submitted', iso(8)], ['reject', iso(3)]]);
    await p.reload(); await p.waitForSelector('.cur-tabs');
    const pills = await p.locator('a.work .pill').allInnerTexts();
    for (const t of ['Опубликована', 'Возвращена на доработку', 'Отклонена', 'Снята автором с рассмотрения']) ok(pills.some((x) => x.includes(t)), `смешанный список: есть «${t}»`);
    ok(/История рассмотрения\s*5/.test((await p.locator('.cur-tabs a').allInnerTexts())[2]), 'счётчик вкладки 5');
    const st1 = await (await c.request.get(B + `/api/admin/stats?from=${iso(29).slice(0, 10)}&to=${new Date().toISOString().slice(0, 10)}&tz=UTC`)).json();
    ok(st1.sections.works.returned === 1 && st1.sections.works.rejected === 1, `статистика решений — 1 возврат и 1 отклонение, снятия не в счёт (${st1.sections.works.returned}, ${st1.sections.works.rejected})`);
    await row.click(); await p.waitForURL(/\/curator\/works\/\d+/); ok(true, 'запись открывается');
    ok(!errs.length, `куратор: без ошибок JS ${errs.join('; ')}`);
    await c.close();
    for (const [tag, opts, lang, theme] of [['w320', VIEWS[0][1], 'ru-RU', 'light'], ['desktop-en', VIEWS[2][1], 'en-US', 'dark']]) {
      const x = await ctxFor(br, opts, { owner: true, lang, theme });
      await x.p.goto(B + '/curator?tab=recent' + (lang === 'en-US' ? '&lang=en' : '')); await x.p.waitForSelector('.cur-tabs');
      const t = await x.p.locator('main').innerText();
      ok(lang === 'en-US' ? /Review history/.test(t) && /withdrawn 11 December 2026|withdrawn 11 Dec/.test(t) : /История рассмотрения/.test(t), `${tag}: вкладка и строка снятия на своём языке`);
      ok(await noHScroll(x.p), `${tag}: без горизонтальной прокрутки`);
      ok(await x.p.evaluate(() => [...document.querySelectorAll('a.work')].every((w) => { const r = w.getBoundingClientRect(); return [...w.querySelectorAll('.pill, .body > *')].every((e) => e.getBoundingClientRect().right <= r.right + 0.5); })), `${tag}: статусы и строки не выходят за карточку работы`);
      await x.p.screenshot({ path: `${OUT}curator-history-${tag}.png`, fullPage: true });
      await x.c.close();
    }
    void wd2;
  }

  await br.close();
  console.log(res.join('\n')); const f = res.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${res.length - f} PASS, ${f} FAIL`); process.exit(f ? 1 : 0);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
