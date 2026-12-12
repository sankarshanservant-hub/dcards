// UX-аудит 12.12.2026, п.5: смещение GMT в форме онлайн-встречи — на дату и время встречи. Сервер в демо-режиме (DEMO_MODE=1),
// своя DATA_DIR: B=http://localhost:3143 OUT=<папка для снимков> node timezone.js. Пояс браузера задан (timezoneId) — результат
// не зависит от пояса машины.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3143';
const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const login = (p, as) => p.evaluate(async (as) => (await fetch('/api/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: location.origin }, body: JSON.stringify({ as }) })).status, as);
(async () => {
  const br = await chromium.launch();
  for (const [name, dev, tzId] of [['iPhone-Bangkok', devices['iPhone 13'], 'Asia/Bangkok'], ['desktop-Moscow', { viewport: { width: 1363, height: 936 } }, 'Europe/Moscow']]) {
    const c = await br.newContext({ ...dev, locale: 'ru-RU', timezoneId: tzId }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(B + '/?lang=ru'); await login(p, 'facilitator');
    await p.goto(B + '/facilitator/m/new'); await p.waitForSelector('#mf');
    await p.check('#mf input[name=mode][value=online]');
    const opt = (tz) => p.locator(`#mf select[name=timezone] option[value="${tz}"]`).innerText();
    ok(!/GMT/.test(await opt('Europe/London')), `${name}: до выбора даты в списке только название пояса (${await opt('Europe/London')})`);
    const setWhen = async (d, t) => { await p.fill('#mf [data-date-input]', d); await p.fill('#mf [data-time-input]', t); await p.locator('#mf [data-time-input]').dispatchEvent('change'); };
    const hint = () => p.locator('#datehint').innerText(); const prev = () => p.locator('#tzprev').innerText();
    const other = tzId === 'Asia/Bangkok' ? 'Bangkok' : 'Moscow';
    // лето: Лондон
    await setWhen('2027-07-15', '18:30');
    await p.selectOption('#mf select[name=timezone]', 'Europe/London');
    ok(/GMT\+1/.test(await opt('Europe/London')), `${name}: лето, Лондон в списке GMT+1 (${await opt('Europe/London')})`);
    ok(/GMT-4/.test(await opt('America/New_York')), `${name}: лето, Нью-Йорк в списке GMT-4 (${await opt('America/New_York')})`);
    ok(/GMT\+1/.test(await hint()), `${name}: лето, Лондон у поля времени GMT+1 (${await hint()})`);
    let pv = await prev();
    ok(/15 июля, 18:30 по Лондону \(GMT\+1\)/.test(pv), `${name}: лето, Лондон в предпросмотре GMT+1`);
    if (other === 'Bangkok') ok(/16 июля, 00:30/.test(pv), `${name}: участник в Бангкоке — 16 июля, 00:30`);
    else ok(/15 июля, 20:30/.test(pv), `${name}: участник в Москве — 15 июля, 20:30`);
    await p.screenshot({ path: `${OUT}tz-${name}-london-summer.png`, fullPage: true });
    // смена города после выбора даты: Нью-Йорк
    await p.selectOption('#mf select[name=timezone]', 'America/New_York');
    ok(/GMT-4/.test(await hint()), `${name}: смена на Нью-Йорк — у поля GMT-4 (${await hint()})`);
    pv = await prev();
    ok(/15 июля, 18:30 по Нью-Йорку \(GMT-4\)/.test(pv), `${name}: Нью-Йорк в предпросмотре GMT-4`);
    if (other === 'Bangkok') ok(/16 июля, 05:30/.test(pv), `${name}: участник в Бангкоке — 16 июля, 05:30`);
    // зима
    await setWhen('2027-01-15', '18:30');
    ok(/GMT-5/.test(await opt('America/New_York')) && /GMT-5/.test(await hint()) && /\(GMT-5\)/.test(await prev()), `${name}: зима, Нью-Йорк везде GMT-5`);
    ok(/GMT\+0/.test(await opt('Europe/London')), `${name}: зима, Лондон в списке GMT+0`);
    await p.selectOption('#mf select[name=timezone]', 'Europe/London');
    ok(/GMT\+0/.test(await hint()) && /\(GMT\+0\)/.test(await prev()), `${name}: зима, Лондон у поля и в предпросмотре GMT+0`);
    // Бангкок — без перевода часов
    await p.selectOption('#mf select[name=timezone]', 'Asia/Bangkok');
    ok(/GMT\+7/.test(await hint()), `${name}: Бангкок зимой GMT+7`);
    await setWhen('2027-07-15', '18:30'); ok(/GMT\+7/.test(await hint()), `${name}: Бангкок летом GMT+7`);
    // серия через перевод часов: Нью-Йорк, 06.03.2027, 3 встречи (перевод 14.03)
    await p.selectOption('#mf select[name=timezone]', 'America/New_York');
    await setWhen('2027-03-06', '18:30');
    await p.check('#mf input[name=repeatOn]'); await p.fill('#mf input[name=repeatN]', '3'); await p.locator('#mf input[name=repeatN]').dispatchEvent('input');
    pv = await prev();
    ok(/6 марта, 18:30 по Нью-Йорку \(GMT-5\)/.test(pv) && /20 марта, 18:30 по Нью-Йорку \(GMT-4\)/.test(pv), `${name}: серия — первая GMT-5, последняя GMT-4, обе 18:30 по Нью-Йорку`);
    if (other === 'Bangkok') ok(/7 марта, 06:30/.test(pv) && /21 марта, 05:30/.test(pv), `${name}: серия — участник в Бангкоке 06:30, затем 05:30`);
    else ok(/7 марта, 02:30/.test(pv) && /21 марта, 01:30/.test(pv), `${name}: серия — участник в Москве 02:30, затем 01:30`);
    await p.screenshot({ path: `${OUT}tz-${name}-series.png`, fullPage: true });
    // публикация на локальном сервере: моменты дат серии
    if (name.startsWith('desktop')) {
      const r = await p.evaluate(async () => (await fetch('/api/fac/meetings', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: location.origin },
        body: JSON.stringify({ mode: 'online', title: 'Проверка пояса', platform: 'Zoom', language: 'ru', timezone: 'America/New_York', priceType: 'free', capacity: 5, firstDate: '2027-03-06T18:30', repeatWeekly: 3 }) })).json());
      const ed = await p.evaluate(async (id) => (await fetch('/api/fac/meetings/' + id)).json(), r.id);
      const got = (ed.dates || []).map((d) => d.startsAt);
      ok(JSON.stringify(got) === JSON.stringify(['2027-03-06T23:30:00.000Z', '2027-03-13T23:30:00.000Z', '2027-03-20T22:30:00.000Z']), `${name}: сервер сохранил серию по местному времени 18:30 (${got.join(', ')})`);
      ok((ed.dates || []).every((d) => d.localTime.endsWith('T18:30')), `${name}: у каждой даты местное 18:30`);
    }
    // английский
    await p.goto(B + '/facilitator/m/new?lang=en'); await p.waitForSelector('#mf');
    await p.check('#mf input[name=mode][value=online]'); await p.selectOption('#mf select[name=timezone]', 'Europe/London');
    await setWhen('2027-07-15', '18:30');
    ok(/London time \(GMT\+1\)/.test(await hint()), `${name}: EN — London time (GMT+1) (${await hint()})`);
    ok(!errs.length, `${name}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  await br.close(); console.log(res.join('\n'));
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
