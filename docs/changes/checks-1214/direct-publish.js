// Дополнение 13.12.2026, п.1: «Добавить иллюстрацию» — прямая публикация администратором. Запуск из корня репозитория:
// B=http://localhost:<порт> OUT=<папка>/ ADMIN_PASSWORD=<пароль владельца> NODE_PATH=/opt/node-tools/node_modules node docs/changes/checks-1214/direct-publish.js
// Сервер — локальный, своя пустая DATA_DIR. Картинки — генерирует sharp.
const path = require('path');
const { chromium, devices } = require('playwright');
const sharp = require(path.resolve('node_modules/sharp'));
const fs = require('fs');
const B = process.env.B || 'http://localhost:3701'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || '';
const H = { Origin: B, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const img = async (w, h, color, file) => { await sharp({ create: { width: w, height: h, channels: 3, background: color } }).jpeg().toFile(file); return file; };

async function cardsCount(req) { return (await (await req.get(B + '/api/cards')).json()).cards.length; }

async function run(br, mobile, tag, lng) {
  const en = lng === 'en';
  const c = await br.newContext({ ...(mobile ? devices['iPhone 13'] : { viewport: { width: 1363, height: 936 } }), locale: en ? 'en-US' : 'ru-RU' });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  ok((await c.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } })).ok(), `${tag}: вход владельца`);
  const att0 = await (await c.request.get(B + '/api/admin/attention')).json();
  const n0 = await cardsCount(c.request);
  await p.goto(B + '/admin/cards' + (en ? '?lang=en' : ''));
  const addLink = p.locator(`a[href$="/admin/cards/new"]`);
  ok(await addLink.count() === 1 && (await addLink.innerText()).includes(en ? 'Add an illustration' : 'Добавить иллюстрацию'), `${tag}: в «Карты и статистика» — «Добавить иллюстрацию»`);
  ok(!/→|›/.test(await addLink.innerText()), `${tag}: без декоративной стрелки в кнопке`);
  await addLink.click(); await p.waitForURL(/\/admin\/cards\/new/); await p.waitForSelector('#dp');
  ok(await p.locator('#backbar a, .backbar a').count() >= 1 || await p.locator('a[href$="/admin/cards"]').count() >= 1, `${tag}: есть возврат к «Картам и статистике»`);
  // 1) файл других пропорций → окно кадра → «Применить» → предпросмотр
  const wide = await img(1400, 1400, '#2a7', OUT + `dp-${tag}-square.jpg`);
  await p.focus('#dp-pick'); ok(await p.evaluate(() => document.activeElement && document.activeElement.id === 'dp-pick'), `${tag}: «Выбрать файл» доступна с клавиатуры`);
  await p.setInputFiles('#dp-file', wide);
  await p.waitForSelector('[data-apply]'); await p.click('[data-apply]');
  await p.waitForSelector('.dp-prev img');
  const ratio = await p.evaluate(() => { const i = document.querySelector('.dp-prev img'); return i.naturalWidth / i.naturalHeight; });
  ok(Math.abs(ratio - 7 / 12) < 0.02, `${tag}: предпросмотр — кадр 7 : 12 (${ratio.toFixed(3)})`);
  ok(await p.locator('#dp-recrop').count() === 1, `${tag}: «Изменить кадр» доступна`);
  // без автора — ошибка у формы, ничего не отправлено
  await p.click('#dp-go'); await p.waitForTimeout(150);
  ok((await p.locator('#dp-err').innerText()).length > 0 && await cardsCount(c.request) === n0, `${tag}: без автора — сообщение у формы, карта не создана`);
  await p.fill('#dp-author', `Автор ${tag}`); await p.selectOption('#dp-print', 'allowed');
  // 2) ошибка сети при первой попытке → «Повторить» → успех, одна карта
  let fail = true; let posts = 0;
  await p.route('**/api/admin/cards/direct', async (route) => { posts++; if (fail) { fail = false; await route.abort('failed'); } else await route.continue(); });
  await p.click('#dp-go');
  await p.waitForFunction(() => (document.querySelector('#dp-err') || {}).textContent);
  ok(await p.locator('.dp-prev img').count() === 1 && await p.inputValue('#dp-author') === `Автор ${tag}`, `${tag}: после ошибки файл, кадр и автор на месте`);
  const retryText = await p.locator('#dp-go').innerText();
  ok(/Повторить|again/i.test(retryText), `${tag}: кнопка предлагает повторить («${retryText.trim()}»)`);
  // двойное нажатие на «Повторить» — одна карта
  await p.locator('#dp-go').dblclick();
  await p.waitForSelector('.dp-done', { timeout: 30000 });
  await p.unroute('**/api/admin/cards/direct');
  const head = await p.locator('.dp-done h2').innerText();
  const code = (head.match(/DC-\d+/) || [])[0];
  ok(!!code, `${tag}: успех — «${head.trim()}»`);
  const href = await p.locator('#dp-open').getAttribute('href');
  ok(href && href.endsWith('/cards/' + code), `${tag}: ссылка на опубликованную карту (${href})`);
  ok(await cardsCount(c.request) === n0 + 1, `${tag}: в галерее ровно одна новая карта (запросов: ${posts})`);
  const att1 = await (await c.request.get(B + '/api/admin/attention')).json();
  ok(JSON.stringify(att0) === JSON.stringify(att1), `${tag}: в очередях («Требует внимания») ничего не прибавилось`);
  const q = await (await c.request.get(B + '/api/admin/works')).json().catch(() => null);
  ok(!q || !JSON.stringify(q).includes(code), `${tag}: работы с этой картой нет в списке «Работы»`);
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `${tag}: без горизонтальной прокрутки`);
  await p.screenshot({ path: OUT + `dp-${tag}-done.png`, fullPage: true });
  // 3) гость: после перезагрузки карта в галерее и на своей странице, с автором
  const g = await br.newContext({ ...(mobile ? devices['iPhone 13'] : { viewport: { width: 1363, height: 936 } }), locale: 'ru-RU' });
  const gp = await g.newPage(); const gerr = []; gp.on('pageerror', (e) => gerr.push(e.message));
  await gp.goto(B + '/library'); await gp.reload(); await gp.waitForSelector('img');
  const inGallery = await gp.evaluate(async (cd) => { for (let i = 0; i < 20; i++) { if ([...document.querySelectorAll('[data-code],a[href*="/cards/"],img')].some((e) => (e.dataset && e.dataset.code === cd) || (e.getAttribute('href') || '').includes(cd) || (e.getAttribute('alt') || '').includes(cd))) return true; window.scrollTo(0, document.body.scrollHeight); await new Promise((r) => setTimeout(r, 150)); } return false; }, code);
  const apiHas = (await (await g.request.get(B + '/api/cards')).json()).cards.some((x) => x.code === code);
  ok(apiHas, `${tag}: гость видит карту в списке галереи после перезагрузки${inGallery ? ' (и на экране)' : ''}`);
  await gp.goto(B + '/cards/' + code); await gp.waitForTimeout(600);
  ok((await gp.locator('main').innerText()).includes(`Автор ${tag}`), `${tag}: страница карты у гостя — с подписью автора`);
  ok(!gerr.length, `${tag}: у гостя без ошибок JS ${gerr.join('; ')}`);
  await g.close();
  // «Добавить ещё» — чистая форма
  await p.click('#dp-more'); await p.waitForSelector('#dp');
  ok(await p.locator('.dp-prev').count() === 0 && await p.inputValue('#dp-author') === '', `${tag}: «Добавить ещё иллюстрацию» — пустая форма`);
  ok(!errs.length, `${tag}: без ошибок JS ${errs.join('; ')}`);
  await c.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const br = await chromium.launch();
  await run(br, true, 'iphone', 'ru');
  await run(br, false, 'desktop', 'ru');
  await run(br, false, 'desktop-en', 'en');
  // не-админ: страница закрыта, запрос — отказ
  const m = await br.newContext(); const mp = await m.newPage();
  const r = await m.request.post(B + '/api/admin/cards/direct', { headers: { Origin: B }, multipart: { clientKey: 'guest-key-0001', author: 'x' } });
  ok(r.status() === 401, `гость: публикация запрещена (${r.status()})`);
  await mp.goto(B + '/admin/cards/new'); await mp.waitForTimeout(500);
  ok(await mp.locator('#dp').count() === 0, 'гость: формы нет');
  await m.close(); await br.close();
  const fails = res.filter((x) => x.startsWith('FAIL')).length;
  console.log(`\n${res.length - fails} PASS, ${fails} FAIL`);
  process.exit(fails ? 1 : 0);
})();
