// Дополнение 13.12.2026, п.4: объявления проекта. Администратор публикует короткое (только заголовок) и длинное (абзацы);
// двойное нажатие и сбой сети не дают дублей; участник видит счётчик и записи в колокольчике, переходит к более ранней записи,
// второе читает через вход «Объявления» общего чата; лента сама не отмечает прочитанным; записи остаются в истории; EN.
// Запуск: B=http://localhost:39xx ADMIN_PASSWORD=<пароль владельца> OUT=/папка/ node announcements.js
// Сервер — локальный, своя DATA_DIR (без SMTP_URL: код входа — в ответе). Почты — *@example.org.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3941'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || '';
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function emailLogin(c, email, name) {
  const a = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
  const v = await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: a.demoCode, name } });
  return v.ok();
}
const annCount = async (c) => (await (await c.request.get(B + '/api/admin/announcements')).json()).items.length;

const RUN = Date.now().toString(36); // свои заголовки и почты на каждый прогон
async function run(br, mobile, tag0) {
  const tag = `${tag0}-${RUN}`;
  const dev = mobile ? devices['iPhone 13'] : { viewport: { width: 1363, height: 936 } };
  // участник регистрируется до публикации
  const uc = await br.newContext({ ...dev, locale: 'ru-RU' }); const up = await uc.newPage(); const uerr = []; up.on('pageerror', (e) => uerr.push(e.message));
  ok(await emailLogin(uc, `ann-${tag}@example.org`, `Участник ${tag}`), `${tag}: участник вошёл`);

  const ac = await br.newContext({ ...dev, locale: 'ru-RU' }); const ap = await ac.newPage(); const aerr = []; ap.on('pageerror', (e) => aerr.push(e.message));
  ok((await ac.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } })).ok(), `${tag}: вход владельца`);
  await ap.goto(B + '/admin/announcements'); await ap.waitForSelector('#annf');
  ok(await ap.locator('.adm-subs.open a[aria-current="page"][href$="/admin/announcements"]').count() === 1, `${tag}: «Объявления» — подпункт группы «Общение»`);
  // пустой заголовок — ошибка у формы, ничего не создано
  const n0 = await annCount(ac);
  await ap.click('#ann-go');
  ok(/заголовок/i.test(await ap.locator('#ann-err').innerText()) && await annCount(ac) === n0, `${tag}: без заголовка — ошибка у формы, записи нет`);
  // короткое — двойное нажатие
  const shortT = `Встреча в субботу ${tag}`;
  await ap.fill('#annf [name=title]', shortT);
  await ap.locator('#ann-go').dblclick();
  await ap.waitForSelector('.ann-done');
  ok(await annCount(ac) === n0 + 1, `${tag}: двойное нажатие — одна запись`);
  ok((await ap.locator('.ann-done').innerText()).includes(shortT), `${tag}: итог «Опубликовано» на экране`);
  ok(await ap.locator('#annf [name=title]').inputValue() === '', `${tag}: форма очищена после публикации`);
  // длинное — первый ответ теряется (сервер успел записать), повтор — тот же ключ
  const longT = `Новая печатная колода ${tag}`;
  const longB = 'Первый абзац объявления: что произошло и зачем.\nВторая строка первого абзаца.\n\nВторой абзац <b>не разметка</b> — текст как есть.\n\nТретий абзац.';
  await ap.fill('#annf [name=title]', longT); await ap.fill('#annf [name=body]', longB);
  let dropped = false;
  await ap.route('**/api/admin/announcements', async (route) => {
    if (route.request().method() === 'POST' && !dropped) { dropped = true; await route.fetch(); return route.abort('failed'); }
    return route.continue();
  });
  await ap.click('#ann-go');
  await ap.waitForFunction(() => /ещё раз|again/.test(document.querySelector('#ann-err').textContent));
  ok(await ap.locator('#annf [name=title]').inputValue() === longT && (await ap.locator('#annf [name=body]').inputValue()).includes('Третий абзац'), `${tag}: сбой сети — текст в форме сохранён`);
  ok(await ap.locator('.ann-done').count() === 0, `${tag}: после сбоя прежний итог «Опубликовано» не показан`);
  await ap.click('#ann-go'); await ap.locator('.ann-done', { hasText: longT }).waitFor();
  ok(await annCount(ac) === n0 + 2, `${tag}: повтор после сбоя — без дубля (${await annCount(ac) - n0} новых)`);
  { const li = await ap.locator('.ann-adm .item').count(); ok(li === n0 + 2, `${tag}: в списке опубликованных — обе (${li} из ${n0 + 2})`); }
  await ap.screenshot({ path: OUT + `ann-admin-${tag}.png`, fullPage: true });
  ok(await noHScroll(ap), `${tag}: админка без горизонтальной прокрутки`);
  ok(aerr.length === 0, `${tag}: админка без ошибок JS ${aerr.join(' | ')}`);
  const items = (await (await ac.request.get(B + '/api/admin/announcements')).json()).items;
  const shortId = items.find((x) => x.title === shortT).id; const longId = items.find((x) => x.title === longT).id;

  // участник: колокольчик
  await up.goto(B + '/'); await up.waitForSelector('#bell');
  await up.evaluate(() => window.dcRefreshBell && window.dcRefreshBell(true));
  await up.waitForFunction(() => { const d = document.querySelector('#bell .bell-dot'); return d && !d.hidden; });
  ok((await up.locator('#bell .bell-dot').innerText()).trim() === '2', `${tag}: счётчик колокольчика 2`);
  await up.goto(B + '/bell'); await up.waitForSelector('.bell-list');
  const rows = up.locator('.bell-item.unread', { hasText: tag });
  ok(await rows.count() === 2, `${tag}: в колокольчике два непрочитанных объявления`);
  const shortRow = up.locator('.bell-item', { hasText: shortT });
  ok((await shortRow.innerText()).includes('Объявление проекта') && await shortRow.locator('time').count() === 1, `${tag}: в уведомлении заголовок, подпись и дата`);
  await up.screenshot({ path: OUT + `ann-bell-${tag}.png`, fullPage: true });
  // переход к более ранней записи
  await shortRow.click();
  await up.waitForURL(new RegExp(`/team/general/announcements/${shortId}$`)); await up.waitForSelector('.ann-one h1');
  ok((await up.locator('.ann-one h1').innerText()).trim() === shortT, `${tag}: открыта именно более ранняя запись`);
  await up.waitForFunction(() => { const d = document.querySelector('#bell .bell-dot'); return d && d.textContent.trim() === '1'; }, null, { timeout: 8000 }).catch(() => {});
  ok((await up.locator('#bell .bell-dot').innerText()).trim() === '1', `${tag}: счётчик уменьшился до 1`);
  // второе — через общий чат: вход «Объявления»
  await up.goto(B + '/team/general'); await up.waitForSelector('.ann-entry');
  await up.waitForFunction(() => { const b = document.querySelector('[data-ann-unread]'); return b && !b.hidden; });
  ok((await up.locator('[data-ann-unread]').innerText()).trim() === '1', `${tag}: у входа «Объявления» — 1 новое`);
  await up.screenshot({ path: OUT + `ann-chat-${tag}.png` });
  await up.click('.ann-entry'); await up.waitForURL(/\/team\/general\/announcements$/); await up.waitForSelector('.ann-list');
  const order = await up.locator('.ann-link b').allInnerTexts();
  ok(order.indexOf(longT) < order.indexOf(shortT), `${tag}: лента от новых к старым`);
  ok(await up.locator('.ann-item.unread', { hasText: longT }).count() === 1, `${tag}: в ленте длинное отмечено новым`);
  ok(await up.locator('.ann-item', { hasText: longT }).locator('.ann-body p').count() === 3, `${tag}: длинное — три абзаца в ленте`);
  // лента сама не отмечает
  await up.reload(); await up.waitForSelector('.ann-list');
  ok(await up.locator('.ann-item.unread', { hasText: longT }).count() === 1, `${tag}: после повторного открытия ленты — всё ещё новое`);
  await up.screenshot({ path: OUT + `ann-feed-${tag}.png`, fullPage: true });
  await up.locator('.ann-link', { hasText: longT }).click();
  await up.waitForURL(new RegExp(`/team/general/announcements/${longId}$`)); await up.waitForSelector('.ann-one .ann-body');
  ok(await up.locator('.ann-one .ann-body p').count() === 3 && await up.locator('.ann-one .ann-body b').count() === 0 && (await up.locator('.ann-one .ann-body').innerText()).includes('<b>не разметка</b>'), `${tag}: текст выведен как текст (без разметки), три абзаца`);
  await up.screenshot({ path: OUT + `ann-post-${tag}.png`, fullPage: true });
  ok(await noHScroll(up), `${tag}: запись без горизонтальной прокрутки`);
  // стрелка «назад» без истории ведёт в ленту; в колокольчике — прочитано
  await up.goto(B + '/bell'); await up.waitForSelector('.bell-list');
  ok(await up.locator('.bell-item.unread', { hasText: tag }).count() === 0, `${tag}: в колокольчике оба прочитаны (длинное — через чат)`);
  await up.waitForFunction(() => { const d = document.querySelector('#bell .bell-dot'); return d && d.hidden; }, null, { timeout: 8000 }).catch(() => {});
  ok(await up.locator('#bell .bell-dot').isHidden(), `${tag}: счётчик колокольчика пуст`);
  // история: после перезагрузки обе записи на месте
  await up.goto(B + '/team/general/announcements'); await up.waitForSelector('.ann-list');
  const after = await up.locator('.ann-link b').allInnerTexts();
  ok(after.includes(shortT) && after.includes(longT) && await up.locator('.ann-item.unread').count() === 0, `${tag}: записи остаются в истории, прочитаны`);
  // прямая ссылка в новой вкладке: стрелка «назад» ведёт в ленту
  const p2 = await uc.newPage(); await p2.goto(B + `/team/general/announcements/${shortId}`); await p2.waitForSelector('.ann-one h1');
  const back = p2.locator('#backbar [data-local], #backbar [data-back]');
  ok(await back.count() === 1, `${tag}: на записи есть стрелка «назад»`);
  await back.click(); await p2.waitForURL(/\/team\/general\/announcements$/);
  ok(true, `${tag}: «назад» с прямой ссылки — в ленту объявлений`);
  await p2.close();
  // EN
  await up.goto(B + '/team/general/announcements?lang=en'); await up.waitForSelector('.ann-list');
  ok((await up.locator('h1').first().innerText()).trim() === 'Announcements', `${tag}: EN — заголовок ленты`);
  await up.goto(B + '/bell'); await up.waitForSelector('.bell-list');
  ok((await up.locator('.bell-item', { hasText: shortT }).innerText()).includes('Project announcement'), `${tag}: EN — подпись уведомления`);
  await up.goto(B + '/team/general'); await up.waitForSelector('.ann-entry');
  ok((await up.locator('.ann-entry b').innerText()).trim() === 'Announcements', `${tag}: EN — вход в общем чате`);
  ok(uerr.length === 0, `${tag}: у участника без ошибок JS ${uerr.join(' | ')}`);
  // гость: лента — вход
  const gc = await br.newContext({ ...dev, locale: 'ru-RU' }); const gp = await gc.newPage();
  await gp.goto(B + `/team/general/announcements/${shortId}`); await gp.waitForTimeout(800);
  ok(!(await gp.content()).includes(shortT), `${tag}: гость текста объявления не видит (нужен вход)`);
  await gc.close(); await uc.close(); await ac.close();
}

(async () => {
  const br = await chromium.launch();
  try { await run(br, true, 'iphone'); await run(br, false, 'desktop'); }
  catch (e) { ok(false, 'исключение: ' + e.message.split('\n')[0]); }
  await br.close();
  const fails = res.filter((r) => r.startsWith('FAIL')).length;
  console.log(`\n${res.length - fails} PASS, ${fails} FAIL`);
  process.exit(fails ? 1 : 0);
})();
