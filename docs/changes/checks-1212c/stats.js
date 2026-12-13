// п.6 правок 12.12.2026 (третий пакет): «Статистика» в кабинете администратора. Запуск: B=http://localhost:3194 PASS=<пароль владельца> OUT=/папка/ node stats.js
// Сервер — локальный, с отдельной DATA_DIR (без SMTP_URL: код входа — в ответе как demoCode). Почты — *@example.org.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3194'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const PASS = process.env.PASS || '';
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };
const num = (s) => Number(String(s).replace(/\D/g, '')) || 0;

async function check(br, mobile, tag) {
  const c = await br.newContext({ ...(mobile ? devices['iPhone 13'] : { viewport: { width: 1363, height: 936 } }), locale: 'ru-RU', timezoneId: 'Europe/Moscow' });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const o = await c.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } });
  ok(o.ok(), `${tag}: вход владельца`);
  await p.goto(B + '/admin/stats'); await p.waitForSelector('.st-kpis');
  // с 15.12.2026 «Статистика» — часть «Обзора» без своего пункта: пункт «Обзор» отмечен текущим, подразделов нет
  const first = (await p.locator('.adm-gl').first().innerText()).trim();
  ok(/^Обзор/.test(first) && await p.locator('.adm-gl[aria-current]').first().innerText().then((t) => /^Обзор/.test(t.trim())) && await p.locator('.adm-subs').count() === 0, `${tag}: «Статистика» — в разделе «Обзор» (${first.split('\n')[0]})`);
  ok(await p.locator('[data-p="today"][aria-pressed="true"]').count() === 1, `${tag}: по умолчанию «Сегодня»`);
  ok(/часовой пояс: Europe\/Moscow/.test(await p.locator('.st-period').innerText()), `${tag}: подпись часового пояса`);
  ok(await p.locator('.st-kpi').count() === 6, `${tag}: шесть показателей`);
  await p.screenshot({ path: OUT + `stats-${tag}-today.png`, fullPage: true });
  for (const [k, n] of [['yesterday', 0], ['7', 7], ['30', 30]]) {
    await p.click(`[data-p="${k}"]`); await p.waitForSelector(`[data-p="${k}"][aria-pressed="true"]`); await p.waitForSelector('.st-kpis');
    const rows = await p.locator('.st-table tbody tr:not(.st-sum)').count();
    // 15.12.2026: за один день — только цифры, без графика и таблицы по дням
    ok(rows === n, `${tag}: период ${k} — ${rows} дн. в таблице`);
  }
  // график = итоги: сумма столбца таблицы равна строке «Итого» и плитке
  await p.locator('.st-table summary').click();
  const col = await p.locator('.st-table tbody tr:not(.st-sum) td:nth-child(2)').allInnerTexts();
  const total = num(await p.locator('.st-table .st-sum td:nth-child(2)').innerText());
  const tile = num(await p.locator('.st-kpi b').first().innerText());
  ok(col.reduce((s, x) => s + num(x), 0) === total && total === tile, `${tag}: сумма по дням = итог = плитка (${total})`);
  const bars = await p.locator('.st-svg .st-bar').count();
  ok(bars === 30, `${tag}: в графике 30 столбиков, у каждого подпись (${bars})`);
  await p.screenshot({ path: OUT + `stats-${tag}-30.png`, fullPage: true });
  // свои даты
  await p.click('[data-p="custom"]'); await p.waitForSelector('#st-dates');
  await p.fill('#st-dates [name=from]', '2026-12-01'); await p.fill('#st-dates [name=to]', '2026-12-05');
  await p.click('#st-dates [type=submit]'); await p.waitForURL(/from=2026-12-01/); await p.waitForSelector('.st-kpis');
  ok(await p.locator('.st-table tbody tr:not(.st-sum)').count() === 5, `${tag}: выбранные даты — 5 дней`);
  const sw = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  ok(sw, `${tag}: без горизонтальной прокрутки`);
  ok(!errs.length, `${tag}: без ошибок страницы ${errs.join('; ')}`);
  await c.close();
}

(async () => {
  const br = await chromium.launch();
  await check(br, true, 'iphone13');
  await check(br, false, 'desktop');
  // другая роль — отказ и в данных, и на экране
  const c = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' }); const p = await c.newPage();
  const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email: 'stats-member@example.org' } })).json();
  await c.request.post(B + '/api/auth/verify', { headers: H, data: { email: 'stats-member@example.org', code: r1.demoCode, name: 'Участник' } });
  const api = await c.request.get(B + '/api/admin/stats?from=2026-12-01&to=2026-12-01&tz=UTC');
  ok(api.status() !== 200, `участник: данные не отдаются (${api.status()})`);
  await p.goto(B + '/admin/stats'); await p.waitForTimeout(800);
  ok(await p.locator('.st-kpis').count() === 0, 'участник: экрана статистики нет');
  await br.close();
  console.log(`\n${res.filter((x) => x.startsWith('PASS')).length} PASS, ${res.filter((x) => x.startsWith('FAIL')).length} FAIL`);
})();
