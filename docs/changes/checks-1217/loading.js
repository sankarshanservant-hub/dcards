// Задание 15.12.2026, промпт 5 (пп. 1, 3, 4): временные сбои загрузки кабинета, строка автора в сведениях о карте, возвраты.
// Запуск: B=http://localhost:4311 [B_NGX=http://localhost:4312] ADMIN_PASSWORD=<пароль владельца> DB=<DATA_DIR>/dcards.sqlite OUT=/папка/ \
//   NODE_PATH=/opt/node-tools/node_modules node loading.js
// B_NGX — тот же сервер за nginx с ограничением частоты запросов (локальный стенд; настройки сервера — в закрытом репозитории):
// без него проверка «несколько вкладок разом» пропускается (пишется SKIP). Почты — только *@example.org; база — тестовая.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:4311'; const NGX = process.env.B_NGX || '';
const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || process.env.PASS || '';
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = (b) => ({ Origin: b, 'Content-Type': 'application/json' });
const PATHS = ['/admin/works', '/admin/users', '/admin/meetings', '/admin/messages'];
const VIEWS = [['iphone13', devices['iPhone 13']], ['w320', { viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true }], ['desktop', { viewport: { width: 1363, height: 936 } }]];
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null; const run = (k) => !ONLY || ONLY.includes(k);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function ctxOf(br, opts = {}, { lang = 'ru-RU', theme } = {}) {
  const c = await br.newContext({ ...opts, locale: lang });
  if (theme) await c.addInitScript((t) => { try { localStorage.setItem('dc_theme', t); } catch { /* */ } }, theme);
  return c;
}
async function owner(c, b = B) { const r = await c.request.post(b + '/api/auth/owner', { headers: H(b), data: { password: PASS } }); if (!r.ok()) throw new Error('вход владельца ' + r.status()); }
async function login(c, email, name, b = B) {
  const r1 = await (await c.request.post(b + '/api/auth/request', { headers: H(b), data: { email } })).json();
  return (await c.request.post(b + '/api/auth/verify', { headers: H(b), data: { email, code: r1.demoCode, name } })).json();
}
// что сейчас на экране кабинета
async function state(p) {
  return p.evaluate(() => {
    const m = document.querySelector('main'); const t = (m && m.innerText || '').trim();
    if (document.querySelector('[data-boot-failed]')) return 'boot-failed';
    if (/Не удалось проверить вход|Could not check your sign-in/.test(t)) return 'check-failed';
    if (/Нужно войти|Please sign in/.test(t)) return 'need-login';
    if (/Нет доступа|No access/.test(t)) return 'no-role';
    if (/Не удалось загрузить страницу|Нет связи с сервером|Could not load the page|No connection/.test(t)) return 'failed';
    if (document.querySelector('.adm-sec')) return 'ok';
    if (/Загрузка|Loading/.test(t)) return 'loading';
    return t.length < 5 ? 'empty' : 'other';
  });
}
async function settle(p, want = 'ok', ms = 20000) {
  const end = Date.now() + ms; let s;
  while (Date.now() < end) { s = await state(p).catch(() => 'nav'); if (s === want) return s; await wait(250); }
  return s;
}

(async () => {
  const br = await chromium.launch();

  // ---------- 1. Кабинет: прямое открытие, обновление, переход из меню ----------
  if (run('1')) for (const [tag, opts] of VIEWS) {
    for (const theme of tag === 'iphone13' ? ['dark', 'light'] : ['dark']) {
      const c = await ctxOf(br, opts, { theme }); await owner(c); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
      for (const path of PATHS) {
        await p.goto(B + path); ok(await settle(p) === 'ok', `${tag}/${theme}: ${path} — прямое открытие`);
        await p.reload(); ok(await settle(p) === 'ok', `${tag}/${theme}: ${path} — после обновления`);
      }
      await p.goto(B + '/admin'); await settle(p);
      for (const path of PATHS) {
        await p.goto(B + '/admin'); await settle(p);
        const grp = { '/admin/works': '/admin/cards', '/admin/users': '/admin/users', '/admin/meetings': '/admin/meetings', '/admin/messages': '/admin/messages' }[path];
        // основное меню → раздел, затем подраздел (если он не открылся сразу)
        await p.locator(`.adm-groups a[href$="${grp}"], .adm-groups a[href$="${path}"]`).first().click(); await settle(p);
        if (!new URL(p.url()).pathname.endsWith(path)) { await p.locator(`a[href$="${path}"]`).first().click(); }
        ok(await settle(p) === 'ok' && new URL(p.url()).pathname.endsWith(path), `${tag}/${theme}: ${path} — переход из меню (${new URL(p.url()).pathname})`);
      }
      ok(!errs.length, `${tag}/${theme}: без ошибок JS ${errs.join('; ')}`);
      await c.close();
    }
  }

  // ---------- 2. Несколько вкладок разом (через nginx с лимитом как на сервере) ----------
  if (!run('2')) { /* пропуск */ } else if (NGX) {
    for (const mode of ['seq', 'parallel']) {
      for (let round = 0; round < 2; round++) {
        await wait(4000); // лимит восстанавливается
        const c = await ctxOf(br, VIEWS[2][1]); await owner(c, NGX);
        const pages = await Promise.all(PATHS.map(() => c.newPage())); let n503 = 0; const bootLost = PATHS.map(() => false);
        pages.forEach((p, i) => p.on('response', (r) => { if (r.status() === 503) { n503++; if (/\/js\/theme-boot\.js/.test(r.url())) bootLost[i] = true; } }));
        if (mode === 'parallel') await Promise.all(pages.map((p, i) => p.goto(NGX + PATHS[i]).catch(() => {})));
        else for (const [i, p] of pages.entries()) { await p.goto(NGX + PATHS[i]); await settle(p); await wait(1500); }
        const st = await Promise.all(pages.map((p) => settle(p, 'ok', 25000)));
        // пустой экран допустим только если nginx отказал самому первому скрипту страницы (theme-boot.js) — тогда помочь
        // может лишь сервер (лимит без статических файлов); такие случаи считаются и печатаются отдельно
        const bad = st.filter((s, i) => s !== 'ok' && s !== 'boot-failed' && !bootLost[i]);
        const lost = st.filter((s, i) => s !== 'ok' && bootLost[i]).length;
        ok(!bad.length, `nginx ${mode} #${round + 1}: вкладки — кабинет или «Повторить» (${st.join(', ')}; 503: ${n503}; отказ первого скрипта: ${lost})`);
        if (lost) console.log(`NOTE nginx ${mode} #${round + 1}: ${lost} вкладк(и) пустые — nginx отказал theme-boot.js; нужен лимит без статики на сервере`);
        if (mode === 'parallel' && round === 0) ok(n503 > 0, `nginx parallel: лимит действительно сработал (503: ${n503}) — сбой воспроизводится, а вкладки восстановились`);
        if (mode === 'seq') ok(n503 === 0, `nginx seq #${round + 1}: последовательно — без 503 (${n503})`);
        await c.close();
      }
    }
  } else ok(true, 'SKIP: nginx не задан (B_NGX) — несколько вкладок разом через лимит не проверялись');

  // ---------- 3. Ошибки и состояния входа ----------
  if (run('3')) for (const [lang, L] of [['ru-RU', { check: 'Не удалось проверить вход', server: 'Сервер сейчас не ответил', net: 'пропала связь', retry: 'Повторить', boot: 'Не удалось загрузить приложение' }],
    ['en-US', { check: 'Could not check your sign-in', server: 'The server did not respond just now', net: 'connection seems to be lost', retry: 'Retry', boot: 'Could not load the app' }]]) {
    const c = await ctxOf(br, devices['iPhone 13'], { lang }); await owner(c);
    if (lang === 'en-US') await c.addInitScript(() => { try { localStorage.setItem('dc_lang', 'en'); } catch { /* */ } });
    const p = await c.newPage();
    // одиночный отказ входа — повтор сам, без сообщения об ошибке
    let once = true;
    await p.route('**/api/me', (r) => { if (once) { once = false; return r.fulfill({ status: 503, body: '<html>503</html>', contentType: 'text/html' }); } return r.continue(); });
    await p.goto(B + '/admin/users'); ok(await settle(p) === 'ok', `${lang}: один ответ 503 на проверку входа — кабинет открылся сам (повтор чтения)`);
    await p.unroute('**/api/me');
    // постоянный отказ сервера — «Не удалось проверить вход», подсказка про сервер, «Повторить» после восстановления
    await p.route('**/api/me', (r) => r.fulfill({ status: 503, body: '<html>503</html>', contentType: 'text/html' }));
    await p.goto(B + '/admin/works'); const s1 = await settle(p, 'check-failed', 15000); const t1 = await p.locator('main').innerText();
    ok(s1 === 'check-failed' && t1.includes(L.check) && t1.includes(L.server), `${lang}: сервер отвечает 503 — «${L.check}» и «${L.server}…» (${s1})`);
    await p.unroute('**/api/me');
    await p.getByRole('button', { name: L.retry }).click(); ok(await settle(p) === 'ok', `${lang}: «${L.retry}» после восстановления — кабинет`);
    // связь пропала — подсказка про связь
    await p.route('**/api/me', (r) => r.abort());
    await p.goto(B + '/admin/meetings'); const s2 = await settle(p, 'check-failed', 15000);
    ok(s2 === 'check-failed' && (await p.locator('main').innerText()).includes(L.net), `${lang}: нет связи — «${L.net}» (${s2})`);
    await p.unroute('**/api/me');
    // модуль приложения не загрузился — сам перезагружается, затем «Не удалось загрузить приложение» и «Повторить»
    await p.route('**/js/views/admin.js', (r) => r.fulfill({ status: 503, body: '503', contentType: 'text/html' }));
    await p.goto(B + '/admin/messages'); const s3 = await settle(p, 'boot-failed', 40000);
    ok(s3 === 'boot-failed' && (await p.locator('main').innerText()).includes(L.boot), `${lang}: модуль не загрузился — после повторов «${L.boot}» (${s3})`);
    await p.unroute('**/js/views/admin.js');
    await p.getByRole('button', { name: L.retry }).click(); ok(await settle(p) === 'ok', `${lang}: «${L.retry}» — приложение и кабинет загрузились`);
    // одиночный сбой модуля — восстанавливается само
    let first = true;
    await p.route('**/js/views/admin.js', (r) => { if (first) { first = false; return r.fulfill({ status: 503, body: '503', contentType: 'text/html' }); } return r.continue(); });
    await p.goto(B + '/admin/users'); ok(await settle(p, 'ok', 20000) === 'ok', `${lang}: одиночный 503 на модуль — страница перезагрузилась сама и открылась`);
    await p.unroute('**/js/views/admin.js');
    // истёкшая сессия — «Нужно войти», не ошибка связи и не данные кабинета
    await c.clearCookies(); await p.goto(B + '/admin/users'); const s4 = await settle(p, 'need-login', 15000);
    ok(s4 === 'need-login' && await p.locator('.adm-sec').count() === 0, `${lang}: сессии нет — «Нужно войти» (${s4})`);
    await c.close();
  }
  // участник без прав — «Нет доступа»
  {
    const c = await ctxOf(br, devices['iPhone 13']); await login(c, 'load-member@example.org', 'Участник Проверка'); const p = await c.newPage();
    await p.goto(B + '/admin/users'); const s = await settle(p, 'no-role', 15000); ok(s === 'no-role', `участник без прав — «Нет доступа» (${s})`);
    const r = await c.request.get(B + '/api/admin/users'); ok(r.status() === 403 || r.status() === 404 || r.status() === 401, `участник — сервер не отдаёт /api/admin/users (${r.status()})`);
    await c.close();
  }
  // медленное соединение — «Загрузка…», затем кабинет, без ложной ошибки
  {
    const c = await ctxOf(br, devices['iPhone 13']); await owner(c); const p = await c.newPage();
    const cdp = await c.newCDPSession(p); await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 150 * 1024, uploadThroughput: 75 * 1024 });
    const seen = new Set(); let stop = false;
    p.goto(B + '/admin/works').catch(() => {});
    (async () => { while (!stop) { seen.add(await state(p).catch(() => 'nav')); await wait(200); } })();
    const s = await settle(p, 'ok', 90000); stop = true;
    ok(s === 'ok' && !seen.has('check-failed') && !seen.has('failed') && !seen.has('boot-failed'), `медленная сеть — кабинет открылся без ложной ошибки (состояния: ${[...seen].join(', ')})`);
    await c.close();
  }

  // ---------- 4. Строка автора в сведениях о карте ----------
  let db = null;
  if (process.env.DB) {
    const { DatabaseSync } = require('node:sqlite'); db = new DatabaseSync(process.env.DB);
    db.prepare('UPDATE cards SET author = ? WHERE code = ?').run('Проверка Тридцать Девять', 'DC-0039');
    db.prepare('UPDATE cards SET author = ? WHERE code = ?').run('', 'DC-0038');
  }
  for (const [tag, opts] of [['iphone13', devices['iPhone 13']], ['desktop', VIEWS[2][1]]]) {
    const c = await ctxOf(br, opts); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const delay = { 'DC-0040': 1500, 'DC-0039': 200, 'DC-0038': 200 };
    await p.route(/\/api\/cards\/DC-00(38|39|40)\?/, async (r) => { const code = r.request().url().match(/DC-\d+/)[0]; await wait(delay[code] || 0); return r.continue().catch(() => {}); });
    await p.goto(B + '/library?card=DC-0040'); await p.waitForSelector('.viewer [data-info]');
    await p.locator('.viewer [data-info]:visible').first().click();
    const early = await p.locator('.viewer .sheet-list').innerText().catch(() => '');
    ok(/DC-0040/.test(early) && !/будет указан/.test(early), `${tag}: до ответа — без «будет указан» («${early.replace(/\s+/g, ' ')}»)`);
    await wait(2000);
    const late = await p.locator('.viewer .sheet-list').innerText();
    ok(/Ананда Майя/.test(late), `${tag}: после ответа — имя автора DC-0040`);
    if (db) {
      // быстрое переключение: ответ по DC-0040 приходит позже, чем открыт DC-0039 — имя прошлой карты не показывается
      delay['DC-0040'] = 2500;
      await p.goto(B + '/library?card=DC-0040'); await p.waitForSelector('.viewer [data-info]');
      await p.locator('.viewer [data-info]:visible').first().click(); await wait(150);
      await p.keyboard.press('ArrowLeft'); await wait(150);
      const mid = await p.locator('.viewer .sheet-list').innerText();
      await wait(3000);
      const fin = await p.locator('.viewer .sheet-list').innerText();
      ok(/DC-0039/.test(fin) && /Проверка Тридцать Девять/.test(fin) && !/Ананда Майя/.test(fin) && !/Ананда Майя/.test(mid),
        `${tag}: быстрое переключение 40 → 39 — у DC-0039 её автор, имени прошлой карты нет («${fin.replace(/\s+/g, ' ')}»)`);
      // автор действительно не указан — «будет указан» после загрузки
      await p.goto(B + '/library?card=DC-0038'); await p.waitForSelector('.viewer [data-info]');
      await p.locator('.viewer [data-info]:visible').first().click(); await wait(800);
      ok(/будет указан/.test(await p.locator('.viewer .sheet-list').innerText()), `${tag}: автор не указан — «будет указан» после загрузки`);
    }
    ok(!errs.length, `${tag}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  if (db) { db.prepare('UPDATE cards SET author = ? WHERE code = ?').run('Ананда Майя', 'DC-0039'); db.prepare('UPDATE cards SET author = ? WHERE code = ?').run('Ананда Майя', 'DC-0038'); db.close(); }

  // ---------- 5. Возвраты: открытка, завершённый обмен (образ, черновик открытки и «Сохранить как новую» — nav.js и postcard.js) ----------
  {
    const c = await ctxOf(br, devices['iPhone 13']); await login(c, 'load-pc@example.org', 'Открытка Проверка'); const p = await c.newPage();
    const id = 'pload' + Date.now().toString(36);
    const put = await c.request.put(B + '/api/me/postcards/' + id, { headers: H(B), data: { code: 'DC-0005', design: { text: 'Открытка для проверки возврата', layout: 'frame' } } });
    ok(put.ok(), `открытка создана (${put.status()})`);
    await p.goto(B + '/me/postcards'); await p.waitForSelector(`.pc-item[data-id="${id}"] .pc-thumb`);
    await p.click(`.pc-item[data-id="${id}"] .pc-thumb`); await p.waitForURL(/\/postcard\//);
    await p.waitForSelector('#backbar a.nav-ic:not([data-home])'); await p.locator('#backbar a.nav-ic:not([data-home])').click(); await p.waitForURL(/\/me\/postcards/);
    const back = await p.waitForSelector(`.pc-item[data-id="${id}"]`, { timeout: 10000 }).then(() => true, () => false);
    ok(/\/me\/postcards$/.test(new URL(p.url()).pathname) && back, `открытка → стрелка «Назад» → «Мои открытки» (${new URL(p.url()).pathname})`);
    await c.close();
  }
  {
    const [ca, cb] = [await ctxOf(br, VIEWS[2][1]), await ctxOf(br, devices['iPhone 13'])];
    await login(ca, 'load-x@example.org', 'Анна Проверка'); const pa = await ca.newPage(); const pb = await cb.newPage();
    let invite = null; pa.on('request', (r) => { if (/\/api\/exchanges$/.test(r.url()) && r.method() === 'POST') { try { invite = B + '/x/' + JSON.parse(r.postData()).inviteToken; } catch { /* */ } } });
    await pa.goto(B + '/play/DC-0006'); await pa.waitForSelector('#pf');
    await pa.fill('#pq', 'Что для тебя значит эта карта?'); await pa.fill('#pt', 'Ответ Анны');
    await pa.click('#pf [type=submit]'); await pa.waitForSelector('.send-pop'); await pa.click('.send-pop [data-k=copy]'); await pa.waitForURL(/\/x\//);
    await pb.goto(invite); await pb.waitForSelector('#xa'); await pb.fill('#xt', 'Ответ Бориса'); await pb.fill('#xn', 'Борис'); await pb.click('#xa [type=submit]'); await pb.waitForSelector('.x-result');
    await pa.goto(B + '/me/exchanges'); await pa.waitForSelector('.xch-open');
    await pa.locator('.xch-open').first().click(); await pa.waitForURL(/\/x\//); await pa.waitForSelector('.x-page');
    ok(/Ответ Бориса/.test(await pa.locator('main').innerText()), 'завершённый обмен открыт из «Моих обменов»');
    await pa.locator('#backbar a.nav-ic:not([data-home])').click(); await pa.waitForURL(/\/me\/exchanges/);
    const listed = await pa.waitForSelector('.xch-open', { timeout: 10000 }).then(() => true, () => false); // список грузится после перехода
    ok(/\/me\/exchanges$/.test(new URL(pa.url()).pathname) && listed, 'завершённый обмен → стрелка «Назад» → «Мои обмены»');
    await ca.close(); await cb.close();
  }

  await br.close();
  const f = res.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${res.length - f} PASS, ${f} FAIL`);
  process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
