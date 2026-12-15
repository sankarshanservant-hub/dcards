// Проверка «Переходы по ролям и повторная подача» (15.12.2026, промпт 1).
// Гость, новичок, автор с первой работой на рассмотрении, постоянный автор, участник с ролями автора и фасилитатора и заявкой
// в кураторы: адреса на главной, на «Участвовать» (/start#join), в меню, финал «О проекте»; переход по нажатию и с клавиатуры;
// медленная проверка входа — вошедшего не ведёт по гостевому пути; из кабинета автора «Предложить иллюстрацию» → подача.
// Повторная подача: «Шаг 1 из 2» (загрузка) → «Шаг 2 из 2» (рассказ, отправка), «Назад» сохраняет файлы, с первого шага — в кабинет;
// первая подача — «Шаг 1 из 4»; после публикации редакции соглашения — шаг согласия («из 3»), затем снова «из 2» с галочкой на отправке.
// iPhone 13, 320 px, 1363×936; тёмная и светлая тема; ru и en. Только адреса example.org, своя база.
// Свой сервер: DATA_DIR=<пустая папка> PORT=43xx ADMIN_PASSWORD=local-check-pass node server/index.js
// Запуск: B=http://127.0.0.1:43xx OUT=<папка снимков> ADMIN_PASSWORD=local-check-pass NODE_PATH=/opt/node-tools/node_modules node docs/changes/checks-1217/roles.js
const { chromium, devices } = require('playwright');
const path = require('path');
const BASE = process.env.B || 'http://127.0.0.1:4317';
const OUT = process.env.OUT || require('os').tmpdir();
const PASS = process.env.ADMIN_PASSWORD || 'local-check-pass';
const results = []; const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${extra && !cond ? ' — ' + extra : ''}`); };

async function req(method, url, body, cookie, form) {
  const headers = { Origin: BASE, ...(cookie ? { Cookie: cookie } : {}) }; if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + url, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  return { status: r.status, json: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const r1 = await req('POST', '/api/auth/request', { email });
  const r2 = await req('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, id: r2.json.user.id, name };
}
let pngBuf = null;
const png = async () => (pngBuf ||= await require('sharp')({ create: { width: 1050, height: 1800, channels: 3, background: '#6a6' } }).png().toBuffer());
async function submitWork(u) {
  const { sections } = (await req('GET', '/api/author/criteria')).json;
  for (const s of sections) await req('PUT', '/api/author/criteria/' + s.key, { read: true }, u.cookie);
  const { termsVersion } = (await req('GET', '/api/config')).json;
  const f = new FormData(); f.append('termsAccepted', 'true'); f.append('termsVersion', termsVersion);
  f.append('images', new Blob([await png()], { type: 'image/png' }), 'a.png');
  return req('POST', '/api/artist/works', null, u.cookie, f);
}
const hrefPath = (h) => (h ? new URL(h, BASE).pathname : null);
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function newPage(browser, opts, { cookie, lang = 'ru', theme = 'dark' } = {}) {
  const ctx = await browser.newContext({ ...opts, locale: lang === 'en' ? 'en-GB' : 'ru-RU' });
  await ctx.addInitScript(([lg, th]) => { try { localStorage.setItem('dc_lang', lg); localStorage.setItem('dc_theme', th); } catch { /* */ } }, [lang, theme]);
  if (cookie) { const [cn, cv] = cookie.split('='); await ctx.addCookies([{ name: cn, value: cv, url: BASE }]); }
  const p = await ctx.newPage(); p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message));
  return p;
}
const settle = (p) => p.waitForFunction(() => !document.querySelector('[data-loading]'), null, { timeout: 15000 }).catch(() => {});
async function go(p, url) { await p.goto(BASE + url); await settle(p); await p.waitForTimeout(150); }

// ожидаемые адреса трёх действий
const EXP = {
  guest: ['/artist/about', '/facilitator/about', '/curator/apply'],
  newbie: ['/artist/about', '/facilitator/about', '/curator/apply'],
  pending: ['/artist', '/facilitator/about', '/curator/apply'],
  regular: ['/artist', '/facilitator/about', '/curator/apply'],
  multi: ['/artist', '/facilitator', '/curator/apply'],
};
async function entryHrefs(p) {
  await go(p, '/');
  const home = await p.$$eval('.roles a.role[data-role-go]', (as) => Object.fromEntries(as.map((a) => [a.dataset.roleGo, a.getAttribute('href')])));
  await go(p, '/start#join');
  const start = await p.$$eval('.join-block a[data-role-go]', (as) => Object.fromEntries(as.map((a) => [a.dataset.roleGo, a.getAttribute('href')])));
  await p.locator('#acct [data-menu]').click();
  const menu = await p.locator('#sheet-menu a[data-role-go="illustrate"]').getAttribute('href').catch(() => null);
  const cab = await p.locator('#sheet-menu a.mi', { hasText: /Кабинет автора|Author space/ }).count();
  await p.keyboard.press('Escape');
  return { home, start, menu, cab };
}

(async () => {
  const browser = await chromium.launch();
  const owner = await req('POST', '/api/auth/owner', { password: PASS });
  const users = {
    newbie: await login('roles-newbie@example.org', 'Новичок Проверка'),
    pending: await login('roles-pending@example.org', 'Автор Первая Работа'),
    regular: await login('roles-regular@example.org', 'Автор Постоянный'),
    multi: await login('roles-multi@example.org', 'Автор Фасилитатор'),
  };
  ok('первая работа отправлена', (await submitWork(users.pending)).status === 201);
  ok('постоянный автор: две подачи', (await submitWork(users.regular)).status === 201 && (await submitWork(users.regular)).status === 201);
  ok('мультироль: работа отправлена', (await submitWork(users.multi)).status === 201);
  await req('POST', `/api/admin/users/${users.multi.id}/roles`, { role: 'facilitator', grant: true }, owner.cookie);
  const ca = await req('POST', '/api/curator/application', { name: 'Автор Фасилитатор', contact: 'roles-multi@example.org', motivation: 'Проверка заявки' }, users.multi.cookie);
  ok('мультироль: заявка в кураторы отправлена', ca.status === 201, JSON.stringify(ca.json));

  // ---- адреса входов: каждая роль отдельно ----
  for (const who of ['guest', 'newbie', 'pending', 'regular', 'multi']) {
    const p = await newPage(browser, devices['iPhone 13'], { cookie: who === 'guest' ? null : users[who].cookie });
    const h = await entryHrefs(p);
    const [ill, host, cur] = EXP[who];
    ok(`${who}: главная — Предложить иллюстрацию → ${ill}`, hrefPath(h.home.illustrate) === ill, h.home.illustrate);
    ok(`${who}: главная — Провести встречу → ${host}`, hrefPath(h.home.host) === host, h.home.host);
    ok(`${who}: главная — Стать куратором → ${cur}`, hrefPath(h.home.curate) === cur, h.home.curate);
    ok(`${who}: «Участвовать» — те же адреса`, hrefPath(h.start.illustrate) === ill && hrefPath(h.start.host) === host && hrefPath(h.start.curate) === cur, JSON.stringify(h.start));
    ok(`${who}: меню — «Предложить иллюстрацию» → ${ill}`, hrefPath(h.menu) === ill, h.menu);
    ok(`${who}: меню — «Кабинет автора» отдельным пунктом ${ill === '/artist' ? 'есть' : 'нет'}`, (h.cab > 0) === (ill === '/artist'));
    // нажатие ведёт туда же
    await go(p, '/');
    await p.locator('.roles a.role[data-role-go="host"]').click(); await p.waitForURL((x) => x.pathname === host, { timeout: 8000 }).catch(() => {});
    ok(`${who}: нажатие «Провести встречу» → ${host}`, new URL(p.url()).pathname === host, p.url());
    ok(`${who}: без ошибок JS`, !p.errs.length, p.errs.join('; '));
    await p.context().close();
  }

  // ---- заявка на роль рассматривается: статус без повторной подачи; другая роль на неё не влияет ----
  {
    const p = await newPage(browser, devices['iPhone 13'], { cookie: users.multi.cookie });
    await go(p, '/start#join'); await p.locator('.join-block a[data-role-go="curate"]').click();
    await p.waitForURL((x) => x.pathname === '/curator/apply', { timeout: 8000 }).catch(() => {}); await settle(p);
    const t = await p.locator('main').innerText();
    ok('мультироль: «Стать куратором» показывает статус заявки', /Заявка отправлена/.test(t) && !(await p.locator('#cf').count()), t.slice(0, 200));
    await p.context().close();
  }

  // ---- «Предложить иллюстрацию» из кабинета автора — подача, а не тот же кабинет ----
  {
    const p = await newPage(browser, { viewport: { width: 1363, height: 936 } }, { cookie: users.regular.cookie });
    await go(p, '/artist');
    await p.locator('#acct [data-menu]').click();
    const h = await p.locator('#sheet-menu a[data-role-go="illustrate"]').getAttribute('href');
    ok('в кабинете автора меню ведёт в подачу', hrefPath(h) === '/artist/submit', h);
    await p.locator('#sheet-menu a[data-role-go="illustrate"]').click();
    await p.waitForURL((x) => x.pathname === '/artist/submit', { timeout: 8000 }).catch(() => {});
    ok('нажатие из кабинета → /artist/submit', new URL(p.url()).pathname === '/artist/submit', p.url());
    await go(p, '/library');
    await p.locator('#acct [data-menu]').click();
    ok('вне кабинета то же действие → /artist', hrefPath(await p.locator('#sheet-menu a[data-role-go="illustrate"]').getAttribute('href')) === '/artist');
    await p.context().close();
  }

  // ---- клавиатура: Tab до карточки и Enter ----
  {
    const p = await newPage(browser, { viewport: { width: 1363, height: 936 } }, { cookie: users.multi.cookie });
    await go(p, '/');
    await p.locator('.roles a.role[data-role-go="host"]').focus();
    const focused = await p.evaluate(() => document.activeElement && document.activeElement.dataset.roleGo);
    await p.keyboard.press('Enter');
    await p.waitForURL((x) => x.pathname === '/facilitator', { timeout: 8000 }).catch(() => {});
    ok('клавиатура: фокус на карточке и Enter → кабинет фасилитатора', focused === 'host' && new URL(p.url()).pathname === '/facilitator', p.url());
    await p.context().close();
  }

  // ---- права грузятся медленно: вошедшего не ведём по гостевому пути ----
  {
    const p = await newPage(browser, devices['iPhone 13'], { cookie: users.multi.cookie });
    let slow = true;
    await p.route('**/api/me', async (r) => { if (slow) await new Promise((x) => setTimeout(x, 4000)); slow = false; r.continue(); });
    await p.goto(BASE + '/');
    await p.waitForSelector('.roles a.role[data-role-go="host"]', { timeout: 10000 });
    const early = hrefPath(await p.locator('.roles a.role[data-role-go="host"]').getAttribute('href'));
    await p.locator('.roles a.role[data-role-go="host"]').click();
    await p.waitForURL((x) => x.pathname === '/facilitator', { timeout: 10000 }).catch(() => {});
    ok('медленная проверка входа: страница показана раньше (адрес гостя), нажатие дождалось прав → /facilitator', early === '/facilitator/about' && new URL(p.url()).pathname === '/facilitator', `${early} → ${p.url()}`);
    await p.context().close();
  }

  // ---- гость → вход → то же действие с учётом прав ----
  {
    const p = await newPage(browser, devices['iPhone 13']);
    await go(p, '/artist/submit');
    const loginLink = p.locator('main a[href*="/login"]').first();
    const href = await loginLink.getAttribute('href').catch(() => '');
    ok('гость в подаче: вход с возвратом в подачу', /next=%2Fartist%2Fsubmit|next=\/artist\/submit/.test(href || ''), href);
    await p.context().close();
  }

  // ---- повторная подача (прежние условия) ----
  const sbStep = (p) => p.locator('.sb-step').innerText().then((x) => x.trim()).catch(() => '');
  const bars = (p) => p.locator('.steps-bar i').count();
  for (const [label, opts, lang, theme] of [['iphone', devices['iPhone 13'], 'ru', 'dark'], ['320', { viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true }, 'ru', 'light'], ['desktop', { viewport: { width: 1363, height: 936 } }, 'en', 'dark']]) {
    const p = await newPage(browser, opts, { cookie: users.regular.cookie, lang, theme });
    await p.goto(BASE + '/artist'); await settle(p);
    await go(p, '/artist/submit');
    const s1 = await sbStep(p);
    ok(`${label}: повторная подача — «${lang === 'en' ? 'Step 1 of 2' : 'Шаг 1 из 2'}», индикатор из двух`, s1 === (lang === 'en' ? 'Step 1 of 2' : 'Шаг 1 из 2') && await bars(p) === 2, `${s1} / ${await bars(p)}`);
    ok(`${label}: первый шаг — загрузка`, await p.locator('#files').count() === 1);
    ok(`${label}: гайд и условия доступны по ссылкам`, await p.locator('.sb-docs a[href$="/artist/guide"]').count() === 1 && await p.locator('.sb-docs a[href$="/terms"], .sb-docs [data-full]').count() === 1);
    await p.setInputFiles('#files', { name: 'work.png', mimeType: 'image/png', buffer: await png() });
    await p.waitForSelector('#prev img', { timeout: 8000 });
    await p.locator('#next').click();
    const s2 = await sbStep(p);
    ok(`${label}: «${lang === 'en' ? 'Step 2 of 2' : 'Шаг 2 из 2'}» — рассказ и отправка`, s2 === (lang === 'en' ? 'Step 2 of 2' : 'Шаг 2 из 2') && await p.locator('#storyT').count() === 1 && await p.locator('#send').count() === 1, s2);
    ok(`${label}: на шаге отправки нет галочки (прежние условия)`, await p.locator('#wterms').count() === 0);
    await p.locator('[data-sb-back]').click();
    ok(`${label}: «Назад» со второго шага — загрузка с выбранным файлом`, (await sbStep(p)).endsWith(lang === 'en' ? '1 of 2' : '1 из 2') && await p.locator('#prev img').count() === 1);
    await p.locator('[data-sb-back]').click();
    await p.waitForURL((x) => x.pathname === '/artist', { timeout: 8000 }).catch(() => {});
    ok(`${label}: «Назад» с первого шага — кабинет автора`, new URL(p.url()).pathname === '/artist', p.url());
    ok(`${label}: без горизонтальной прокрутки`, await noHScroll(p));
    if (label === 'iphone') {
      await go(p, '/artist/submit');
      await p.setInputFiles('#files', { name: 'work.png', mimeType: 'image/png', buffer: await png() });
      await p.waitForSelector('#prev img'); await p.locator('#next').click();
      await p.locator('#send').click();
      await p.waitForSelector('.sb-flow.navy, .card-ui.navy', { timeout: 15000 }).catch(() => {});
      ok('iphone: повторная работа отправлена без шагов условий и гайда', /отправлен/i.test(await p.locator('main').innerText()));
      await p.screenshot({ path: path.join(OUT, 'roles-resubmit-sent.png') });
    }
    ok(`${label}: без ошибок JS`, !p.errs.length, p.errs.join('; '));
    await p.context().close();
  }

  // ---- новичок: первая подача — четыре шага ----
  {
    const p = await newPage(browser, devices['iPhone 13'], { cookie: users.newbie.cookie });
    await go(p, '/artist/submit');
    ok('новичок: «Шаг 1 из 4», условия первым шагом', (await sbStep(p)) === 'Шаг 1 из 4' && await bars(p) === 4 && await p.locator('#terms').count() === 1);
    await p.context().close();
  }

  // ---- смена соглашения: опубликованная редакция ----
  const pub = await req('POST', '/api/admin/terms/publish', { lang: 'ru', confirm: true }, owner.cookie);
  ok('редакция соглашения опубликована (тестовая база)', pub.status === 200, JSON.stringify(pub.json));
  {
    const p = await newPage(browser, devices['iPhone 13'], { cookie: users.regular.cookie });
    await go(p, '/artist/submit');
    ok('после смены соглашения — обязательный шаг согласия: «Шаг 1 из 3»', (await sbStep(p)) === 'Шаг 1 из 3' && await p.locator('#tnext').count() === 1, await sbStep(p));
    ok('галочка не отмечена заранее', !(await p.locator('#terms').isChecked()));
    await p.locator('#terms').check(); await p.locator('#tnext').click();
    await p.waitForSelector('#files', { timeout: 8000 }).catch(() => {});
    ok('после согласия — «Шаг 2 из 3», загрузка (гайд не повторяется)', (await sbStep(p)) === 'Шаг 2 из 3' && await p.locator('#files').count() === 1, await sbStep(p));
    await p.setInputFiles('#files', { name: 'work.png', mimeType: 'image/png', buffer: await png() });
    await p.waitForSelector('#prev img'); await p.locator('#next').click();
    ok('«Шаг 3 из 3» — отправка без второй галочки', (await sbStep(p)) === 'Шаг 3 из 3' && await p.locator('#wterms').count() === 0);
    await p.locator('#send').click();
    await p.waitForSelector('.card-ui.navy', { timeout: 15000 }).catch(() => {});
    ok('работа по новой редакции отправлена', /отправлен/i.test(await p.locator('main').innerText()));
    // следующая подача: принятие подтверждено — снова «из 2», но согласие на эту работу — галочкой на шаге отправки
    await go(p, '/artist/submit');
    ok('следующая подача — «Шаг 1 из 2»', (await sbStep(p)) === 'Шаг 1 из 2', await sbStep(p));
    await p.setInputFiles('#files', { name: 'work.png', mimeType: 'image/png', buffer: await png() });
    await p.waitForSelector('#prev img'); await p.locator('#next').click();
    ok('«Шаг 2 из 2»: обязательная галочка согласия на эту работу, кнопка отправки ждёт её', await p.locator('#wterms').count() === 1 && await p.locator('#send').isDisabled());
    ok('ссылка на полный текст соглашения на месте', await p.locator('.sb-tick [data-full]').count() === 1);
    await p.locator('#wterms').check();
    ok('после галочки — отправка доступна', await p.locator('#send').isEnabled());
    await p.locator('#send').click();
    await p.waitForSelector('.card-ui.navy', { timeout: 15000 }).catch(() => {});
    ok('работа отправлена со своим согласием', /отправлен/i.test(await p.locator('main').innerText()));
    await p.screenshot({ path: path.join(OUT, 'roles-resubmit-edition.png') });
    ok('без ошибок JS', !p.errs.length, p.errs.join('; '));
    await p.context().close();
  }

  await browser.close();
  console.log(results.join('\n'));
  const f = results.filter((x) => x.startsWith('FAIL')).length;
  console.log(`\n${results.length - f} PASS, ${f} FAIL`);
  process.exit(f ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error(e); process.exit(2); });
