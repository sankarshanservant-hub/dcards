// Пакет 12.12.2026 (третий), п. 2 и 4: нет всплывающих сообщений, которые исчезают сами; нет текстовых кнопок «Назад»,
// которые повторяют стандартную стрелку и домик.
// Сервер — локальный, своя DATA_DIR, ADMIN_PASSWORD; почта не подключена (код входа приходит в ответе).
// Запуск из корня репозитория: B=http://localhost:<порт> OUT=<папка>/ ADMIN_PASSWORD=… node docs/changes/checks-1212c/toasts-nav.js
const path = require('path');
const { chromium, devices } = require('playwright');
const sharp = require(path.resolve('node_modules/sharp'));
const config = require(path.resolve('server/config'));
const B = process.env.B || 'http://localhost:3192'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD;
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const H = { Origin: B, 'Content-Type': 'application/json' };
const stamp = Date.now().toString(36);

async function login(c, email, name) {
  const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
  return (await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name } })).json();
}
async function readCriteria(c) {
  const { sections } = await (await c.request.get(B + '/api/author/criteria')).json();
  for (const s of sections) await c.request.put(B + '/api/author/criteria/' + s.key, { headers: H, data: { read: true } });
}
async function submit(c, color) {
  const buf = await sharp({ create: { width: 1050, height: 1800, channels: 3, background: color } }).png().toBuffer();
  const r = await c.request.post(B + '/api/artist/works', { headers: { Origin: B }, multipart: { termsAccepted: 'true', termsVersion: config.termsVersion, images: { name: 'a.png', mimeType: 'image/png', buffer: buf } } });
  return (await r.json()).ids[0];
}
// Всплывающее сообщение: элемент, который появился поверх страницы (position: fixed) с текстом и затем исчез сам.
const POP_SPY = () => {
  window.__popNodes = [];
  // всплыло поверх страницы и исчезло само (постоянные плавающие кнопки, например «?», не считаются)
  Object.defineProperty(window, '__pops', { get: () => { const live = new Set(window.__popNodes.filter((n) => n.isConnected).map((n) => n.textContent.trim())); return window.__popNodes.filter((n) => !n.isConnected && !live.has(n.textContent.trim())).map((n) => n.textContent.trim().slice(0, 80)); } });
  const go = () => new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.textContent.trim() && getComputedStyle(n).position === 'fixed' && !n.closest('#backbar, .viewer, .panel, dialog')) window.__popNodes.push(n); })
    .observe(document.documentElement, { childList: true, subtree: true });
  if (document.documentElement) go(); else document.addEventListener('readystatechange', go, { once: true });
};

(async () => {
  const br = await chromium.launch();
  const own = await br.newContext();
  ok((await own.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } })).status() === 200, 'вход владельца');
  const artC = await br.newContext(); const art = await login(artC, `art-${stamp}@example.org`, 'Автор проверки');
  const curC0 = await br.newContext(); const cur = await login(curC0, `cur-${stamp}@example.org`, 'Куратор проверки');
  await own.request.post(B + `/api/admin/users/${cur.user.id}/roles`, { headers: H, data: { role: 'curator', grant: true } });
  await readCriteria(artC);

  for (const [name, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    // --- куратор: «вернуть» и «отклонить» ---
    const c = await br.newContext({ ...opts, locale: 'ru-RU' }); await login(c, `cur-${stamp}@example.org`);
    const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); await p.addInitScript(POP_SPY);
    const a = await br.newContext({ ...opts, locale: 'ru-RU' }); await login(a, `art-${stamp}@example.org`);
    const pa = await a.newPage(); pa.on('pageerror', (e) => errs.push(e.message));
    for (const [action, label, status] of [['return', 'вернуть', 'Возвращена на доработку'], ['reject', 'отклонить', 'Отклонена']]) {
      const id = await submit(artC, action === 'return' ? '#a55' : '#55a');
      await p.goto(B + '/curator/works/' + id); await p.waitForSelector('#df');
      ok(await p.locator('#toast, .toast').count() === 0, `${name}/${label}: на странице нет места для всплывающих сообщений (#toast)`);
      ok(await p.locator('#backbar .nav-ic[data-home]').count() === 1 && await p.locator('#backbar .nav-ic:not([data-home])').count() === 1, `${name}/${label}: вверху домик и стрелка «Назад»`);
      ok(!(await p.locator('main').innerText()).includes('← К работам'), `${name}/${label}: нет текстовой «← К работам»`);
      await p.locator(`#df label:has(input[name=action][value=${action}])`).click();
      await p.locator('#df label.rs-n[for=reason-1]').click();
      await p.fill('#df textarea[name=comment]', `Комментарий ${label} ${name}`);
      await p.click('#dsubmit');
      await p.waitForSelector('#decided');
      await p.waitForTimeout(3600); // дольше, чем жило прежнее всплывающее сообщение (2,8 с)
      const pops = await p.evaluate(() => window.__pops);
      ok(pops.length === 0, `${name}/${label}: всплывающих сообщений нет ${pops.join(' | ')}`);
      const main = await p.locator('main').innerText();
      ok(main.includes(status) && /Решение отправлено автору/.test(main) && await p.locator('#decided').isVisible(), `${name}/${label}: статус «${status}» и «Решение отправлено автору» видны на странице и не исчезают`);
      ok(main.includes(`Комментарий ${label} ${name}`), `${name}/${label}: решение с комментарием — в истории`);
      await p.screenshot({ path: `${OUT}${name}-curator-${action}.png` });
      await pa.goto(B + '/artist/works/' + id); await pa.waitForSelector('main h1');
      const am = await pa.locator('main').innerText();
      ok(am.includes(status) && am.includes(`Комментарий ${label} ${name}`), `${name}/${label}: автор видит статус «${status}» и причину`);
      await pa.screenshot({ path: `${OUT}${name}-author-${action}.png` });
    }
    // --- ошибка — строкой у формы, не исчезает ---
    const id3 = await submit(artC, '#5a5');
    await p.goto(B + '/curator/works/' + id3); await p.waitForSelector('#df');
    await p.route('**/decide', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"server"}' }));
    await p.locator('#df label:has(input[name=action][value=reject])').click();
    await p.locator('#df label.rs-n[for=reason-1]').click();
    await p.click('#dsubmit'); await p.waitForTimeout(3600);
    ok((await p.locator('#err').innerText()).length > 0 && await p.locator('#err').isVisible(), `${name}: ошибка решения — у формы и не исчезает`);
    await p.unroute('**/decide');
    // --- «Ссылка скопирована» и подобное — строкой рядом с кнопкой ---
    await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B }).catch(() => {});
    const pv = await c.newPage(); pv.on('pageerror', (e) => errs.push(e.message)); await pv.addInitScript(POP_SPY);
    await pv.goto(B + '/feedback'); await pv.waitForSelector('main h1');
    // строка ставится и на перерисованном экране (сообщение прямо перед перерисовкой)
    const kept = await pv.evaluate(async () => {
      const u = await import('/js/util.js'); const btn = document.querySelector('main a, main button');
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      u.actNote('Проверка строки'); await new Promise((r) => requestAnimationFrame(() => r()));
      const m = document.querySelector('main .page, main .wrap'); m.innerHTML = m.innerHTML; // перерисовка
      await new Promise((r) => setTimeout(r, 3500));
      const n = document.querySelector('.act-note'); return n && n.isConnected && n.textContent;
    });
    ok(kept === 'Проверка строки', `${name}: строка-сообщение остаётся после перерисовки и через 3,5 с (${kept})`);
    ok((await pv.evaluate(() => window.__pops)).length === 0, `${name}: строка-сообщение не всплывает поверх страницы`);
    ok(!errs.length, `${name}: без ошибок JS ${errs.join('; ')}`);
    await c.close(); await a.close();
  }

  // --- п. 4: текстовые «Назад» / «← …» / «К …», повторяющие стрелку, — по страницам ---
  // Строки списков (.list > a.item, например «Кабинет автора» на /me) ведут вперёд; с 13.12 в них нет «→», поэтому их исключаем.
  const work = await submit(artC, '#777');
  const BACKY = /^(←|Назад$|Назад к|Вернуться|К работам$|К подборкам$|К встречам$|К руководству$|К играм$|К чатам$|Кабинет [а-я]+$)/;
  const routes = ['/me', '/me/collections', '/me/exchanges', '/me/notifications', '/me/postcards', '/me/images', '/me/messages',
    '/artist', '/artist/guide', '/artist/guide/criteria', '/artist/criteria', '/artist/submit', '/artist/works/' + work,
    '/curator', '/curator/works/' + work, '/curator/stories', '/library', '/meetings', '/games', '/group', '/group/solo', '/chats',
    '/team/general', '/stories', '/feedback', '/feedback/new', '/workshops', '/facilitator/about', '/facilitator/apply', '/curator/apply'];
  const ownerRoutes = ['/admin', '/admin/users', '/admin/works', '/admin/feedback', '/admin/messages', '/admin/meetings', '/admin/cards', '/admin/reviews',
    '/facilitator', '/facilitator/meetings', '/facilitator/changes', '/facilitator/with-app', '/print'];
  const { cards } = await (await own.request.get(B + '/api/cards')).json(); routes.push('/cards/' + cards[0].code, '/stories/' + cards[0].code);
  for (const [name, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    for (const [who, mk] of [['author', async (c) => login(c, `art-${stamp}@example.org`)], ['curator', async (c) => login(c, `cur-${stamp}@example.org`)], ['owner', async (c) => c.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } })]]) {
      const c = await br.newContext({ ...opts, locale: 'ru-RU' }); await mk(c); const p = await c.newPage();
      const found = []; let noBar = [];
      for (const r of who === 'owner' ? [...routes, ...ownerRoutes] : routes) {
        await p.goto(B + r); await p.waitForTimeout(700);
        const t = await p.evaluate((src) => { const re = new RegExp(src); return [...document.querySelectorAll('main a, main button')].filter((x) => x.getClientRects().length && !x.closest('[hidden], .viewer, dialog, .at-pop, .lp-acts, .st-pop') && !x.matches('.list > a.item')).map((x) => x.textContent.trim()).filter((s) => re.test(s)); }, BACKY.source);
        if (t.length) found.push(`${r}: ${t.join(' / ')}`);
        if (!(await p.locator('#backbar .nav-ic, .sb-nav .nav-ic').count())) noBar.push(r); // мастер подачи — своя строка «домик / шаг назад»
      }
      ok(!found.length, `${name}/${who}: текстовых «Назад», повторяющих стрелку, нет ${found.join(' ; ')}`);
      ok(!noBar.length, `${name}/${who}: стрелка/домик вверху на всех проверенных страницах ${noBar.join(', ')}`);
      await c.close();
    }
  }
  await br.close();
  console.log(res.join('\n')); console.log(`\n${res.filter((x) => x.startsWith('PASS')).length}/${res.length} PASS`);
  process.exit(res.some((x) => x.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
