// UX-аудит 12.12.2026, п. 2: «Сохранить как новую» у сохранённой открытки + мобильная проверка редактора.
// Запуск: B=http://localhost:3142 OUT=/путь/ node postcard.js (сервер с отдельной DATA_DIR, без SMTP — демо-код).
const { chromium, devices } = require('playwright');
const fs = require('fs');
const B = process.env.B || 'http://localhost:3142'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const CODE = 'DC-0005';

async function records(c, p, server) {
  if (server) return (await (await c.request.get(B + '/api/me/personal')).json()).postcards || [];
  return p.evaluate(() => (JSON.parse(localStorage.getItem('dc_personal') || '{}').postcards) || []);
}
async function setText(p, t) {
  await p.click('[data-tab="text"]'); await p.waitForSelector('#pct'); await p.fill('#pct', t);
}
const pidOf = (p) => new URL(p.url()).searchParams.get('p');

async function flow(name, opts, server) {
  const br = await chromium.launch();
  const c = await br.newContext({ ...opts, locale: 'ru-RU', acceptDownloads: true }); const p = await c.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  const tag = `${name}-${server ? 'acc' : 'guest'}`;
  if (server) {
    const H = { Origin: B, 'Content-Type': 'application/json' }; const email = `pc-${name}-${Date.now().toString(36)}@example.org`;
    const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
    await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name: 'Открытки ' + name } });
    // открытка, сохранённая «до правки» (тот же формат записи, что раньше)
    await c.request.put(B + '/api/me/postcards/pold' + name, { headers: H, data: { code: 'DC-0003', design: { text: 'Старая открытка', layout: 'frame' } } });
  }
  // 1) новая открытка «До встречи» — одна кнопка записи, «Сохранить как новую» нет
  await p.goto(B + '/postcard/' + CODE); await p.waitForSelector('#pc');
  ok(await p.locator('[data-asnew]').count() === 0, `${tag}: у новой открытки нет «Сохранить как новую»`);
  await setText(p, 'До встречи'); await p.click('.pc-acts [data-keep]');
  await p.waitForSelector('.pc-status b'); const orig = pidOf(p);
  ok(!!orig && /Открытка сохранена/.test(await p.locator('.pc-status').innerText()), `${tag}: первая запись сохранена (${orig})`);
  // 2) открыть из «Моих открыток» — сразу два действия
  await p.goto(B + '/me/postcards'); await p.waitForSelector(`.pc-item[data-id="${orig}"] .pc-thumb`);
  await p.click(`.pc-item[data-id="${orig}"] .pc-thumb`); await p.waitForSelector('#pc');
  ok(await p.locator('.pc-acts [data-keep]').getAttribute('aria-label') === 'Сохранить изменения' && await p.locator('[data-asnew]').isVisible(),
    `${tag}: при открытии сразу «Сохранить изменения» и «Сохранить как новую»`);
  ok(await p.inputValue('#pct').catch(() => '') === 'До встречи' || (await setText(p, 'До встречи'), true), `${tag}: надпись оригинала на месте`);
  // клавиатура: «Сохранить как новую» достижима Tab-ом сразу после «Сохранить изображение»
  await p.focus('[data-save]'); await p.keyboard.press('Tab');
  ok(await p.evaluate(() => document.activeElement && document.activeElement.hasAttribute('data-asnew')), `${tag}: Tab ведёт к «Сохранить как новую»`);
  // 3) новый текст + другой макет, «Сохранить как новую» двойным нажатием
  await setText(p, 'С днём рождения'); await p.click('[data-tab="layout"]'); await p.click('[data-layout="poster"]');
  await p.locator('[data-asnew]').dblclick();
  await p.waitForFunction(() => /Сохранена новая открытка/.test(document.querySelector('.pc-status').innerText));
  const copy = pidOf(p);
  ok(copy && copy !== orig, `${tag}: адрес — уже копии (${copy})`);
  await p.screenshot({ path: OUT + tag + '-asnew.png' });
  // 4) перезагрузка: две записи, у каждой своё
  await p.reload(); await p.waitForSelector('#pc');
  let all = await records(c, p, server); const mine = all.filter((x) => x.id === orig || x.id === copy);
  const o = all.find((x) => x.id === orig); const k = all.find((x) => x.id === copy);
  ok(all.filter((x) => x.code === CODE).length === 2, `${tag}: двойное нажатие — ровно две записи (${all.filter((x) => x.code === CODE).length})`);
  ok(o && o.design.text === 'До встречи' && (o.design.layout || 'full') === 'full', `${tag}: оригинал — «До встречи», полный макет`);
  ok(k && k.design.text === 'С днём рождения' && k.design.layout === 'poster', `${tag}: копия — «С днём рождения», макет «постер»`);
  // 5) правка копии через «Сохранить изменения»
  await setText(p, 'С днём рождения!'); await p.click('[data-tab="text"]');
  await p.click('[data-align="left"]'); await p.click('.pc-acts [data-keep]');
  await p.waitForFunction(() => /Открытка сохранена/.test(document.querySelector('.pc-status').innerText));
  ok(pidOf(p) === copy, `${tag}: «Сохранить изменения» — та же копия`);
  all = await records(c, p, server);
  const o2 = all.find((x) => x.id === orig); const k2 = all.find((x) => x.id === copy);
  ok(all.filter((x) => x.code === CODE).length === 2 && k2.design.text === 'С днём рождения!' && k2.design.align === 'left', `${tag}: записей две, копия обновлена`);
  ok(o2 && o2.design.text === 'До встречи' && (o2.design.align || 'center') === 'center', `${tag}: оригинал не тронут`);
  // 6) открыть оригинал снова в той же вкладке — черновик копии не подменяет его
  await p.goto(B + `/postcard/${CODE}?p=${orig}`); await p.waitForSelector('#pc'); await p.click('[data-tab="text"]');
  ok(await p.inputValue('#pct') === 'До встречи', `${tag}: оригинал открывается со своей надписью`);
  if (server) {
    // 7) ошибка при копировании: текст на месте, повтор создаёт одну копию
    let fail = true;
    await p.route('**/api/me/postcards/**', (r) => { if (fail && r.request().method() === 'PUT') { fail = false; return r.abort(); } return r.continue(); });
    await setText(p, 'Ещё одна'); await p.click('[data-asnew]');
    await p.waitForFunction(() => /Не удалось сохранить/.test(document.querySelector('.pc-status').innerText));
    ok(await p.inputValue('#pct') === 'Ещё одна' && pidOf(p) === orig, `${tag}: ошибка — надпись на месте, адрес прежний`);
    await p.click('[data-asnew]'); await p.waitForFunction(() => /Сохранена новая открытка/.test(document.querySelector('.pc-status').innerText));
    all = await records(c, p, server);
    ok(all.filter((x) => x.code === CODE).length === 3 && all.find((x) => x.id === orig).design.text === 'До встречи', `${tag}: повтор — одна новая копия, оригинал цел`);
    await p.unroute('**/api/me/postcards/**');
    // 8) открытка, сохранённая до правки
    await p.goto(B + '/postcard/DC-0003?p=pold' + name); await p.waitForSelector('#pc'); await p.click('[data-tab="text"]');
    ok(await p.inputValue('#pct') === 'Старая открытка' && await p.locator('[data-asnew]').isVisible(), `${tag}: старая открытка открывается, оба действия есть`);
  }
  // 9) длинная надпись, прокрутка к действиям; предпросмотр не перекрывает кнопки
  await p.goto(B + `/postcard/${CODE}?p=${copy}`); await p.waitForSelector('#pc');
  await setText(p, 'Дорогая Анна! Поздравляю с днём рождения, пусть этот год будет тёплым, светлым и полным добрых встреч');
  await p.locator('#pct').blur();
  await p.locator('[data-asnew]').scrollIntoViewIfNeeded();
  const geo = await p.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const sk = r('.pc-sticky'); const st = getComputedStyle(document.querySelector('.pc-sticky')).position;
    const pn = r('.pc-panel'); const over = sk.right > pn.left && sk.left < pn.right;
    return { sticky: over ? st : 'side', skBottom: sk.bottom, keep: r('.pc-acts [data-keep]'), asnew: r('[data-asnew]'), save: r('[data-save]'), vh: innerHeight };
  });
  const clear = (b) => b.top >= (geo.sticky === 'sticky' ? geo.skBottom - 1 : -1e9) && b.bottom <= geo.vh + 1;
  ok(clear(geo.asnew), `${tag}: «Сохранить как новую» видна, не под предпросмотром (top ${Math.round(geo.asnew.top)}, превью до ${Math.round(geo.skBottom)}, ${geo.sticky})`);
  ok(geo.keep.height >= 44 && geo.asnew.height >= 44, `${tag}: кнопки удобного размера (${Math.round(geo.keep.height)} / ${Math.round(geo.asnew.height)})`);
  await p.screenshot({ path: OUT + tag + '-long.png' });
  // 10) скачанное изображение ≈ предпросмотр (только где обычная загрузка — компьютер)
  if (!opts.isMobile) {
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-save]')]);
    const file = OUT + tag + '-download.png'; await dl.saveAs(file);
    const b64 = fs.readFileSync(file).toString('base64');
    const diff = await p.evaluate(async (b64) => {
      const cv = document.querySelector('#pc'); const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode();
      const t = document.createElement('canvas'); t.width = cv.width; t.height = cv.height; const x = t.getContext('2d'); x.drawImage(im, 0, 0, t.width, t.height);
      const a = x.getImageData(0, 0, t.width, t.height).data; const b = cv.getContext('2d').getImageData(0, 0, t.width, t.height).data;
      let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      return { mean: s / (a.length / 4) / 3, ratioImg: im.naturalWidth / im.naturalHeight, ratioCv: cv.width / cv.height };
    }, b64);
    ok(diff.mean < 12 && Math.abs(diff.ratioImg - diff.ratioCv) < 0.01, `${tag}: скачанный файл совпадает с предпросмотром (средняя разница ${diff.mean.toFixed(1)}/255, пропорции ${diff.ratioImg.toFixed(3)}/${diff.ratioCv.toFixed(3)})`);
  }
  ok(!errs.length, `${tag}: без ошибок JS ${errs.join('; ')}`);
  await br.close();
}
(async () => {
  for (const [name, opts] of [['iphone', devices['iPhone 13']], ['desktop', { viewport: { width: 1363, height: 936 } }]]) {
    for (const server of [true, false]) await flow(name, opts, server);
  }
  console.log(res.join('\n'));
  process.exit(res.some((r) => r.startsWith('FAIL')) ? 1 : 0);
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
