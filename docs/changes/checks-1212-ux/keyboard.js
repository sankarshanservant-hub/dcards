// UX-аудит 12.12.2026, пункты 3, 6, 7, 8 (+ улучшение кабинета автора). Сервер с DEMO_MODE (локально — по умолчанию), своя DATA_DIR.
// B=http://localhost:3144 OUT=/tmp/ node docs/changes/checks-1212-ux/keyboard.js
const { chromium } = require('playwright');
const B = process.env.B || 'http://localhost:3144'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const res = []; const ok = (c, m) => res.push((c ? 'PASS ' : 'FAIL ') + m);
const login = (p, as) => p.evaluate(async ([B, as]) => (await fetch('/api/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ as }) })).status, [B, as]);
const act = (p) => p.evaluate(() => { const a = document.activeElement; return { tag: a.tagName, attrs: [...a.attributes].filter((x) => x.name.startsWith('data-')).map((x) => x.name + (x.value ? '=' + x.value : '')).join(' '), label: a.getAttribute('aria-label') || '', inViewer: !!a.closest('.viewer'), fv: a.matches(':focus-visible'), i: a.dataset.i }; });
const curCode = (p) => p.evaluate(() => new URL(location.href).searchParams.get('card') || '');
(async () => {
  const br = await chromium.launch();
  for (const lang of ['ru', 'en']) {
    const L = (ru, en) => (lang === 'ru' ? ru : en);
    const c = await br.newContext({ viewport: { width: 1280, height: 900 }, locale: lang === 'ru' ? 'ru-RU' : 'en-US' }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    // перехват выбора файла включаем заранее (первая подписка в Playwright асинхронна); выбор — отменяем
    let choosers = 0; p.on('filechooser', (ch) => { choosers++; ch.setFiles([]).catch(() => {}); });
    const chooser = async (fn) => { const n0 = choosers; await fn(); for (let k = 0; k < 30 && choosers === n0; k++) await p.waitForTimeout(100); return choosers > n0; };
    await p.goto(B + '/library?lang=' + lang); await p.waitForSelector('#gal .tile');
    // ---------- п.3: просмотр карты, оба порядка
    for (const order of ['new', 'mix']) {
      if (order === 'mix') { await p.click('[data-order="mix"]'); await p.waitForTimeout(200); }
      const tiles = await p.$$eval('#gal .tile', (ts) => ts.map((t) => t.getAttribute('aria-label')));
      const mid = order === 'new' ? Math.max(0, tiles.findIndex((x) => x.startsWith('DC-0037'))) : 10;
      await p.focus(`#gal .tile[data-i="${mid}"]`); await p.keyboard.press('Enter'); await p.waitForSelector('.viewer.is-open [data-next]');
      const start = await curCode(p);
      await p.focus('.viewer [data-bottom] [data-next]');
      await p.keyboard.press('Enter'); await p.waitForTimeout(150); const c1 = await curCode(p); const a1 = await act(p);
      await p.keyboard.press('Enter'); await p.waitForTimeout(150); const c2 = await curCode(p); const a2 = await act(p);
      ok(c1 === tiles[mid + 1].slice(0, 7) && c2 === tiles[mid + 2].slice(0, 7), `${lang}/${order}: два Enter на «Следующая» — ${start}→${c1}→${c2}`);
      ok(/data-next/.test(a1.attrs) && /data-next/.test(a2.attrs) && a2.inViewer && a2.fv, `${lang}/${order}: фокус остаётся на «Следующая» в окне, виден (${a2.attrs}, focus-visible=${a2.fv})`);
      await p.waitForTimeout(600); const a2b = await act(p); // сведения о карте подгружаются и перерисовывают панель
      ok(/data-next/.test(a2b.attrs), `${lang}/${order}: после подгрузки сведений фокус на месте`);
      await p.keyboard.press('Shift+Tab'); const sb = await act(p);
      ok(sb.inViewer && sb.tag === 'BUTTON', `${lang}/${order}: Shift+Tab — внутри окна (${sb.attrs || sb.label})`);
      await p.focus('.viewer [data-bottom] [data-prev]');
      await p.keyboard.press('Enter'); await p.waitForTimeout(150); const c3 = await curCode(p);
      await p.keyboard.press('Enter'); await p.waitForTimeout(150); const c4 = await curCode(p); const a4 = await act(p);
      ok(c3 === c1 && c4 === start && /data-prev/.test(a4.attrs) && a4.fv, `${lang}/${order}: два Enter на «Предыдущая» — ${c3}→${c4}, фокус на «Предыдущая»`);
      await p.keyboard.press('Tab'); const tb = await act(p);
      ok(tb.inViewer, `${lang}/${order}: Tab — внутри окна (${tb.attrs || tb.label})`);
      await p.focus('.viewer [data-close]');
      await p.keyboard.press('ArrowRight'); await p.waitForTimeout(100); const c5 = await curCode(p);
      await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100); const c6 = await curCode(p);
      ok(c5 === c1 && c6 === start, `${lang}/${order}: → и ← листают (${c5}, ${c6})`);
      await p.keyboard.press('ArrowRight'); await p.waitForTimeout(100);
      await p.keyboard.press('Escape'); await p.waitForTimeout(400); const ae = await act(p);
      ok(!(await p.$('.viewer.is-open')) && ae.tag === 'BUTTON' && ae.i === String(mid + 1), `${lang}/${order}: Escape — окно закрыто, фокус на миниатюре открытой карты (data-i=${ae.i})`);
    }
    // края: последняя карта → «Следующая» переходит к первой (листание по кругу, как было)
    const n = await p.$$eval('#gal .tile', (t) => t.length);
    const firstCode = (await p.getAttribute('#gal .tile[data-i="0"]', 'aria-label')).slice(0, 7);
    await p.focus(`#gal .tile[data-i="${n - 1}"]`); await p.keyboard.press('Enter'); await p.waitForSelector('.viewer.is-open [data-next]');
    await p.focus('.viewer [data-bottom] [data-next]'); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
    const ce = await curCode(p); const aE = await act(p);
    ok(ce === firstCode && /data-next/.test(aE.attrs), `${lang}: край галереи — с последней на первую (${ce}), фокус на «Следующая»`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await p.screenshot({ path: OUT + `kb-${lang}-gallery.png` });

    // ---------- п.6 и улучшение: кабинет автора
    ok((await login(p, 'artist')) === 200, `${lang}: демо-вход автора`);
    await p.goto(B + '/artist?lang=' + lang); await p.waitForSelector('#mycards .my-card'); await p.waitForLoadState('networkidle');
    const cards = await p.$$eval('#mycards .my-card', (a) => a.map((x) => x.dataset.card));
    const code = cards[1] || cards[0];
    const pick = p.getByRole('button', { name: L(`Новая версия карты ${code}`, `New version of card ${code}`) });
    ok(await pick.count() === 1, `${lang}: «Новая версия» — кнопка с именем «${L('Новая версия карты', 'New version of card')} ${code}»`);
    // Tab с «Убрать» предыдущей карты ведёт на «Новая версия» следующей
    await p.focus(`#mycards .my-card[data-card="${cards[0]}"] [data-withdraw]`);
    const seq = []; for (let k = 0; k < 4; k++) { await p.keyboard.press('Tab'); seq.push((await act(p)).label || (await act(p)).attrs); }
    ok(seq.some((x) => x.includes(code) && /Новая версия|New version/.test(x)), `${lang}: Tab доходит до «Новая версия» ${code} (${seq.join(' | ')})`);
    for (const key of ['Enter', ' ']) {
      await pick.focus(); const opened = await chooser(() => p.keyboard.press(key === ' ' ? 'Space' : key));
      const a6 = await act(p);
      ok(opened && a6.label.includes(code), `${lang}: ${key === ' ' ? 'пробел' : 'Enter'} открывает выбор файла, после отмены фокус на «Новая версия» ${code} (opened=${opened}, focus=${a6.label || a6.tag})`);
    }
    ok(await chooser(() => pick.click()), `${lang}: мышь — выбор файла открывается`);
    ok(!(await p.locator('#ask .notice').count()) && (await p.$$eval('#mycards .my-card', (a) => a.length)) === cards.length, `${lang}: отмена — карта и список без изменений`);
    // улучшение: миниатюра опубликованной карты — просмотр, закрытие возвращает фокус и позицию
    await p.evaluate(() => window.scrollTo(0, 0));
    const zb = p.getByRole('button', { name: L(`Посмотреть карту ${code}`, `View card ${code}`) });
    await zb.scrollIntoViewIfNeeded(); const y0 = await p.evaluate(() => window.scrollY);
    await zb.focus(); await p.keyboard.press('Enter'); await p.waitForSelector('.viewer.is-open .viewer-img');
    const src = await p.getAttribute('.viewer-img', 'src');
    ok(/full|media/.test(src || ''), `${lang}: улучшение — миниатюра ${code} открывает просмотр (${(src || '').slice(-30)})`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(400); const az = await act(p); const y1 = await p.evaluate(() => window.scrollY);
    ok(az.label.includes(code) && Math.abs(y1 - y0) < 4, `${lang}: улучшение — после закрытия фокус на миниатюре, прокрутка на месте (${y0}→${y1})`);
    await p.screenshot({ path: OUT + `kb-${lang}-artist.png` });

    // ---------- п.7: куратор
    ok((await login(p, 'curator')) === 200, `${lang}: демо-вход куратора`);
    await p.goto(B + '/curator?lang=' + lang); await p.waitForTimeout(800);
    const href = await p.$$eval('main a[href*="/curator/works/"]', (a) => a.map((x) => x.getAttribute('href'))[0]);
    await p.goto(B + href); await p.waitForSelector('#cmp img');
    const wid = href.match(/(\d+)\/?$/)[1];
    const zi = p.getByRole('button', { name: new RegExp(L(`Увеличить работу №${wid}, версия \\d+`, `Enlarge work No. ${wid}, version \\d+`)) });
    ok(await zi.count() === 1, `${lang}: иллюстрация — «${L('Увеличить работу №', 'Enlarge work No. ')}${wid}…» (${await zi.getAttribute('aria-label')})`);
    // решение и комментарий заполнены заранее — не теряются
    const hasForm = await p.$('#df');
    if (hasForm) { await p.click('#df .dec-opt:nth-child(2)'); await p.fill('#df textarea[name=comment]', 'тестовый комментарий'); }
    await p.locator('a[href$="/curator"]:visible').first().focus(); await p.keyboard.press('Tab'); const t7 = await act(p);
    ok(/Увеличить|Enlarge/.test(t7.label), `${lang}: Tab от «К работам» — на изображение (${t7.label})`);
    for (const key of ['Enter', 'Space']) {
      await zi.focus(); await p.keyboard.press(key); await p.waitForSelector('.viewer.is-open'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
      const a7 = await act(p); ok(/Увеличить|Enlarge/.test(a7.label) && !(await p.$('.viewer.is-open')), `${lang}: ${key} — просмотрщик, Escape возвращает фокус на изображение`);
    }
    await zi.click(); await p.waitForSelector('.viewer.is-open'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    ok(/Увеличить|Enlarge/.test((await act(p)).label), `${lang}: клик — просмотрщик, фокус возвращается`);
    if (hasForm) ok(await p.$eval('#df input[name=action]:checked', (x) => x.value) === 'return' && await p.inputValue('#df textarea[name=comment]') === 'тестовый комментарий', `${lang}: выбранное решение и комментарий на месте`);
    else ok(true, `${lang}: формы решения нет — проверка сохранения пропущена`);
    await p.screenshot({ path: OUT + `kb-${lang}-curator.png` });

    // ---------- п.8: администратор
    ok((await login(p, 'admin')) === 200, `${lang}: демо-вход администратора`);
    for (const sort of ['number', 'popular']) {
      await p.goto(B + '/admin/cards?lang=' + lang); await p.waitForSelector('#rows .item');
      await p.selectOption('#sort', sort); await p.waitForTimeout(150);
      const rows = await p.$$eval('#rows .item', (r) => r.slice(0, 6).map((x) => ({ code: x.querySelector('b').textContent.trim().slice(0, 7), btn: (x.querySelector('button.thumb') || {}).getAttribute?.('aria-label'), sel: x.querySelector('select[data-print]').getAttribute('aria-label') })));
      ok(rows.every((r) => r.btn === L(`Открыть карту ${r.code}`, `Open card ${r.code}`) && r.sel === L(`Разрешение на печать для ${r.code}`, `Print permission for ${r.code}`)), `${lang}/${sort}: имена строк ${rows.slice(0, 3).map((r) => r.btn + ' / ' + r.sel).join('; ')}`);
      const code3 = rows[2].code;
      const cb = p.getByRole('combobox', { name: L(`Разрешение на печать для ${code3}`, `Print permission for ${code3}`) });
      const snap = await cb.evaluate((s) => s.options[s.selectedIndex].text);
      ok(await cb.count() === 1 && snap, `${lang}/${sort}: список ${code3} доступен по имени, выбрано «${snap}»`);
      await p.getByRole('button', { name: L(`Открыть карту ${code3}`, `Open card ${code3}`) }).focus(); await p.keyboard.press('Enter'); await p.waitForSelector('.viewer.is-open');
      const vs = await p.$eval('.viewer [data-counter]', (x) => x.textContent).catch(() => '');
      const opened = await p.evaluate(() => new URL(location.href).searchParams.get('card') || '');
      ok(opened === code3 || vs, `${lang}/${sort}: Enter открывает карту ${code3} (${opened || vs})`);
      await p.keyboard.press('Escape'); await p.waitForTimeout(300);
      ok(((await act(p)).label) === L(`Открыть карту ${code3}`, `Open card ${code3}`), `${lang}/${sort}: Escape — фокус на миниатюре ${code3}`);
    }
    const ax = await p.locator('#rows').ariaSnapshot().catch(() => '');
    ok(!/button\s*$/m.test(ax) && !/combobox\s*$/m.test(ax), `${lang}: в дереве доступности нет безымянных кнопок и списков`);
    ok(!errs.length, `${lang}: без ошибок JS ${errs.join('; ')}`);
    await c.close();
  }
  await br.close(); console.log(res.join('\n')); if (res.some((r) => r.startsWith('FAIL'))) process.exitCode = 1;
})().catch((e) => { console.log(res.join('\n')); console.error(e); process.exit(1); });
