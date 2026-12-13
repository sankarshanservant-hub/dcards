// Проверка «Люди и роли» (12.12.2026): абзац убран, смена роли с подтверждением, предпросмотр и удаление тестового аккаунта,
// блокировки видны. Обновлено 15.12.2026: строки раскрываются, у служебной записи владельца кнопки удаления нет, подтверждение — флажком. Свой сервер: PORT=3195 DATA_DIR=<папка> ADMIN_PASSWORD=local-check-pass node server/index.js
// Запуск: B=http://127.0.0.1:3195 DATA_DIR=<та же папка> OUT=<папка снимков> node docs/changes/checks-1212c/people.js
const { chromium, devices } = require('playwright');
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const BASE = process.env.B || 'http://127.0.0.1:3195';
const OUT = process.env.OUT || require('os').tmpdir();
const DATA = process.env.DATA_DIR;
const PASS = process.env.ADMIN_PASSWORD || 'local-check-pass';
const openRow = async (p, id) => { const d = p.locator(`[data-user="${id}"]`); if (!(await d.evaluate((x) => x.open))) await d.locator('summary').click(); };
const results = []; const ok = (name, cond, extra = '') => { results.push(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

async function req(method, url, body, cookie, form) {
  const headers = { Origin: BASE, ...(cookie ? { Cookie: cookie } : {}) }; if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(BASE + url, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  return { status: r.status, json: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function login(email, name) {
  const r1 = await req('POST', '/api/auth/request', { email });
  const r2 = await req('POST', '/api/auth/verify', { email, code: r1.json.demoCode, name });
  return { cookie: r2.cookie, id: r2.json.user.id };
}
async function submitWork(u) {
  const { sections } = (await req('GET', '/api/author/criteria')).json;
  for (const s of sections) await req('PUT', '/api/author/criteria/' + s.key, { read: true }, u.cookie);
  const { termsVersion } = (await req('GET', '/api/config')).json;
  const png = await require('sharp')({ create: { width: 1050, height: 1800, channels: 3, background: '#a66' } }).png().toBuffer();
  const f = new FormData(); f.append('termsAccepted', 'true'); if (termsVersion) f.append('termsVersion', termsVersion);
  f.append('images', new Blob([png], { type: 'image/png' }), 'a.png');
  return req('POST', '/api/artist/works', null, u.cookie, f);
}

(async () => {
  const owner = await req('POST', '/api/auth/owner', { password: PASS });
  ok('вход владельца', owner.status === 200, String(owner.status));
  const author = await login('author-check@example.org', 'Автор Пример');
  const db = new DatabaseSync(path.join(DATA, 'dcards.sqlite'));
  db.prepare("UPDATE cards SET artist_id = ? WHERE id = (SELECT id FROM cards WHERE status = 'published' ORDER BY id LIMIT 1)").run(author.id);
  db.close();

  const browser = await chromium.launch();
  for (const [label, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    const tester = await login(`tester-${label}@example.org`, `Тестовый Участник ${label}`);
    const w = await submitWork(tester); ok(`${label}: тестовая работа отправлена`, w.status === 201, String(w.status) + ' ' + JSON.stringify(w.json));
    const ctx = await browser.newContext({ ...opts, locale: 'ru-RU' });
    const [cn, cv] = owner.cookie.split('='); await ctx.addCookies([{ name: cn, value: cv, url: BASE }]);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const dialogs = []; p.on('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
    await p.goto(BASE + '/admin/users'); await p.waitForSelector('[data-user]');
    ok(`${label}: поясняющего абзаца нет`, !(await p.textContent('main')).includes('Нажатие на роль'));
    await p.screenshot({ path: path.join(OUT, `${label}-people.png`) });

    // смена роли — с подтверждением
    await openRow(p, tester.id);
    const chip = p.locator(`[data-u="${tester.id}"][data-r="curator"]`);
    await chip.click(); await p.waitForSelector(`[data-u="${tester.id}"][data-r="curator"].on`);
    ok(`${label}: роль выдана после подтверждения`, dialogs.some((m) => m.includes('Выдать роль') && m.includes(`Тестовый Участник ${label}`)), dialogs.at(-1));
    const roles = (await req('GET', '/api/admin/users', null, owner.cookie)).json.users.find((x) => x.id === tester.id).roles;
    ok(`${label}: роль сохранена на сервере`, roles.includes('curator'), roles.join(','));

    // блокировки: автор опубликованной карты и запись пароля владельца (это и текущая запись)
    await openRow(p, author.id); await p.click(`[data-delprev="${author.id}"]`); await p.waitForSelector(`[data-delbox="${author.id}"]`);
    ok(`${label}: блокировка «опубликованные карты» видна`, await p.locator(`[data-delbox="${author.id}"] [data-blocker="published_cards"]`).isVisible());
    ok(`${label}: причина не повторяется второй строкой`, (await p.locator(`[data-delbox="${author.id}"] [data-blocker="refs"]`).count()) === 0);
    ok(`${label}: у автора нет кнопки удаления`, (await p.locator(`[data-deldo="${author.id}"]`).count()) === 0);
    await p.locator(`[data-delbox="${author.id}"]`).scrollIntoViewIfNeeded();
    await p.screenshot({ path: path.join(OUT, `${label}-blocked-author.png`) });
    const ownerId = (await req('GET', '/api/me', null, owner.cookie)).json.user.id;
    await openRow(p, ownerId);
    ok(`${label}: служебная запись владельца — подпись и нет кнопки удаления`, (await p.locator(`[data-user="${ownerId}"] [data-owner-label]`).isVisible()) && (await p.locator(`[data-delprev="${ownerId}"]`).count()) === 0);
    const ob = (await req('GET', `/api/admin/users/${ownerId}/delete-preview`, null, owner.cookie)).json.blockers.map((x) => x.code);
    ok(`${label}: запись пароля владельца — блокировки «это вы» и «вход по паролю»`, ob.includes('self') && ob.includes('owner_account'), ob.join(','));

    // предпросмотр и удаление тестовой записи
    await openRow(p, tester.id); await p.click(`[data-delprev="${tester.id}"]`); await p.waitForSelector(`[data-delbox="${tester.id}"]`);
    const box = await p.textContent(`[data-delbox="${tester.id}"]`);
    ok(`${label}: предпросмотр — работы и роли`, box.includes('отправлена: 1') && box.includes('Роли'), box.slice(0, 200));
    await p.locator(`[data-delbox="${tester.id}"]`).scrollIntoViewIfNeeded();
    await p.screenshot({ path: path.join(OUT, `${label}-preview.png`) });
    ok(`${label}: подтверждение с именем`, box.includes(`«Тестовый Участник ${label}»`), box.slice(0, 120));
    await p.check(`[data-delok="${tester.id}"]`); await p.click(`[data-deldo="${tester.id}"]`); await p.waitForSelector(`[data-deleted="${tester.id}"]`);
    ok(`${label}: результат — на экране, без всплывающего сообщения`, (await p.locator('.toast').count()) === 0 || !(await p.locator('.toast').last().textContent()).includes('удал'));
    await p.screenshot({ path: path.join(OUT, `${label}-deleted.png`) });
    const gone = await req('GET', `/api/admin/users/${tester.id}/delete-preview`, null, owner.cookie);
    ok(`${label}: запись удалена (повторно — not_found)`, gone.status === 404, String(gone.status));
    await p.reload(); await p.waitForSelector('[data-user]');
    ok(`${label}: журнал удалений на экране`, (await p.textContent('main')).includes('Журнал удалений'));
    ok(`${label}: без ошибок страницы`, !errs.length, errs.join('; '));
    await ctx.close();
  }
  await browser.close();
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
