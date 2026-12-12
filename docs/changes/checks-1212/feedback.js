// Проверка «Оставить отзыв» (12.12, F2) на своём сервере :3122 — iPhone 13 и компьютер.
const { chromium, devices } = require('playwright');
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const BASE = process.env.B || 'http://127.0.0.1:3122';
const OUT = process.env.OUT || require('os').tmpdir();
const DATA = process.env.DATA_DIR || path.join(OUT, 'data'); // та же папка данных, что у сервера (скрипт сдвигает дату встречи в прошлое)
const results = []; const ok = (name, cond, extra = '') => { results.push(`${cond ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

async function post(url, body, cookie) {
  const r = await fetch(BASE + url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function get(url, cookie) { const r = await fetch(BASE + url, { headers: cookie ? { Cookie: cookie } : {} }); return { status: r.status, json: await r.json().catch(() => null) }; }

(async () => {
  const owner = (await post('/api/auth/owner', { password: 'dcards-dev' })).cookie;
  const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const title = 'Вечер Dialogue Flow ' + Date.now();
  const mr = await post('/api/fac/meetings', { mode: 'online', title, platform: 'Zoom', joinInfo: 'https://zoom.example/j/1', language: 'ru', timezone: 'Europe/Moscow', capacity: 8, firstDate: `${day}T19:00` }, owner);
  ok('встреча создана', mr.status === 201, String(mr.status));
  const db = new DatabaseSync(path.join(DATA, 'dcards.sqlite'));
  const dateId = db.prepare('SELECT d.id FROM meeting_dates d JOIN meetings m ON m.id = d.meeting_id WHERE m.title = ?').get(title).id;
  db.prepare('UPDATE meeting_dates SET starts_at = ? WHERE id = ?').run(new Date(Date.now() - 90 * 60e3).toISOString(), dateId);
  db.close();
  const demoFac = (await post('/api/demo/login', { as: 'facilitator' })).cookie;
  const df = await get(`/api/fac/dates/${dateId}/feedback`, demoFac);
  ok('другой (демо) фасилитатор не видит отзывы — 404', df.status === 404, String(df.status));

  const browser = await chromium.launch();
  for (const [label, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1280, height: 860 } }]]) {
    // гость: пункт меню
    const ctx = await browser.newContext({ ...opts, locale: 'ru-RU' });
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(BASE + '/'); await p.click('[data-menu]');
    const items = await p.locator('.panel a').allTextContents();
    const iF = items.findIndex((t) => t.includes('Оставить отзыв')); const iA = items.findIndex((t) => t.includes('О проекте'));
    ok(`${label}: «Оставить отзыв» прямо перед «О проекте»`, iF >= 0 && iA === iF + 1, `${iF}/${iA}`);
    await p.locator('.panel a', { hasText: 'Оставить отзыв' }).click();
    await p.waitForSelector('#sf-text');
    ok(`${label}: форма о проекте`, (await p.textContent('.page-head')).includes('Отзыв о проекте'));
    ok(`${label}: подсказка`, (await p.getAttribute('#sf-text', 'placeholder')) === 'Что вам понравилось? Что можно улучшить?');
    await p.waitForTimeout(600); await p.screenshot({ path: path.join(OUT, `${label}-project-form.png`) });
    await p.fill('#sf-text', `Проект нравится (${label})`); await p.fill('#sf-name', 'Гость');
    await p.click('#sff button[type=submit]'); await p.waitForSelector('.sf-done');
    ok(`${label}: гость отправил отзыв о проекте`, true);
    // гость: страница прошедшей встречи
    await p.goto(`${BASE}/m/${dateId}`); await p.waitForSelector('#reg h2');
    ok(`${label}: «Встреча прошла»`, (await p.textContent('#reg h2')).includes('Встреча прошла'));
    ok(`${label}: гостю нет блока фасилитатора`, (await p.locator('#sfown').count()) === 0);
    await p.screenshot({ path: path.join(OUT, `${label}-past-meeting-guest.png`), fullPage: label === 'iphone' ? false : true });
    await p.click('#reg a.btn'); await p.waitForSelector('#sf-text');
    ok(`${label}: форма о встрече с её названием`, (await p.textContent('.page-head')).includes(title) && p.url().endsWith(`/feedback/m/${dateId}`));
    await p.fill('#sf-text', `Встреча понравилась (${label})`); await p.click('#sff button[type=submit]'); await p.waitForSelector('.sf-done');
    ok(`${label}: гость отправил отзыв о встрече`, true);
    await p.screenshot({ path: path.join(OUT, `${label}-thanks.png`) });
    ok(`${label}: без ошибок страницы (гость)`, !errs.length, errs.join('; '));
    await ctx.close();

    // владелец (администратор, фасилитатор этой встречи)
    const octx = await browser.newContext({ ...opts, locale: 'ru-RU' });
    const [n, v] = owner.split('=');
    await octx.addCookies([{ name: n, value: v, url: BASE }]);
    const q = await octx.newPage(); const oerrs = []; q.on('pageerror', (e) => oerrs.push(e.message));
    await q.goto(`${BASE}/m/${dateId}`); await q.waitForSelector('#sfown .sf-list li, #sfown .sf-owner p.small.muted:nth-of-type(2)');
    await q.waitForFunction(() => document.querySelectorAll('#sfown .sf-list li').length > 0);
    const link = await q.inputValue('#sf-url');
    ok(`${label}: ссылка для участников`, link.endsWith(`/feedback/m/${dateId}`), link);
    const cnt = await q.locator('#sfown .sf-list li').count();
    ok(`${label}: фасилитатор видит отзывы о встрече`, cnt >= 1, String(cnt));
    await q.screenshot({ path: path.join(OUT, `${label}-owner-block.png`), fullPage: true });
    await q.click('[data-sf-qr]'); await q.waitForSelector('.qr-overlay .qr-img');
    await q.waitForFunction(() => { const i = document.querySelector('.qr-overlay .qr-img'); return i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 }).catch(() => {});
    ok(`${label}: QR показан`, await q.evaluate(() => document.querySelector('.qr-overlay .qr-img').naturalWidth > 0));
    await q.screenshot({ path: path.join(OUT, `${label}-qr.png`) });
    await q.click('.qr-close');
    await q.goto(`${BASE}/admin/feedback`); await q.waitForSelector('[data-kind]');
    ok(`${label}: админ видит отзывы о проекте`, (await q.textContent('#sec')).includes('Проект нравится'));
    await q.click('[data-kind=meeting]'); await q.waitForFunction(() => document.querySelector('#sec').textContent.includes('Встреча понравилась'));
    ok(`${label}: админ видит отзывы о встречах`, true);
    await q.screenshot({ path: path.join(OUT, `${label}-admin.png`), fullPage: true });
    const hscroll = await q.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    ok(`${label}: без горизонтальной прокрутки`, !hscroll);
    ok(`${label}: без ошибок страницы (владелец)`, !oerrs.length, oerrs.join('; '));
    await octx.close();
  }
  await browser.close();
  console.log(results.join('\n'));
  process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error(e); process.exit(2); });
