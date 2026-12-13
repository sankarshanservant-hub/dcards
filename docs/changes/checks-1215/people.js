// Проверка «Участники» (15.12.2026): строки с именем, email и ролями; раскрытие; роли с подтверждением; передача карт;
// в строках нет переключателя «Печатные колоды»; «Удалить аккаунт» внизу карточки; окно с именем и последствиями из предпросмотра;
// удаление специально созданной тестовой записи с работой и сообщениями; служебная запись владельца — подпись, нет кнопки,
// прямой запрос отклонён; английский; без ошибок страницы; без горизонтальной прокрутки. Только адреса example.org.
// Свой сервер: DATA_DIR=<пустая папка> PORT=41xx ADMIN_PASSWORD=local-check-pass node server/index.js
// Запуск: B=http://127.0.0.1:41xx DB=<папка>/dcards.sqlite OUT=<папка снимков> ADMIN_PASSWORD=local-check-pass \
//   NODE_PATH=/opt/node-tools/node_modules node docs/changes/checks-1215/people.js
const { chromium, devices } = require('playwright');
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const BASE = process.env.B || 'http://127.0.0.1:4195';
const OUT = process.env.OUT || require('os').tmpdir();
const DB = process.env.DB || (process.env.DATA_DIR && path.join(process.env.DATA_DIR, 'dcards.sqlite'));
const PASS = process.env.ADMIN_PASSWORD || 'local-check-pass';
const results = []; const ok = (name, cond, extra = '') => { results.push(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra && !cond ? ' — ' + extra : ''}`); };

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
async function submitWork(u) {
  const { sections } = (await req('GET', '/api/author/criteria')).json;
  for (const s of sections) await req('PUT', '/api/author/criteria/' + s.key, { read: true }, u.cookie);
  const { termsVersion } = (await req('GET', '/api/config')).json;
  const png = await require('sharp')({ create: { width: 1050, height: 1800, channels: 3, background: '#6a6' } }).png().toBuffer();
  const f = new FormData(); f.append('termsAccepted', 'true'); if (termsVersion) f.append('termsVersion', termsVersion);
  f.append('images', new Blob([png], { type: 'image/png' }), 'a.png');
  return req('POST', '/api/artist/works', null, u.cookie, f);
}
const row = (p, id) => p.locator(`[data-user="${id}"]`);
const openRow = async (p, id) => { if (!(await row(p, id).evaluate((x) => x.open))) await row(p, id).locator('summary').click(); };
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

async function run(browser, label, opts, lang) {
  const en = lang === 'en';
  const owner = await req('POST', '/api/auth/owner', { password: PASS });
  const ownerId = (await req('GET', '/api/me', null, owner.cookie)).json.user.id;
  const tester = await login(`tester-1215-${label}@example.org`, `Тестовый Участник ${label}`);
  const author = await login(`author-1215-${label}@example.org`, `Автор Пример ${label}`);
  const heir = await login(`heir-1215-${label}@example.org`, `Наследник Карт ${label}`);
  const w = await submitWork(tester); ok(`${label}: тестовая работа отправлена`, w.status === 201, String(w.status));
  const db = new DatabaseSync(DB);
  db.prepare("INSERT INTO chat_messages (room, user_id, text) VALUES ('general', ?, 'проверка 1')").run(tester.id);
  db.prepare("INSERT INTO chat_messages (room, user_id, text) VALUES ('general', ?, 'проверка 2')").run(tester.id);
  const card = db.prepare("SELECT c.id FROM cards c LEFT JOIN users x ON x.id = c.artist_id WHERE c.status = 'published' AND (x.email IS NULL OR x.email NOT LIKE '%-1215-%') ORDER BY c.id LIMIT 1").get();
  db.prepare('UPDATE cards SET artist_id = ? WHERE id = ?').run(author.id, card.id);
  db.close();

  const ctx = await browser.newContext({ ...opts, locale: en ? 'en-GB' : 'ru-RU' });
  if (en) await ctx.addInitScript(() => { try { localStorage.setItem('dc_lang', 'en'); } catch { /* */ } });
  const [cn, cv] = owner.cookie.split('='); await ctx.addCookies([{ name: cn, value: cv, url: BASE }]);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
  const dialogs = []; p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
  await p.goto(BASE + '/admin/users'); await p.waitForSelector('[data-user]');
  if (en) ok(`${label}: английский интерфейс`, (await p.locator(`[data-user="${tester.id}"] [data-delprev]`).textContent()) === 'Delete account');

  // строки: имя, email, роли
  const s = await row(p, tester.id).locator('summary').innerText();
  ok(`${label}: в строке — имя, email и роли`, s.includes(tester.name) && s.includes(`tester-1215-${label}@example.org`) && /Автор|Author/.test(s), s);
  ok(`${label}: строки закрыты, пока не раскрыты`, !(await row(p, tester.id).evaluate((x) => x.open)) && !(await p.locator(`[data-delprev="${tester.id}"]`).isVisible()));
  ok(`${label}: в строках нет переключателя «Печатные колоды»`, (await p.locator('[data-r="print"]').count()) === 0);
  ok(`${label}: нет декоративных стрелок в тексте строк`, !/[→›»]/.test(await p.locator('[data-users]').innerText()));
  await p.screenshot({ path: path.join(OUT, `${label}-list.png`) });

  // служебная запись владельца
  const os = await row(p, ownerId).locator('summary').innerText();
  ok(`${label}: служебная запись — подпись`, /Служебная запись владельца|Owner service record/.test(os), os);
  await openRow(p, ownerId);
  ok(`${label}: служебная запись — нет кнопки удаления`, (await p.locator(`[data-delprev="${ownerId}"]`).count()) === 0);
  const direct = await req('POST', `/api/admin/users/${ownerId}/delete`, { confirmName: 'Владелец проекта' }, owner.cookie);
  ok(`${label}: служебная запись — прямой запрос отклонён`, direct.status === 400 && direct.json.blockers.some((b) => b.code === 'owner_account'), JSON.stringify(direct.json));
  await row(p, ownerId).locator('summary').click();

  // раскрытие и роли
  await openRow(p, tester.id);
  ok(`${label}: раскрытие — роли и «Удалить аккаунт» видны`, (await p.locator(`[data-u="${tester.id}"][data-r="curator"]`).isVisible()) && (await p.locator(`[data-delprev="${tester.id}"]`).isVisible()));
  const last = await row(p, tester.id).locator('.adm-user-b > *').last().evaluate((x) => x.classList.contains('adm-user-del'));
  ok(`${label}: «Удалить аккаунт» — внизу карточки`, last);
  await p.click(`[data-u="${tester.id}"][data-r="curator"]`);
  await p.waitForSelector(`[data-u="${tester.id}"][data-r="curator"].on`);
  ok(`${label}: роль выдана после подтверждения`, dialogs.some((m) => m.includes(tester.name) && /Выдать роль|Grant the/.test(m)), dialogs.at(-1));
  const roles = (await req('GET', '/api/admin/users', null, owner.cookie)).json.users.find((x) => x.id === tester.id).roles;
  ok(`${label}: роль сохранена на сервере`, roles.includes('curator'), roles.join(','));
  await openRow(p, tester.id);
  ok(`${label}: после смены роли строка показывает роль`, /Куратор|Curator/.test(await row(p, tester.id).locator('summary').innerText()));

  // передача карт
  const before = (await req('GET', '/api/admin/users', null, owner.cookie)).json.users;
  const heirBefore = before.find((x) => x.id === heir.id).cardCount; const authorBefore = before.find((x) => x.id === author.id).cardCount;
  await openRow(p, author.id);
  await p.locator(`[data-transfer="${author.id}"] select`).selectOption(String(heir.id));
  await p.click(`[data-transfer="${author.id}"] button[type="submit"]`);
  await p.waitForFunction((id) => !document.querySelector(`[data-transfer="${id}"]`), author.id);
  const after = (await req('GET', '/api/admin/users', null, owner.cookie)).json.users;
  ok(`${label}: карты переданы`, authorBefore >= 1 && after.find((x) => x.id === author.id).cardCount === 0 && after.find((x) => x.id === heir.id).cardCount === heirBefore + authorBefore);
  ok(`${label}: передача — с подтверждением`, dialogs.some((m) => m.includes(heir.name)), dialogs.at(-1));

  // удаление тестовой записи: окно с именем и последствиями
  await openRow(p, tester.id);
  const pv = (await req('GET', `/api/admin/users/${tester.id}/delete-preview`, null, owner.cookie)).json;
  await p.click(`[data-delprev="${tester.id}"]`); await p.waitForSelector(`[data-delbox="${tester.id}"]`);
  const box = await p.locator(`[data-delbox="${tester.id}"]`).innerText();
  ok(`${label}: окно — имя`, box.includes(`«${tester.name}»`) || box.includes(`“${tester.name}”`), box.slice(0, 120));
  const gone = await p.locator(`[data-delbox="${tester.id}"] [data-willdel]`).innerText();
  const kept = await p.locator(`[data-delbox="${tester.id}"] [data-willkeep]`).innerText();
  ok(`${label}: последствия — работа и сообщения (как в предпросмотре)`, gone.includes(`: ${pv.willChange.works}`) && gone.includes(`: ${pv.willChange.messages}`) && pv.willChange.messages === 2, gone);
  ok(`${label}: что останется — журнал удалений`, /журнале удалений|deletion log/.test(kept), kept);
  ok(`${label}: кнопка заблокирована до явного подтверждения`, await p.locator(`[data-deldo="${tester.id}"]`).isDisabled());
  ok(`${label}: без горизонтальной прокрутки (окно)`, await noHScroll(p));
  await p.locator(`[data-delbox="${tester.id}"]`).scrollIntoViewIfNeeded();
  await p.screenshot({ path: path.join(OUT, `${label}-confirm.png`) });
  // отмена — ничего не удалено
  await p.click(`[data-delcancel="${tester.id}"]`);
  ok(`${label}: отмена закрывает окно`, (await p.locator(`[data-delbox="${tester.id}"]`).count()) === 0 && (await p.locator(`[data-delprev="${tester.id}"]`).isVisible()));
  await p.click(`[data-delprev="${tester.id}"]`); await p.waitForSelector(`[data-delbox="${tester.id}"]`);
  await p.check(`[data-delok="${tester.id}"]`); await p.click(`[data-deldo="${tester.id}"]`);
  await p.waitForSelector(`[data-deleted="${tester.id}"]`);
  ok(`${label}: запись исчезла из списка`, (await p.locator(`[data-user="${tester.id}"]`).count()) === 0);
  await p.screenshot({ path: path.join(OUT, `${label}-deleted.png`) });
  const db2 = new DatabaseSync(DB);
  const left = {
    user: db2.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(tester.id).n,
    works: db2.prepare('SELECT COUNT(*) AS n FROM works WHERE artist_id = ?').get(tester.id).n,
    msgs: db2.prepare('SELECT COUNT(*) AS n FROM chat_messages WHERE user_id = ?').get(tester.id).n,
    log: db2.prepare('SELECT summary FROM admin_user_deletions WHERE deleted_user_id = ?').get(tester.id),
  };
  db2.close();
  ok(`${label}: в базе нет записи, работы и сообщений`, !left.user && !left.works && !left.msgs, JSON.stringify(left));
  ok(`${label}: журнал совпадает с предпросмотром`, left.log && JSON.stringify(JSON.parse(left.log.summary)) === JSON.stringify(pv.willChange), left.log && left.log.summary);
  await p.reload(); await p.waitForSelector('[data-user]');
  ok(`${label}: после обновления записи нет, журнал удалений на месте`, (await p.locator(`[data-user="${tester.id}"]`).count()) === 0 && /Журнал удалений|Deletion log/.test(await p.textContent('main')));
  ok(`${label}: без горизонтальной прокрутки`, await noHScroll(p));
  ok(`${label}: без ошибок JS`, !errs.length, errs.join('; '));
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  await run(browser, 'iphone', devices['iPhone 13'], 'ru');
  await run(browser, 'desktop', { viewport: { width: 1363, height: 936 } }, 'ru');
  await run(browser, 'iphone-en', devices['iPhone 13'], 'en');
  await browser.close();
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('OK')).length} OK, ${results.filter((r) => r.startsWith('FAIL')).length} FAIL`);
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
