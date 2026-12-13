// Проверка пп.3–5 пакета 12.12.2026 (c): мигание в выборе карт подборки, состав после «Готово» и повторного открытия,
// стрелка/домик в редакторе, «Начать встречу» из подборки и из своей встречи (живой и онлайн), участник входит по ссылке.
// Запуск: B=http://localhost:3193 DB=<DATA_DIR>/dcards.sqlite ADMIN=<пароль владельца> OUT=<папка> node collections-live.js
// Сервер — свой, с отдельной папкой данных; почта не подключена (код входа приходит в ответе).
const { chromium, devices } = require('playwright');
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const B = process.env.B || 'http://localhost:3193'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const db = new DatabaseSync(process.env.DB, { readOnly: true });
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); };
fs.mkdirSync(OUT + 'shots', { recursive: true });

async function call(method, url, body, cookie) {
  const headers = { Origin: B }; if (body) headers['Content-Type'] = 'application/json'; if (cookie) headers.Cookie = cookie;
  const r = await fetch(B + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { status: r.status, json: j, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function emailLogin(email, name) {
  const r1 = await call('POST', '/api/auth/request', { email });
  const r2 = await call('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, user: r2.json.user };
}
const asCookie = (c) => { const [name, ...v] = c.split('='); return { name, value: v.join('='), url: B }; };
const count = (sql, ...a) => db.prepare(sql).get(...a).n;

(async () => {
  const owner = (await call('POST', '/api/auth/owner', { password: process.env.ADMIN })).cookie;
  const fac = await emailLogin('check-fac@example.org', 'Фасилитатор Проверка');
  const other = await emailLogin('check-other@example.org', 'Другой');
  for (const u of [fac, other]) await call('POST', `/api/admin/users/${u.user.id}/roles`, { role: 'facilitator', grant: true }, owner);
  const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
  const mk = async (extra) => { const r = await call('POST', '/api/fac/meetings', { title: 'Живая проверка', country: 'Россия', city: 'Казань', venue: 'Кафе', language: 'ru', timezone: 'Europe/Moscow', capacity: 6, firstDate: `${day}T19:00`, ...extra }, fac.cookie);
    return { id: r.json.id, dateId: db.prepare('SELECT id FROM meeting_dates WHERE meeting_id = ? ORDER BY starts_at LIMIT 1').get(r.json.id).id }; };
  const br = await chromium.launch();
  for (const [name, opts] of [['m', { ...devices['iPhone 13'] }], ['d', { viewport: { width: 1363, height: 936 }, deviceScaleFactor: 1 }]]) {
    const c = await br.newContext({ ...opts, locale: 'ru-RU' }); await c.addCookies([asCookie(fac.cookie)]);
    const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const cid = (await call('POST', '/api/collections', { title: `Проверка ${name}` }, fac.cookie)).json.id;
    // ---- п.3: выбор карт без мигания
    await p.goto(B + `/facilitator/c/${cid}?lang=ru`); await p.waitForSelector('#ed');
    await p.click('[data-pick]'); await p.waitForSelector('.picker .pk-tile');
    await p.waitForTimeout(400);
    await p.evaluate(() => { const b = document.querySelector('.picker-body'); b.scrollTop = Math.min(260, b.scrollHeight); });
    const s0 = await p.evaluate(() => ({ body: document.querySelector('.picker-body').scrollTop, win: scrollY }));
    await p.evaluate(() => {
      window.__mut = { removed: 0, added: 0 }; window.__picker = document.querySelector('.picker');
      window.__mo = new MutationObserver((ms) => ms.forEach((m) => { m.removedNodes.forEach((n) => { if (n.nodeType === 1 && (n.matches('.cell, img, .tile, .picker-body, .cells') || n.querySelector('img'))) window.__mut.removed++; }); m.addedNodes.forEach((n) => { if (n.nodeType === 1 && (n.matches('.cell, img, .tile') || n.querySelector('img'))) window.__mut.added++; }); }));
      window.__mo.observe(document.querySelector('.picker-wrap'), { childList: true, subtree: true });
    });
    // карты, целиком видимые в прокрученном списке (иначе Playwright сам докрутит до карты перед нажатием)
    const tiles = await p.evaluate(() => { const r = document.querySelector('.picker-body').getBoundingClientRect();
      return [...document.querySelectorAll('.pk-tile')].filter((t) => { const q = t.getBoundingClientRect(); return q.top >= r.top && q.bottom <= r.bottom && q.top >= 0 && q.bottom <= innerHeight; }).map((x) => x.dataset.toggle); });
    const pick = tiles.slice(0, 6); // несколько подряд
    ok(pick.length >= 2, `${name}: видимых карт для проверки: ${pick.length}`);
    for (const code of pick) await p.click(`.pk-tile[data-toggle="${code}"]`);
    await p.click(`.pk-tile[data-toggle="${pick[1]}"]`); // снять одну
    const want = pick.filter((x) => x !== pick[1]);
    const after = await p.evaluate(() => ({ body: document.querySelector('.picker-body').scrollTop, win: scrollY, same: window.__picker === document.querySelector('.picker'), mut: window.__mut,
      pressed: [...document.querySelectorAll('.pk-tile[aria-pressed="true"]')].map((b) => b.dataset.toggle), inCells: [...document.querySelectorAll('.cell.in .pk-tile')].map((b) => b.dataset.toggle),
      checks: document.querySelectorAll('.cell.in .tile-check').length, count: document.querySelector('#pk-count').textContent }));
    ok(after.same && after.mut.removed === 0 && after.mut.added === 0, `${name}: ${pick.length + 1} нажатий подряд (с одним снятием) — узлы списка не заменялись (${JSON.stringify(after.mut)})`);
    ok(after.body === s0.body && after.win === s0.win, `${name}: прокрутка на месте (${s0.body}→${after.body}, окно ${s0.win}→${after.win})`);
    ok(JSON.stringify(after.pressed.sort()) === JSON.stringify([...want].sort()) && JSON.stringify(after.inCells.sort()) === JSON.stringify([...want].sort()) && after.checks === want.length,
      `${name}: отметки на картах — aria-pressed, класс и галочка совпадают (${after.pressed.length})`);
    ok(after.count.includes(`Выбрано ${want.length}`), `${name}: счётчик «${after.count}»`);
    await p.screenshot({ path: OUT + `shots/${name}-picker.png` });
    await p.click('[data-done]'); await p.waitForSelector('.picker-wrap', { state: 'detached' });
    await p.waitForTimeout(300);
    const saved = (await call('GET', `/api/collections/${cid}`, null, fac.cookie)).json;
    const savedCodes = (saved.cards || saved.codes || []).map((x) => (typeof x === 'string' ? x : x.code));
    ok(JSON.stringify([...savedCodes].sort()) === JSON.stringify([...want].sort()), `${name}: сохранённый состав = выбранному (${savedCodes.join(',')})`);
    // повторное открытие
    await p.click('[data-pick]'); await p.waitForSelector('.picker .pk-tile');
    const re = await p.$$eval('.pk-tile[aria-pressed="true"]', (b) => b.map((x) => x.dataset.toggle));
    ok(JSON.stringify(re.sort()) === JSON.stringify([...want].sort()), `${name}: повторное открытие — отмечены те же ${re.length}`);
    await p.click('[data-cancel]');
    await p.reload(); await p.waitForSelector('#ed'); await p.click('[data-pick]'); await p.waitForSelector('.picker .pk-tile');
    const re2 = await p.$$eval('.pk-tile[aria-pressed="true"]', (b) => b.map((x) => x.dataset.toggle));
    ok(JSON.stringify(re2.sort()) === JSON.stringify([...want].sort()), `${name}: после перезагрузки — тот же состав`);
    await p.click('[data-cancel]');
    // ---- п.4: в редакторе — стрелка и домик, без «← К подборкам» (и после перерисовки)
    const nav = await p.evaluate(() => ({ own: [...document.querySelectorAll('main a')].filter((a) => a.textContent.trim().startsWith('←')).map((a) => a.textContent.trim()),
      home: !!document.querySelector('#backbar [data-home]'), back: (document.querySelector('#backbar [data-back], #backbar [data-local]') || {}).getAttribute?.('href') || '',
      label: (document.querySelector('#backbar [data-back], #backbar [data-local]') || {}).getAttribute?.('aria-label') || '' }));
    ok(!nav.own.length && nav.home && nav.back.endsWith('/facilitator/collections'), `${name}: редактор — стрелка → «${nav.label}» (${nav.back}) и домик, своих «←» нет (${nav.own.join('|')})`);
    await p.screenshot({ path: OUT + `shots/${name}-editor.png` });
    // ---- п.5 Б: из подборки
    const m0 = count('SELECT COUNT(*) AS n FROM meetings');
    await p.goto(B + '/facilitator/collections'); await p.waitForSelector(`[data-live="${cid}"]`);
    ok((await p.textContent(`[data-live="${cid}"]`)).trim() === 'Начать встречу', `${name}: кнопка в «Подборках» — «Начать встречу»`);
    ok(!(await p.locator('text=Начать встречу по телефонам').count()), `${name}: прежней подписи нет`);
    await p.click(`[data-live="${cid}"]`); await p.waitForURL(/\/facilitator\/live\/\d+/); await p.waitForSelector('.live-panel');
    const sid = Number(p.url().match(/live\/(\d+)/)[1]);
    const lobby = await p.evaluate(() => ({ h1: document.querySelector('.live-panel h1').textContent, qr: !!document.querySelector('.live-panel img[src*="qr"]'), eb: document.querySelector('.live-panel .eyebrow').textContent }));
    ok(/Сбор группы/.test(lobby.h1) && lobby.qr, `${name}: после «Начать встречу» — «Сбор группы» с QR (${lobby.eyebrow || lobby.eb})`);
    const r1 = db.prepare('SELECT launch_via, meeting_id, format, collection_id FROM live_sessions WHERE id = ?').get(sid);
    ok(r1.launch_via === 'from_collection' && r1.meeting_id === null && r1.format === null && r1.collection_id === cid && count('SELECT COUNT(*) AS n FROM meetings') === m0,
      `${name}: из подборки — запись from_collection, формат NULL, публичных встреч не прибавилось (${JSON.stringify(r1)})`);
    // участник по ссылке во втором контексте
    const slug = db.prepare('SELECT slug FROM collections WHERE id = ?').get(cid).slug;
    const pc = await br.newContext({ ...devices['iPhone 13'], locale: 'ru-RU' }); const pp = await pc.newPage();
    await pp.goto(B + '/s/' + slug); await pp.waitForSelector('#jn'); await pp.fill('#jn', 'Участник'); await pp.click('#jf button[type=submit]');
    await pp.waitForFunction(() => !document.querySelector('#jn'), null, { timeout: 8000 }).catch(() => {});
    await p.waitForFunction(() => /В группе: 1/.test(document.querySelector('.live-panel').textContent), null, { timeout: 10000 }).then(() => ok(true, `${name}: участник вошёл по ссылке — на пульте «В группе: 1»`), () => ok(false, `${name}: участник не появился на пульте`));
    ok(count('SELECT COUNT(*) AS n FROM live_members WHERE session_id = ? AND is_facilitator = 0', sid) === 1, `${name}: подключение записано в live_members`);
    await pc.close();
    await p.screenshot({ path: OUT + `shots/${name}-lobby-collection.png` });
    await call('POST', `/api/fac/live/${sid}/end`, {}, fac.cookie);
    // ---- п.5 А: из своей встречи — живая и онлайн
    for (const [fmt, extra] of [['live', { title: `Живая ${name}` }], ['online', { mode: 'online', platform: 'Zoom', joinInfo: 'https://zoom.example.org/j/1', title: `Онлайн ${name}` }]]) {
      const mt = await mk(extra);
      await p.goto(B + '/m/' + mt.dateId); await p.waitForSelector('#mlaunch [data-launch]');
      await p.click('#mlaunch [data-launch]'); await p.waitForSelector(`#mlaunch [data-col="${cid}"]`);
      await p.screenshot({ path: OUT + `shots/${name}-meeting-pick-${fmt}.png` });
      await p.click(`#mlaunch [data-col="${cid}"]`); await p.waitForURL(/\/facilitator\/live\/\d+/); await p.waitForSelector('.live-panel');
      const s2 = Number(p.url().match(/live\/(\d+)/)[1]);
      const eb = await p.textContent('.live-panel .eyebrow'); const h1 = await p.textContent('.live-panel h1');
      const r2 = db.prepare('SELECT launch_via, meeting_id, meeting_date_id, format, collection_id FROM live_sessions WHERE id = ?').get(s2);
      ok(r2.launch_via === 'from_meeting' && r2.meeting_id === mt.id && r2.meeting_date_id === mt.dateId && r2.format === fmt && r2.collection_id === cid, `${name}/${fmt}: запись запуска ${JSON.stringify(r2)}`);
      ok(eb.includes(extra.title) && /Сбор группы/.test(h1), `${name}/${fmt}: пульт этой встречи — «${eb.trim()}», «${h1.trim()}»`);
      await call('POST', `/api/fac/live/${s2}/end`, {}, fac.cookie);
      // чужой фасилитатор и гость кнопки не видят
      const oc = await br.newContext({ ...opts, locale: 'ru-RU' }); await oc.addCookies([asCookie(other.cookie)]); const op = await oc.newPage();
      await op.goto(B + '/m/' + mt.dateId); await op.waitForSelector('#reg'); ok(!(await op.locator('#mlaunch').count()), `${name}/${fmt}: другой фасилитатор кнопки не видит`);
      const gc = await br.newContext({ ...opts, locale: 'ru-RU' }); const gp = await gc.newPage();
      await gp.goto(B + '/m/' + mt.dateId); await gp.waitForSelector('#reg'); ok(!(await gp.locator('#mlaunch').count()), `${name}/${fmt}: гость кнопки не видит`);
      await oc.close(); await gc.close();
    }
    ok(!errs.length, `${name}: без ошибок страницы ${errs.join(' | ')}`);
    await c.close();
  }
  await br.close();
  console.log(res.join('\n')); console.log(`\n${res.filter((x) => x.startsWith('PASS')).length} PASS, ${res.filter((x) => x.startsWith('FAIL')).length} FAIL`);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
