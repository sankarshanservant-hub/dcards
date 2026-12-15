// Проверка «Сохранённое», сердечко и личные подборки (задание владельца 15.12.2026, промпт 2; п. 5.2 промпта 5).
// Свой сервер: DATA_DIR=<папка> PORT=<порт> ADMIN_PASSWORD=local-check-pass node server/index.js
// Запуск: B=http://localhost:<порт> OUT=<папка снимков> node docs/changes/checks-1217/saved.js
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3400';
const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const sp = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const H = { Origin: B, 'Content-Type': 'application/json' };
async function req(method, url, body, cookie) {
  const r = await fetch(B + url, { method, headers: { ...H, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const r1 = await req('POST', '/api/auth/request', { email });
  const r2 = await req('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return r2.cookie;
}
const st = async (cookie) => (await req('GET', '/api/me/personal', null, cookie)).json;
const favHas = (s, code) => s.collections.find((c) => c.favorites).codes.includes(code);
const col = (s, title) => s.collections.find((c) => !c.favorites && c.title === title);
const MENU = ['Убрать только из избранного', 'Убрать из избранного и подборок', 'Отмена'];
const MENU_EN = ['Remove from favourites only', 'Remove from favourites and collections', 'Cancel'];

async function ctxFor(br, opts, { lang = 'ru-RU', theme, cookie } = {}) {
  const c = await br.newContext({ ...opts, locale: lang });
  await c.addInitScript(([t, l]) => { try { if (t) localStorage.setItem('dc_theme', t); if (l) localStorage.setItem('dc_lang', l); } catch { /* */ } }, [theme, lang.startsWith('en') ? 'en' : 'ru']);
  if (cookie) { const [n, v] = cookie.split('='); await c.addCookies([{ name: n, value: v, url: B }]); }
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  return { c, p, errs };
}
async function openCard(p, code) {
  await p.goto(B + '/library'); await p.waitForSelector('#gal .tile');
  await p.locator(`#gal .tile[aria-label="${code}"]`).first().click();
  await p.waitForSelector('[data-fav]'); await p.waitForTimeout(400);
}
const heartOn = (p) => p.locator('[data-fav]').getAttribute('aria-pressed').then((v) => v === 'true');
// дождаться состояния сердца (запись идёт на сервер) — затем вернуть фактическое
const heartIs = async (p, want) => { await p.waitForFunction((w) => { const b = document.querySelector('[data-fav]'); return b && b.getAttribute('aria-pressed') === String(w); }, want, { timeout: 4000 }).catch(() => {}); return heartOn(p); };
const settle = (p) => p.waitForTimeout(350);
async function menuCheck(p, tag, en) {
  await p.waitForSelector('.fav-menu');
  const items = (await p.locator('.fav-menu [role=menuitem]').allInnerTexts()).map(sp);
  ok(JSON.stringify(items) === JSON.stringify(en ? MENU_EN : MENU), `${tag}: меню — ровно три действия по порядку (${items.join(' | ')})`);
  ok(sp(await p.locator('.fav-menu').innerText()) === (en ? MENU_EN : MENU).join(' '), `${tag}: в меню нет заголовка, пояснений и вопроса`);
  ok(!!(await p.locator('.fav-menu').getAttribute('aria-label')) && (await p.locator('.fav-menu').getAttribute('role')) === 'menu', `${tag}: у меню есть доступное имя для диктора`);
  const fit = await p.evaluate(() => [...document.querySelectorAll('.fav-menu [role=menuitem]')].every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= innerWidth));
  ok(fit, `${tag}: подписи пунктов видны целиком`);
}

(async () => {
  const br = await chromium.launch();
  const cards = (await req('GET', '/api/cards')).json.cards.filter((c) => !c.isDemo);
  const runs = [
    ['iphone-ru-dark', devices['iPhone 13'], 'ru-RU', 'dark'],
    ['w320-en-light', { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, 'en-US', 'light'],
    ['desktop-ru-light', { viewport: { width: 1363, height: 936 } }, 'ru-RU', 'light'],
  ];
  let k = 3;
  for (const [tag, opts, lang, theme] of runs) {
    const en = lang.startsWith('en'); const T = (ru, e) => (en ? e : ru);
    const cookie = await login(`saved-${tag}@example.org`, `Проверка ${tag}`);
    const code = cards[k++].code;
    const { c, p, errs } = await ctxFor(br, opts, { lang, theme, cookie });
    const dialogs = []; p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });

    // «Сохранённое»: название, порядок
    await p.goto(B + '/me/collections'); await p.waitForSelector('.my-folder');
    ok(sp(await p.locator('h1').innerText()) === T('Сохранённое', 'Saved'), `${tag}: заголовок «${T('Сохранённое', 'Saved')}»`);
    const order = await p.evaluate(() => [...document.querySelectorAll('main .my-folder .body b, main h2.saved-h2, main #ncb, main .me-fac-note')].map((e) => e.innerText.trim()));
    const want = en ? ['Favourite cards', 'My postcards', 'My images', 'My collections', 'Create a collection'] : ['Избранные карты', 'Мои открытки', 'Мои образы', 'Мои подборки', 'Создать подборку'];
    ok(JSON.stringify(order.slice(0, 5)) === JSON.stringify(want) && /кабинете фасилитатора|facilitator space/.test(order[5] || ''), `${tag}: порядок ${order.join(' | ')}`);
    ok(await p.locator('#nc').isHidden(), `${tag}: поле названия скрыто до нажатия`);
    await p.click('#ncb'); ok(await p.locator('#nct').isVisible() && await p.evaluate(() => document.activeElement.id === 'nct'), `${tag}: «Создать подборку» открывает поле и ставит в него фокус`);
    await p.fill('#nct', 'Пробная'); await p.click('#nc [type=submit]'); await p.waitForSelector('.my-folder:has-text("Пробная")');
    ok(await p.locator('.my-folder:has-text("Пробная") .ic svg path').count() === 1, `${tag}: у подборки — значок папки`);
    // меню профиля и возврат
    await p.goto(B + '/me/images'); await p.waitForSelector('h1');
    ok((await p.locator('#backbar a[aria-label]').evaluateAll((a) => a.map((x) => x.getAttribute('aria-label')))).includes(T('Сохранённое', 'Saved')), `${tag}: «Назад» из «Моих образов» — к «Сохранённому»`);

    // 1. сердечко, уведомление, «В подборку», две подборки А и Б
    await openCard(p, code);
    const cardCode = new URL(p.url()).searchParams.get('card') || code;
    ok(!(await heartOn(p)), `${tag}: сердце пустое`);
    await p.click('[data-fav]'); await p.waitForSelector('.fav-notice');
    ok(await heartIs(p, true), `${tag}: нажатие на пустое сердце — сразу в избранном`);
    ok(sp(await p.locator('.fav-notice span').innerText()) === T('Добавлено в избранное', 'Added to favourites') && (await p.locator('.fav-notice').getAttribute('role')) === 'status', `${tag}: уведомление «${T('Добавлено в избранное', 'Added to favourites')}» (role=status)`);
    ok(sp(await p.locator('[data-fav-pick]').innerText()) === T('В подборку', 'To a collection'), `${tag}: действие «${T('В подборку', 'To a collection')}»`);
    await p.click('[data-fav-pick]'); await p.waitForSelector('.fav-pick');
    for (const t of ['А', 'Б']) {
      await p.click('.fav-pick [data-new]'); await p.fill('#fav-ncol', t); await p.click('.fav-pick [type=submit]');
      await p.waitForFunction((t) => [...document.querySelectorAll('.fav-pick label.check')].some((l) => l.querySelector('span').firstChild.textContent.trim() === t && l.querySelector('input').checked), t);
    }
    await p.click('.fav-pick [data-done]'); await settle(p);
    ok(await p.locator('.viewer').count() === 1 && await p.locator('.fav-pick').count() === 0, `${tag}: «Готово» закрывает выбор, карта открыта`);
    let s = await st(cookie);
    ok(favHas(s, cardCode) && col(s, 'А').codes.includes(cardCode) && col(s, 'Б').codes.includes(cardCode), `${tag}: шаг 1 — сердце, А и Б`);

    // 2. отмена — «Отмена», Escape, касание вне меню, жест вниз
    await p.click('[data-fav]'); await menuCheck(p, tag, en);
    await p.click('.fav-menu [data-v=cancel]'); await settle(p);
    await p.click('[data-fav]'); await p.waitForSelector('.fav-menu'); await p.keyboard.press('Escape'); await settle(p);
    ok(await p.locator('.viewer').count() === 1, `${tag}: Escape закрывает только меню, карта остаётся открытой`);
    await p.click('[data-fav]'); await p.waitForSelector('.fav-menu'); await p.mouse.click(5, 5); await settle(p);
    await p.click('[data-fav]'); await p.waitForSelector('.fav-menu');
    const g = await p.locator('.fav-grip').boundingBox();
    await p.mouse.move(g.x + 10, g.y + 2); await p.mouse.down(); await p.mouse.move(g.x + 10, g.y + 140, { steps: 6 }); await p.mouse.up(); await settle(p);
    ok(await p.locator('.fav-menu').count() === 0, `${tag}: жест вниз закрывает меню`);
    s = await st(cookie);
    ok(await heartOn(p) && favHas(s, cardCode) && col(s, 'А').codes.includes(cardCode) && col(s, 'Б').codes.includes(cardCode), `${tag}: шаг 2 — после отмены (4 способа) всё как было`);

    // 3. «Убрать только из избранного», обновить страницу
    await p.click('[data-fav]'); await p.waitForSelector('.fav-menu'); await p.click('.fav-menu [data-v=only]'); await settle(p);
    ok(!(await heartIs(p, false)), `${tag}: сердце пустое сразу`);
    await p.reload(); await p.waitForSelector('[data-fav]'); await settle(p);
    s = await st(cookie);
    ok(!(await heartOn(p)) && !favHas(s, cardCode) && col(s, 'А').codes.includes(cardCode) && col(s, 'Б').codes.includes(cardCode), `${tag}: шаг 3 — после обновления сердце пустое, карта в А и Б`);

    // 4. удалить из А — остаётся в Б без сердечка
    const aId = col(s, 'А').id; const bId = col(s, 'Б').id;
    await p.goto(B + '/me/collections?c=' + aId); await p.waitForSelector(`[data-rm="${cardCode}"]`);
    await p.click(`[data-rm="${cardCode}"]`); await settle(p);
    s = await st(cookie);
    ok(!col(s, 'А').codes.includes(cardCode) && col(s, 'Б').codes.includes(cardCode) && !favHas(s, cardCode), `${tag}: шаг 4 — нет в А, есть в Б, сердце пустое`);

    // 5. снова в А — сердце заполняется (новое добавление в подборку); удалить подборку А
    await req('POST', `/api/me/collections/${aId}/cards`, { code: cardCode, on: true }, cookie);
    await openCard(p, cardCode);
    ok(await heartOn(p), `${tag}: шаг 5 — после нового добавления в А сердце заполнено`);
    await p.goto(B + '/me/collections?c=' + aId); await p.waitForSelector('#del'); await p.click('#del'); await p.waitForURL(/\/me\/collections\/?$/); await settle(p);
    s = await st(cookie);
    ok(!col(s, 'А') && col(s, 'Б').codes.includes(cardCode) && favHas(s, cardCode), `${tag}: шаг 5 — подборки А нет, карта в Б и в избранном`);

    // 6. «Убрать из избранного и подборок» — подборка Б остаётся
    await openCard(p, cardCode); await p.click('[data-fav]'); await p.waitForSelector('.fav-menu'); await p.click('.fav-menu [data-v=all]'); await settle(p);
    s = await st(cookie);
    ok(!(await heartOn(p)) && !favHas(s, cardCode) && col(s, 'Б') && !col(s, 'Б').codes.includes(cardCode), `${tag}: шаг 6 — нет ни в Б, ни в избранном; подборка Б осталась`);
    await p.goto(B + '/me/collections'); await p.waitForSelector('.my-folder');
    ok(/0/.test(await p.locator('.my-folder', { has: p.locator('.body b', { hasText: /^Б$/ }) }).locator('.small').innerText()), `${tag}: в «Сохранённом» Б — 0 карт`);

    // 7. карта без подборок: снятие — сразу, без меню
    await openCard(p, cardCode); await p.click('[data-fav]'); await p.waitForSelector('.fav-notice');
    await p.click('[data-fav]'); await settle(p);
    ok(!(await heartOn(p)) && await p.locator('.fav-menu').count() === 0, `${tag}: шаг 7 — карта без подборок снимается сразу, без меню`);
    // уведомление уходит само (≥ 6 с), карта остаётся в избранном
    await p.click('[data-fav]'); await p.waitForSelector('.fav-notice'); await p.mouse.move(2, 2);
    await p.waitForTimeout(4000); const still = await p.locator('.fav-notice').count();
    await p.waitForTimeout(3000); const gone = await p.locator('.fav-notice').count();
    ok(still === 1 && gone === 0 && await heartOn(p), `${tag}: уведомление держится ~6 с и уходит само; карта остаётся в избранном`);
    // «В подборку» после ухода уведомления — из «Избранных карт»
    await p.goto(B + '/me/collections?c=' + s.collections.find((x) => x.favorites).id); await p.waitForSelector(`[data-pick="${cardCode}"]`);
    await p.click(`[data-pick="${cardCode}"]`); await p.waitForSelector('.fav-pick');
    await p.locator(`.fav-pick input[data-col="${bId}"]`).check(); await p.waitForSelector(`.fav-pick input[data-col="${bId}"]:checked`);
    await p.keyboard.press('Escape'); await settle(p);
    s = await st(cookie); ok(col(s, 'Б').codes.includes(cardCode) && favHas(s, cardCode), `${tag}: из «Избранных карт» карта распределена в Б`);
    // снятие из «Избранных карт» карты в подборке — то же меню
    await p.click(`[data-rm="${cardCode}"]`); await p.waitForSelector('.fav-menu'); await p.click('.fav-menu [data-v=only]'); await settle(p);
    s = await st(cookie); ok(!favHas(s, cardCode) && col(s, 'Б').codes.includes(cardCode), `${tag}: в «Избранных картах» × с меню — «только из избранного»`);
    const hs = await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    ok(hs, `${tag}: без горизонтальной прокрутки`);
    await p.goto(B + '/me/collections'); await p.waitForSelector('.my-folder'); await p.screenshot({ path: OUT + tag + '-saved.png', fullPage: true });
    ok(!errs.length, `${tag}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // ---------- клавиатура (широкий экран) ----------
  {
    const cookie = await login('saved-kb@example.org', 'Клавиатура');
    const code = cards[8].code;
    const { c, p, errs } = await ctxFor(br, { viewport: { width: 1363, height: 936 } }, { cookie });
    await openCard(p, code); const cc = new URL(p.url()).searchParams.get('card') || code;
    await p.focus('[data-fav]'); await p.keyboard.press('Enter'); await p.waitForSelector('.fav-notice');
    await p.focus('[data-fav-pick]'); await p.waitForTimeout(6500);
    ok(await p.locator('.fav-notice').count() === 1, 'клавиатура: уведомление не уходит, пока на нём фокус');
    await p.keyboard.press('Enter'); await p.waitForSelector('.fav-pick');
    ok(await p.evaluate(() => !!document.activeElement.closest('.fav-pick')), 'клавиатура: фокус в окне выбора подборок');
    await p.keyboard.press('Enter'); await p.waitForSelector('#fav-ncol'); await p.keyboard.type('Клавиши'); await p.keyboard.press('Enter');
    await p.waitForSelector('.fav-pick label.check:has-text("Клавиши") input:checked');
    await p.keyboard.press('Escape'); await settle(p);
    const ae = await p.evaluate(() => `${document.activeElement.tagName}.${document.activeElement.className} ${[...document.activeElement.attributes].map((a) => a.name).join(',')}`);
    ok(await p.locator('.viewer').count() === 1 && await p.locator('.fav-pick').count() === 0 && await p.evaluate(() => !!document.activeElement.closest('[data-fav], .viewer')), `клавиатура: Escape закрывает выбор, карта открыта (фокус: ${ae})`);
    await p.focus('[data-fav]'); await p.keyboard.press('Enter'); await p.waitForSelector('.fav-menu');
    ok(await p.evaluate(() => document.activeElement.dataset.v === 'only'), 'клавиатура: фокус на первом пункте меню');
    await p.keyboard.press('ArrowDown'); ok(await p.evaluate(() => document.activeElement.dataset.v === 'all'), 'клавиатура: стрелка вниз — следующий пункт');
    await p.keyboard.press('Escape'); await settle(p);
    ok(await p.evaluate(() => document.activeElement.hasAttribute('data-fav')), 'клавиатура: после Escape фокус снова на сердце');
    const s = await st(cookie); ok(favHas(s, cc) && col(s, 'Клавиши').codes.includes(cc), 'клавиатура: Escape ничего не изменил');
    ok(!errs.length, `клавиатура: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // ---------- ошибка записи: фактическое состояние и повтор ----------
  {
    const cookie = await login('saved-err@example.org', 'Сбой');
    const code = cards[9].code;
    const { c, p, errs } = await ctxFor(br, devices['iPhone 13'], { cookie });
    await openCard(p, code); const cc = new URL(p.url()).searchParams.get('card') || code;
    let fail = true;
    await p.route('**/api/me/collections/favorites/cards', (rt) => { if (fail) { fail = false; return rt.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server"}' }); } return rt.continue(); });
    await p.click('[data-fav]'); await settle(p);
    const s1 = await st(cookie);
    ok(!(await heartOn(p)) && !favHas(s1, cc) && await p.locator('.fav-notice').count() === 0, 'сбой записи: сердце показывает фактическое (пустое), уведомления нет');
    ok(await p.locator('.act-note.err').count() >= 1, 'сбой записи: ошибка видна');
    await p.click('[data-fav]'); await p.waitForSelector('.fav-notice');
    const s2 = await st(cookie); ok(await heartOn(p) && favHas(s2, cc), 'сбой записи: повтор сохраняет');
    // п. 5.2: сбой загрузки «Сохранённого» не показывает пустые списки
    await req('PUT', '/api/me/images/e1', { code: cc, words: ['свет', 'путь'], text: 'Образ' }, cookie);
    let pf = true;
    await p.route('**/api/me/personal', (rt) => { if (pf) { pf = false; return rt.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server"}' }); } return rt.continue(); });
    await p.goto(B + '/me/images'); await p.waitForTimeout(800);
    const t1 = sp(await p.locator('main').innerText());
    ok(!/Здесь появятся образы/.test(t1) && /Повторить/.test(t1), `п. 5.2: сбой загрузки — не пустой список, а «Повторить» (${t1.slice(0, 60)})`);
    await p.click('text=Повторить'); await p.waitForSelector('text=Образ');
    ok(true, 'п. 5.2: «Повторить» показывает образ');
    ok(!errs.length, `сбой: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  // п. 5.2: медленная проверка входа — «Мои образы» не показывают пустое хранилище браузера
  {
    const cookie = await login('saved-slow@example.org', 'Медленно');
    await req('PUT', '/api/me/images/s1', { code: cards[2].code, words: ['a', 'b'], text: 'Медленный образ' }, cookie);
    const { c, p, errs } = await ctxFor(br, devices['iPhone 13'], { cookie });
    await p.route('**/api/me', async (rt) => { await new Promise((r) => setTimeout(r, 3500)); rt.continue(); });
    await p.goto(B + '/me/images'); const seen = [];
    for (let i = 0; i < 12; i++) { await p.waitForTimeout(500); seen.push(sp(await p.locator('main').innerText())); }
    ok(!seen.some((x) => /Здесь появятся образы/.test(x)) && /Медленный образ/.test(seen.at(-1)), 'п. 5.2: медленная проверка входа — пустого списка не было, образ появился');
    for (const path of ['/me/postcards', '/me/collections']) {
      await p.goto(B + path); const ss = [];
      for (let i = 0; i < 10; i++) { await p.waitForTimeout(500); ss.push(sp(await p.locator('main').innerText())); }
      ok(!ss.some((x) => /в этом браузере/.test(x)), `п. 5.2: ${path} — гостевой вид не мелькает при медленной проверке входа`);
    }
    ok(!errs.length, `медленно: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }

  // ---------- гость и перенос при входе ----------
  {
    const { c, p, errs } = await ctxFor(br, devices['iPhone 13']);
    p.on('dialog', (d) => d.accept());
    const code = cards[10].code;
    await openCard(p, code); const cc = new URL(p.url()).searchParams.get('card') || code;
    await p.click('[data-fav]'); await p.waitForSelector('.fav-notice'); await p.click('[data-fav-pick]'); await p.waitForSelector('.fav-pick');
    await p.click('.fav-pick [data-new]'); await p.fill('#fav-ncol', 'Гостевая'); await p.click('.fav-pick [type=submit]');
    await p.waitForSelector('.fav-pick label.check:has-text("Гостевая") input:checked'); await p.click('.fav-pick [data-done]');
    await p.click('[data-fav]'); await p.waitForSelector('.fav-menu'); await p.click('.fav-menu [data-v=only]'); await settle(p);
    const local = await p.evaluate(() => JSON.parse(localStorage.getItem('dc_personal')));
    ok(!local.favorites.includes(cc) && local.collections[0].codes.includes(cc), 'гость: «только из избранного» — сердце снято, карта в своей подборке');
    await p.reload(); await p.waitForSelector('[data-fav]'); await settle(p);
    ok(!(await heartOn(p)), 'гость: после обновления сердце не вернулось');
    // вход по коду — перенос в аккаунт
    await p.goto(B + '/login'); await p.waitForSelector('#f1'); await p.fill('#f1 [name=email]', 'saved-guest@example.org'); await p.click('#f1 [type=submit]');
    await p.waitForSelector('#f2'); const lc = sp(await p.locator('.notice.demo b').last().innerText());
    await p.fill('#f2 [name=code]', lc); await p.click('#f2 [type=submit]');
    await p.waitForSelector('#f3'); await p.fill('#f3 [name=name]', 'Гость Проверка'); await p.click('#f3 [type=submit]');
    await p.waitForTimeout(1500);
    const s = await (await c.request.get(B + '/api/me/personal')).json();
    ok(s.collections.some((x) => x.title === 'Гостевая' && x.codes.includes(cc)) && !favHas(s, cc), 'вход: подборка гостя перенесена, снятое сердце не вернулось');
    ok(!errs.length, `гость: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  await br.close();
  console.log(res.join('\n')); console.log(`${res.filter((r) => r.startsWith('PASS')).length} PASS, ${res.filter((r) => r.startsWith('FAIL')).length} FAIL`);
  process.exit(res.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(2); });
