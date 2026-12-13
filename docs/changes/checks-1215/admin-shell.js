// Правки 15.12.2026, «Кабинет администратора»: шапка, меню, обзор, статистика без методических абзацев, подробная статистика одним видом.
// Запуск: B=http://localhost:4031 ADMIN_PASSWORD=<пароль владельца> OUT=/папка/ NODE_PATH=/opt/node-tools/node_modules node admin-shell.js
// Сервер — свой, с отдельной пустой DATA_DIR (без SMTP_URL: код входа — в ответе как demoCode). Почты — только *@example.org.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:4031'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || process.env.PASS || '';
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };

const MENU_RU = ['Обзор', 'Карты', 'Участники', 'Встречи', 'Общение', 'Настройки'];
const MENU_EN = ['Overview', 'Cards', 'People', 'Meetings', 'Communication', 'Settings'];
// раздел → [индекс пункта основного меню, есть ли подразделы]
const SECTIONS = { '': [0, false], stats: [0, false], works: [1, true], reviews: [1, true], cards: [1, true], removals: [1, true], criteria: [1, true], terms: [1, true],
  users: [2, true], curators: [2, true], applications: [2, true], workshops: [2, true], meetings: [3, false],
  messages: [4, true], comments: [4, true], feedback: [4, true], announcements: [4, true], settings: [5, true], guide: [5, true], letters: [5, true] };
// убранные абзацы (15.12.2026): их не должно быть ни на одном экране кабинета
const GONE = [/Активные — аккаунты/, /Active — accounts with/, /отменённое меню не считается/, /Игры считаются с/, /могут пересекаться/, /Считаются приглашения, созданные/,
  /гипотезы/, /Как считается статистика/, /«Выбрали» — общее число/, /так же, как в списках разделов/, /Публикация — по дате появления/, /посчитать нельзя/,
  /График по дням — для периода от двух дней/, /нет завершения/, /Одно решение — один пересмотр/];

const VIEWS = [['w320', { viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }], ['iphone13', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]];

async function open(br, opts, { lang = 'ru-RU', theme } = {}) {
  const c = await br.newContext({ ...opts, locale: lang, timezoneId: 'Europe/Moscow' });
  if (theme) await c.addInitScript((t) => { try { localStorage.setItem('dc_theme', t); } catch { /* */ } }, theme);
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const o = await c.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } });
  if (!o.ok()) throw new Error('вход владельца: ' + o.status());
  return { c, p, errs };
}
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const menuTexts = async (p) => (await p.locator('.adm-groups .adm-gl').allInnerTexts()).map((t) => t.replace(/\s*\d+\+?\s*$/, '').trim());
const visibleIn = (p, sel) => p.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= window.innerWidth && getComputedStyle(e).visibility !== 'hidden'; }, sel);
const gone = async (p) => { const t = await p.locator('main').innerText(); return GONE.filter((re) => re.test(t)).map(String); };

(async () => {
  const br = await chromium.launch();

  // 1) шапка: домик и стрелка, один домик, заголовок — цвет по теме; меню; пустая очередь — строкой внизу
  for (const [tag, opts] of VIEWS) {
    for (const theme of ['dark', 'light']) {
      const { c, p, errs } = await open(br, opts, { theme });
      await p.goto(B + '/admin'); await p.waitForSelector('#ov-done:not([hidden]), #ov-att:not([hidden]) .list');
      const homes = await p.locator('a[data-home]').count();
      ok(homes === 1 && await visibleIn(p, '#backbar a[data-home]'), `${tag}/${theme}: домик «На главную» виден, ссылка на главную одна (${homes})`);
      ok((await p.getAttribute('#backbar a[data-home]', 'aria-label')) === 'На главную', `${tag}/${theme}: у домика доступное имя «На главную»`);
      ok(await visibleIn(p, '#backbar a.nav-ic:not([data-home])'), `${tag}/${theme}: стрелка «Назад» видна`);
      ok(await p.locator('h1').count() === 1 && (await p.locator('h1').innerText()).trim() === 'Кабинет администратора', `${tag}/${theme}: один h1 — «Кабинет администратора»`);
      const col = await p.evaluate(() => ({ h: getComputedStyle(document.querySelector('h1.adm-title')).color, text: getComputedStyle(document.body).getPropertyValue('--text').trim(), probe: (() => { const s = document.createElement('span'); s.style.color = 'var(--text)'; document.body.append(s); const v = getComputedStyle(s).color; s.remove(); return v; })() }));
      ok(theme === 'dark' ? col.h === 'rgb(255, 255, 255)' : col.h === col.probe, `${tag}/${theme}: цвет заголовка ${col.h} (${theme === 'dark' ? 'белый' : 'основной текст ' + col.probe})`);
      const h2 = await p.evaluate(() => { const a = document.querySelector('h1.adm-title'); const b = document.querySelector('.adm-sec'); return { below: b.getBoundingClientRect().top > a.getBoundingClientRect().top, smaller: parseFloat(getComputedStyle(b).fontSize) < parseFloat(getComputedStyle(a).fontSize), tag: b.tagName, t: b.textContent }; });
      ok(h2.below && h2.smaller && h2.tag === 'H2' && h2.t === 'Обзор', `${tag}/${theme}: название раздела — h2 ниже и мельче заголовка`);
      if (theme === 'dark') {
        ok(JSON.stringify(await menuTexts(p)) === JSON.stringify(MENU_RU), `${tag}: основное меню — ${(await menuTexts(p)).join(', ')}`);
        ok(await p.locator('.adm-subs').count() === 0, `${tag}: у «Обзора» подразделов нет (нет второго «Обзора»)`);
        ok(await p.locator('.adm-gl[aria-current="page"][href$="/admin"]').count() === 1, `${tag}: «Обзор» отмечен aria-current="page"`);
        ok(await p.locator('.ov-stats-link a[href$="/admin/stats"]').count() === 1, `${tag}: на обзоре — «Статистика за период»`);
        const empty = await p.evaluate(() => { const d = document.querySelector('#ov-done'); const g = document.querySelector('.ov-grid'); return !d.hidden && document.querySelector('#ov-att').hidden && d.getBoundingClientRect().top > g.getBoundingClientRect().bottom - 1; });
        ok(empty && /Сейчас всё разобрано/.test(await p.locator('#ov-done').innerText()), `${tag}: пустая очередь — строка «Сейчас всё разобрано» внизу`);
        ok(await noHScroll(p), `${tag}: обзор без горизонтальной прокрутки`);
        await p.screenshot({ path: OUT + `admin-${tag}-overview-empty.png`, fullPage: true });
      } else await p.screenshot({ path: OUT + `admin-${tag}-light.png` });
      ok(!errs.length, `${tag}/${theme}: без ошибок JS ${errs.join('; ')}`);
      await c.close();
    }
  }

  // 2) меню на всех разделах: порядок, подразделы — отдельной группой после меню, без ссылки на /admin, aria-current
  for (const [tag, opts] of [VIEWS[0], VIEWS[2]]) {
    const { c, p, errs } = await open(br, opts); const bad = [];
    for (const [k, [gi, hasSubs]] of Object.entries(SECTIONS)) {
      await p.goto(B + '/admin' + (k ? '/' + k : '')); await p.waitForSelector('.adm-groups'); await p.waitForSelector('#sec');
      const m = await menuTexts(p); if (JSON.stringify(m) !== JSON.stringify(MENU_RU)) bad.push(`${k}: порядок ${m.join(',')}`);
      const cur = await p.locator('.adm-gl[aria-current]').allInnerTexts();
      if (cur.length !== 1 || !cur[0].startsWith(MENU_RU[gi])) bad.push(`${k}: текущий пункт ${cur.join(',')}`);
      const subs = await p.evaluate(() => { const s = document.querySelector('.adm-subs'); if (!s) return null; const g = document.querySelector('.adm-groups');
        return { after: !!(g.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) && !g.contains(s), below: s.getBoundingClientRect().top >= g.getBoundingClientRect().bottom - 1,
          home: [...s.querySelectorAll('a')].some((a) => /\/admin\/?$/.test(new URL(a.href).pathname)), cur: s.querySelectorAll('a[aria-current="page"]').length }; });
      if (hasSubs) { if (!subs || !subs.after || !subs.below || subs.home || (k !== 'stats' && subs.cur !== 1)) bad.push(`${k}: подразделы ${JSON.stringify(subs)}`); }
      else if (subs) bad.push(`${k}: лишние подразделы`);
      if (!(await noHScroll(p))) bad.push(`${k}: горизонтальная прокрутка`);
    }
    ok(!bad.length, `${tag}: меню на ${Object.keys(SECTIONS).length} разделах — порядок, текущий пункт, подразделы после меню ${bad.join(' ; ')}`);
    await p.goto(B + '/admin/works'); await p.waitForSelector('.adm-subs');
    await p.screenshot({ path: OUT + `admin-${tag}-menu-works.png` });
    ok(!errs.length, `${tag}: меню без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // 3) непустая очередь — над итогами; ссылка ведёт в свою очередь; «Статистика за период»
  const r1 = await (await fetch(B + '/api/auth/request', { method: 'POST', headers: H, body: JSON.stringify({ email: 'shell-cur@example.org' }) })).json();
  const v = await fetch(B + '/api/auth/verify', { method: 'POST', headers: H, body: JSON.stringify({ email: 'shell-cur@example.org', code: r1.demoCode, name: 'Кандидат' }) });
  const ck = (v.headers.get('set-cookie') || '').split(';')[0];
  const ap = await fetch(B + '/api/curator/application', { method: 'POST', headers: { ...H, Cookie: ck }, body: JSON.stringify({ name: 'Кандидат', contact: 'shell-cur@example.org', motivation: 'Хочу помогать кураторам с отбором иллюстраций.' }) });
  ok(ap.status < 300, `данные: заявка куратора (${ap.status})`);
  for (const [tag, opts] of VIEWS) {
    const { c, p, errs } = await open(br, opts);
    await p.goto(B + '/admin'); await p.waitForSelector('#ov-att:not([hidden]) .list'); await p.waitForSelector('#ov-totals .ov-total');
    const pos = await p.evaluate(() => { const a = document.querySelector('#ov-att'); const t = document.querySelector('#ov-totals'); const h = document.querySelector('.adm-sec');
      return { aboveTotals: a.getBoundingClientRect().bottom <= t.getBoundingClientRect().top + 1, underHeading: a.getBoundingClientRect().top >= h.getBoundingClientRect().bottom - 1, done: document.querySelector('#ov-done').hidden }; });
    ok(pos.aboveTotals && pos.underHeading && pos.done, `${tag}: непустая очередь — под заголовком, над итогами; строки «всё разобрано» нет`);
    ok(await p.locator('#ov-att a[href$="/admin/applications?type=cur"]').count() === 1, `${tag}: задача ведёт в свою очередь (?type=cur)`);
    ok(await noHScroll(p), `${tag}: без горизонтальной прокрутки`);
    await p.screenshot({ path: OUT + `admin-${tag}-overview-queue.png`, fullPage: true });
    if (tag === 'iphone13') {
      await p.click('.ov-stats-link a'); await p.waitForURL(/\/admin\/stats/); await p.waitForSelector('.st-kpis');
      ok(true, `${tag}: «Статистика за период» открывает статистику`);
      await p.goBack(); await p.waitForSelector('#ov-att:not([hidden]) .list');
      await p.click('#ov-att a[href$="type=cur"]'); await p.waitForURL(/type=cur/); ok(true, `${tag}: переход к заявкам кураторов`);
    }
    ok(!errs.length, `${tag}: очередь без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // 4) убранные абзацы; 5) график только от двух дней; 6) подробная статистика одним видом
  for (const [tag, opts] of VIEWS) {
    const { c, p, errs } = await open(br, opts);
    const left = [];
    await p.goto(B + '/admin'); await p.waitForSelector('#ov-x .ov-steps'); await p.locator('#ov-x summary').click(); left.push(...(await gone(p)).map((x) => '/admin ' + x));
    for (const r of ['/admin/cards', '/admin/settings', '/admin/reviews', '/admin/stats?p=30']) { await p.goto(B + r); await p.waitForSelector('#sec > *'); await p.waitForTimeout(300); left.push(...(await gone(p)).map((x) => r + ' ' + x)); }
    ok(!left.length, `${tag}: методических абзацев нет ${left.join(' ; ')}`);

    await p.goto(B + '/admin/stats?p=7'); await p.waitForSelector('.st-kpis');
    ok(await p.locator('.st-svg').count() === 1 && await p.locator('#st-metric').count() === 1, `${tag}: 7 дней — график и выбор показателя`);
    ok(await p.evaluate(() => { const c = document.querySelector('.st-chart').getBoundingClientRect(); const m = document.querySelector('#st-metric').getBoundingClientRect(); return m.right <= c.right + 0.5 && m.left >= c.left - 0.5; }), `${tag}: выбор показателя не выходит за карточку графика`);
    ok(await p.evaluate(() => { const t = document.querySelector('.adm-sec'); const inner = [...document.querySelectorAll('#sec h2')]; return inner.every((h) => parseFloat(getComputedStyle(h).fontSize) <= parseFloat(getComputedStyle(t).fontSize)); }), `${tag}: заголовки внутри раздела не крупнее названия раздела`);
    await p.click('[data-p="today"]'); await p.waitForSelector('[data-p="today"][aria-pressed="true"]');
    ok(await p.locator('.st-chart').count() === 0 && await p.locator('#st-metric').count() === 0 && await p.locator('.st-kpi').count() === 6, `${tag}: «Сегодня» — только цифры, без графика`);
    await p.click('[data-p="7"]'); await p.waitForSelector('[data-p="7"][aria-pressed="true"]'); await p.waitForSelector('.st-svg');
    ok(await p.locator('.st-svg .st-bar').count() === 7, `${tag}: снова 7 дней — график вернулся (7 столбиков)`);
    const m2 = await p.locator('#st-metric option').nth(1).getAttribute('value');
    await p.selectOption('#st-metric', m2); await p.waitForURL(new RegExp('m=' + m2)); await p.waitForSelector('.st-svg');
    await p.click('[data-p="yesterday"]'); await p.waitForSelector('[data-p="yesterday"][aria-pressed="true"]');
    ok(await p.locator('.st-chart').count() === 0, `${tag}: «Вчера» — без графика`);
    await p.goto(B + '/admin/stats?p=custom&from=2026-12-10&to=2026-12-10'); await p.waitForSelector('.st-kpis');
    ok(await p.locator('.st-chart').count() === 0, `${tag}: один выбранный день — без графика`);
    await p.goto(B + '/admin/stats?p=custom&from=2026-12-09&to=2026-12-10'); await p.waitForSelector('.st-svg');
    ok(await p.locator('.st-svg .st-bar').count() === 2, `${tag}: два дня — график`);

    // большие числа — подменой ответа: число не переносится и не обрезается
    await p.route('**/api/admin/stats?*', async (route) => {
      const r = await route.fetch(); const j = await r.json();
      j.sections.people.total = 12345678; j.sections.meetings.joined = 99999; j.sections.talk.messages = 1234567; j.sections.games.groupAnswers = 10000;
      await route.fulfill({ response: r, json: j });
    });
    await p.goto(B + '/admin/stats?p=30'); await p.waitForSelector('.sg-grid');
    const g = await p.evaluate(() => {
      const groups = [...document.querySelectorAll('.sg')]; const rows = [...document.querySelectorAll('.sg-row')];
      const bad = [];
      for (const r of rows) {
        const cs = getComputedStyle(r); const dd = r.querySelector('dd'); const dcs = getComputedStyle(dd); const box = r.closest('.sg').getBoundingClientRect();
        const pr = parseFloat(getComputedStyle(r.closest('.sg')).paddingRight);
        if (['Top', 'Right', 'Bottom', 'Left'].some((s) => parseFloat(cs[`border${s}Width`]) !== 0)) bad.push('рамка: ' + r.innerText);
        if (dcs.whiteSpace !== 'nowrap' || !/tabular-nums/.test(dcs.fontVariantNumeric)) bad.push('число переносится: ' + r.innerText);
        if (dd.scrollWidth > dd.clientWidth + 1 || dd.getBoundingClientRect().right > box.right - pr + 1 || dd.getClientRects().length !== 1) bad.push('число обрезано: ' + r.innerText);
      }
      return { groups: groups.map((x) => x.querySelector('h3').textContent), lists: groups.every((x) => x.querySelector('dl.sg-list')), rows: rows.length, bad, big: [...document.querySelectorAll('.sg-row dd')].some((d) => /12\s?345\s?678/.test(d.textContent)), old: document.querySelectorAll('.st-block, .st-row').length };
    });
    ok(g.groups.join('|') === 'Участники|Иллюстрации и карты|Встречи|Общение|Истории|Игры и обмены|Подборки|Заявки и отзывы' && g.lists && g.old === 0, `${tag}: все 8 групп одним видом (${g.groups.length} групп, ${g.rows} строк)`);
    ok(!g.bad.length && g.big, `${tag}: строки без рамок, числа целиком и без переноса (в т. ч. 12 345 678) ${g.bad.slice(0, 3).join(' ; ')}`);
    ok(await noHScroll(p), `${tag}: статистика без горизонтальной прокрутки`);
    await p.screenshot({ path: OUT + `admin-${tag}-stats.png`, fullPage: true });
    await p.unroute('**/api/admin/stats?*');
    ok(!errs.length, `${tag}: статистика без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // 7) EN
  {
    const { c, p, errs } = await open(br, devices['iPhone 13'], { lang: 'en-US' });
    await p.goto(B + '/admin?lang=en'); await p.waitForSelector('#ov-att:not([hidden]) .list');
    ok((await p.locator('h1').innerText()).trim() === 'Admin space' && (await p.locator('.adm-sec').innerText()).trim() === 'Overview', 'EN: заголовок «Admin space», раздел «Overview»');
    ok(JSON.stringify(await menuTexts(p)) === JSON.stringify(MENU_EN), `EN: меню ${(await menuTexts(p)).join(', ')}`);
    ok(/Statistics for a period/.test(await p.locator('.ov-stats-link').innerText()) && /Need attention/.test(await p.locator('#ov-att').innerText()), 'EN: «Statistics for a period», «Need attention»');
    ok((await p.getAttribute('#backbar a[data-home]', 'aria-label')) === 'Home', 'EN: домик — «Home»');
    await p.goto(B + '/admin/stats?p=7&lang=en'); await p.waitForSelector('.sg-grid');
    const ru = (await p.locator('.adm-main').innerText()).match(/[А-Яа-яЁё]{3,}[^\n]*/g);
    ok(!ru, `EN: статистика без русского текста ${ru ? ru.slice(0, 3).join(' | ') : ''}`);
    await p.goto(B + '/admin/works?lang=en'); await p.waitForSelector('.adm-subs');
    ok(/Subsections: Cards/.test(await p.getAttribute('.adm-subs', 'aria-label')), 'EN: подпись группы подразделов');
    await p.screenshot({ path: OUT + 'admin-en.png', fullPage: true });
    ok(!errs.length, `EN: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  await br.close();
  console.log(`\n${res.filter((x) => x.startsWith('PASS')).length} PASS, ${res.filter((x) => x.startsWith('FAIL')).length} FAIL`);
  process.exit(res.some((x) => x.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
