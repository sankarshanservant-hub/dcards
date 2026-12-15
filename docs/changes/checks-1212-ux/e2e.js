// Сквозные проверки п.9 (часть) и п.10 UX-аудита 12.12.2026. Запуск: B=http://localhost:3145 OUT=/папка/ node e2e.js
// Сервер — локальный, с отдельной DATA_DIR (без SMTP_URL: код входа приходит в ответе как demoCode). Почты — *@example.org.
const { chromium, devices } = require('playwright');
const B = process.env.B || 'http://localhost:3145'; const OUT = process.env.OUT || require('os').tmpdir() + '/';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };
async function login(c, email, name) {
  const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
  const r2 = await (await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, ...(name ? { name } : {}) } })).json();
  return r2;
}
const ctxOf = async (br, mobile) => { const c = await br.newContext({ ...(mobile ? devices['iPhone 13'] : { viewport: { width: 1280, height: 900 } }), locale: 'ru-RU' }); const p = await c.newPage(); p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message)); return [c, p]; };
const run = (k) => !ONLY || ONLY.includes(k);
// ссылка-приглашение: та, что ушла бы другу (токен из запроса создания обмена), а не личная ссылка отправителя /x/<secret>
const watchInvite = (p) => { p.invite = null; p.on('request', (r) => { if (/\/api\/(exchanges|x\/[^/]+\/reply)$/.test(r.url()) && r.method() === 'POST') { try { p.invite = B + '/x/' + JSON.parse(r.postData()).inviteToken; } catch { /* */ } } }); };

(async () => {
  const br = await chromium.launch();
  const { cards } = await (await br.newContext()).request.get(B + '/api/cards').then((r) => r.json());
  // ---------- п.10 обмен один на один ----------
  if (run('x1')) {
    const [ca, pa] = await ctxOf(br, false); const [cb, pb] = await ctxOf(br, true);
    await login(ca, 'x-sender@example.org', 'Анна'); watchInvite(pa);
    const code = cards[5].code;
    await pa.goto(B + '/play/' + code); await pa.waitForSelector('#pf');
    await pa.fill('#pq', 'Что эта карта говорит тебе сегодня?'); await pa.fill('#pt', 'Ответ Анны: тишина');
    await pa.click('#pf [type=submit]'); await pa.waitForSelector('.send-pop'); await pa.click('.send-pop [data-k=copy]');
    await pa.waitForURL(/\/x\//); const link = pa.invite;
    await pa.waitForSelector('.x-page h1');
    ok(/Ждём ответа друга/.test(await pa.locator('h1').first().innerText()), 'x1: отправитель видит «Ждём ответа друга»');
    // получатель (гость, другой браузер)
    await pb.goto(link); await pb.waitForSelector('#xa');
    const bt = await pb.locator('main').innerText();
    ok(/Анна спрашивает/.test(bt) && /Что эта карта говорит тебе сегодня\?/.test(bt), 'x1: получатель видит вопрос и имя отправителя');
    const img = await pb.locator('.x-page img').first().getAttribute('src');
    ok(img && img.includes(code.toLowerCase()) || (await pb.locator('main').innerHTML()).includes(code), `x1: получатель видит карту ${code}`);
    ok(!/тишина/.test(bt) && /откроется, когда ответишь ты/.test(bt), 'x1: ответ отправителя закрыт до ответа получателя');
    await pb.fill('#xt', 'Ответ Бориса: движение'); await pb.fill('#xn', 'Борис'); await pb.click('#xa [type=submit]');
    await pb.waitForSelector('.x-result'); const bt2 = await pb.locator('.x-result').innerText();
    ok(/тишина/.test(bt2) && /движение/.test(bt2), 'x1: после ответа получатель видит оба ответа');
    await pb.screenshot({ path: OUT + 'x1-receiver.png' });
    // повторное открытие обоими
    await pb.reload(); await pb.waitForSelector('.x-result'); ok(/тишина/.test(await pb.locator('.x-result').innerText()), 'x1: получатель после перезагрузки видит результат');
    await pa.reload(); await pa.waitForSelector('.x-page h1'); const at = await pa.locator('main').innerText();
    ok(/тишина/.test(at) && /движение/.test(at) && /Борис/.test(at), 'x1: отправитель после перезагрузки видит оба ответа и имя');
    await pa.goto(B + '/me/exchanges'); await pa.waitForSelector('main h1'); await pa.waitForTimeout(500);
    const me = await pa.locator('main').innerText();
    ok(/Борис/.test(me), 'x1: «Мои обмены» — обмен с Борисом в списке: ' + me.replace(/\s+/g, ' ').slice(0, 200));
    await pa.screenshot({ path: OUT + 'x1-my-exchanges.png', fullPage: true });
    // третий браузер по той же личной ссылке
    const [cc, pc] = await ctxOf(br, false); await pc.goto(link); await pc.waitForSelector('.x-page');
    ok(/уже использовано/.test(await pc.locator('main').innerText()), 'x1: личная ссылка в третьем браузере — «уже использовано»');
    ok(!pa.errs.length && !pb.errs.length, 'x1: без ошибок JS ' + [...pa.errs, ...pb.errs].join('; '));
    await ca.close(); await cb.close(); await cc.close();
  }
  // ---------- п.10 «Нескольким людям» ----------
  if (run('x2')) {
    const [ca, pa] = await ctxOf(br, false);
    await login(ca, 'x-group@example.org', 'Вера'); watchInvite(pa);
    const code = cards[6].code;
    await pa.goto(B + '/play/' + code); await pa.waitForSelector('#pf');
    await pa.click('[data-who=many]'); await pa.fill('#pt', 'Ответ Веры');
    await pa.click('#pf [type=submit]'); await pa.waitForSelector('.send-pop'); await pa.click('.send-pop [data-k=copy]');
    await pa.waitForURL(/\/x\//); const link = pa.invite; await pa.waitForSelector('.x-result');
    const names = ['Глеб', 'Дина'];
    for (let i = 0; i < 2; i++) {
      const [c, p] = await ctxOf(br, i === 0);
      await p.goto(link); await p.waitForSelector('#xa');
      ok(!/Ответ Веры/.test(await p.locator('main').innerText()), `x2: ${names[i]} до ответа не видит ответов`);
      await p.fill('#xt', 'Ответ ' + names[i]); await p.fill('#xn', names[i]); await p.click('#xa [type=submit]');
      await p.waitForSelector('.x-result'); const t = await p.locator('.x-result').innerText();
      ok(/Ответ Веры/.test(t) && /Ответ Глеб/.test(t) && (i === 0 || /Ответ Дина/.test(t)), `x2: ${names[i]} ответил и видит ответы (${(t.match(/Ответ /g) || []).length})`);
      if (i === 1) await p.screenshot({ path: OUT + 'x2-second.png' });
      ok(!p.errs.length, `x2: ${names[i]} без ошибок JS ${p.errs.join(';')}`);
      await c.close();
    }
    await pa.reload(); await pa.waitForSelector('.x-result'); const t = await pa.locator('.x-result').innerText();
    ok(/Ответ Глеб/.test(t) && /Ответ Дина/.test(t), 'x2: владелец видит оба ответа');
    await pa.goto(B + '/me/exchanges'); await pa.waitForTimeout(800);
    ok(/2/.test(await pa.locator('main').innerText()), 'x2: «Мои обмены» — общий обмен: ' + (await pa.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 200));
    await ca.close();
  }

  // ---------- п.10 вход по коду: первый и повторный; имя — только у тех, у кого его нет ----------
  if (run('login')) {
    const [c, p] = await ctxOf(br, true);
    const email = `login-${Date.now()}@example.org`;
    const codeOf = async () => { const r = await p.waitForResponse((r) => r.url().endsWith('/api/auth/request')); return (await r.json()).demoCode; };
    const viaUi = async (next) => {
      await p.goto(B + '/login' + (next ? '?next=' + encodeURIComponent(next) : '')); await p.waitForSelector('#f1');
      await p.fill('#f1 [name=email]', email); const cp = codeOf(); await p.click('#f1 [type=submit]'); const code = await cp;
      await p.waitForSelector('#f2'); await p.fill('#f2 [name=code]', code); await p.click('#f2 [type=submit]');
    };
    await viaUi('/me/exchanges');
    await p.waitForSelector('#f3'); ok(/Как вас зовут/.test(await p.locator('main').innerText()), 'login: первый вход — спрашивает имя');
    // ушли, не назвав имени: при следующем входе спросит снова
    await p.evaluate(async (B) => fetch('/api/auth/logout', { method: 'POST', headers: { Origin: B } }), B);
    await viaUi('/me/exchanges'); await p.waitForSelector('#f3');
    ok(true, 'login: имя не дали — повторный вход спрашивает снова');
    await p.fill('#f3 [name=name]', 'Ева'); await p.click('#f3 [type=submit]'); await p.waitForURL(/\/me\/exchanges/);
    ok(true, 'login: после имени — к исходному действию (/me/exchanges)');
    await p.evaluate(async (B) => fetch('/api/auth/logout', { method: 'POST', headers: { Origin: B } }), B);
    await viaUi('/me/exchanges'); await p.waitForURL(/\/me\/exchanges/, { timeout: 8000 }).catch(() => {});
    ok(/\/me\/exchanges/.test(p.url()) && !(await p.locator('#f3').count()), 'login: повторный вход с именем — без вопроса об имени, сразу к действию');
    const me = await (await c.request.get(B + '/api/me')).json().catch(() => ({}));
    ok(JSON.stringify(me).includes('Ева'), 'login: имя сохранено в профиле');
    ok(!p.errs.length, 'login: без ошибок JS ' + p.errs.join('; '));
    await c.close();
  }
  // ---------- п.10 тестовое сообщение в чате ----------
  if (run('chat')) {
    const [ca, pa] = await ctxOf(br, false); const [cb, pb] = await ctxOf(br, true);
    await login(ca, 'chat-a@example.org', 'Чат А'); await login(cb, 'chat-b@example.org', 'Чат Б');
    await pa.goto(B + '/team/general'); await pa.waitForTimeout(1200);
    const box = pa.locator('main textarea').first();
    if (!(await box.count())) { ok(false, 'chat: нет поля сообщения в /team/general: ' + (await pa.locator('main').innerText()).slice(0, 200)); }
    else {
      const msg = 'Тестовое сообщение e2e ' + Date.now();
      await box.fill(msg); await box.press('Enter'); await pa.waitForTimeout(300);
      if (!(await pa.locator('main', { hasText: msg }).count())) { const send = pa.locator('main button[type=submit]').last(); if (await send.count()) await send.click(); }
      await pa.waitForSelector(`text=${msg}`, { timeout: 5000 }).catch(() => {});
      ok(await pa.locator(`text=${msg}`).count() > 0, 'chat: отправитель видит своё сообщение');
      await pb.goto(B + '/team/general'); await pb.waitForTimeout(1200);
      ok(await pb.locator(`text=${msg}`).count() > 0, 'chat: второй участник видит сообщение');
      await pb.screenshot({ path: OUT + 'chat-b.png' });
    }
    ok(!pa.errs.length && !pb.errs.length, 'chat: без ошибок JS ' + [...pa.errs, ...pb.errs].join('; '));
    await ca.close(); await cb.close();
  }
  // ---------- п.10 игра: подключение по ручному коду и по QR-адресу, возврат после перезагрузки ----------
  if (run('game')) {
    const [ch, ph] = await ctxOf(br, false);
    await ph.goto(B + '/group'); await ph.waitForTimeout(500);
    await ph.goto(B + '/group'); await ph.waitForSelector('main');
    const cr = await ph.evaluate(async (B) => {
      let id = ''; for (const k of Object.keys(localStorage)) if (/visitor|device/i.test(k)) id = localStorage.getItem(k);
      if (!id) id = 'e2ehost' + Math.random().toString(36).slice(2, 12);
      const r = await fetch('/api/group', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ format: 'one', deviceId: id, name: 'Ведущий' }) });
      return r.json();
    }, B);
    const code = cr.code; ok(!!code, 'game: игра создана, код ' + code);
    await ph.goto(B + '/g/' + code); await ph.waitForTimeout(800);
    // участник 1: ручной код через «Присоединиться к игре» → «Ввести код игры»
    const [c1, p1] = await ctxOf(br, true);
    await p1.goto(B + '/group'); await p1.waitForSelector('[data-qrscan]');
    await p1.locator('[data-qrscan]').first().click(); await p1.waitForSelector('.qr-pop'); await p1.waitForTimeout(600);
    if (await p1.locator('[data-code]').isVisible()) await p1.click('[data-code]'); // без камеры форма кода открывается сама
    await p1.waitForSelector('#qr-code', { state: 'visible' });
    await p1.fill('#qr-code', code.toLowerCase()); await p1.locator('.qr-form [type=submit]').click();
    await p1.waitForURL(new RegExp('/g/' + code)); ok(true, 'game: ручной код (строчными) → /g/' + code);
    await p1.waitForTimeout(800); await p1.screenshot({ path: OUT + 'game-join.png' });
    const nameIn = p1.locator('main input:not([type=hidden])').first();
    if (await nameIn.count()) { await nameIn.fill('Участник Ж'); await nameIn.press('Enter'); await p1.waitForTimeout(800); }
    const t1 = await p1.locator('main').innerText();
    await p1.reload(); await p1.waitForTimeout(1500); const t2 = await p1.locator('main').innerText();
    ok(!/Войти в игру/.test(t1), 'game: участник вошёл в игру (нет формы «Войти в игру»)');
    ok(!/Войти в игру/.test(t2) && /Участник Ж/.test(await ph.locator('main').innerText().then(async () => { await ph.reload(); await ph.waitForTimeout(1000); return ph.locator('main').innerText(); })), 'game: после перезагрузки участник в игре, ведущий видит его');
    // участник 2: QR-адрес как ссылка
    const [c2, p2] = await ctxOf(br, false);
    const qr = await ch.request.get(B + `/api/group/${code}/qr.png`); ok(qr.status() === 200, 'game: QR-картинка отдаётся');
    await p2.goto(B + '/g/' + code); await p2.waitForTimeout(800);
    const in2 = p2.locator('main input:not([type=hidden])').first();
    ok(/Войти в игру/.test(await p2.locator('main').innerText()), 'game: адрес из QR (/g/КОД) открывает вход в игру');
    if (await in2.count()) { await in2.fill('Участник З'); await in2.press('Enter'); await p2.waitForTimeout(800); }
    await ph.reload(); await ph.waitForTimeout(1000); const ht = await ph.locator('main').innerText();
    ok(/Участник Ж/.test(ht) && /Участник З/.test(ht), 'game: ведущий видит обоих участников');
    console.log('   [game] участник до/после перезагрузки:', t1.replace(/\s+/g, ' ').slice(0, 160), '||', t2.replace(/\s+/g, ' ').slice(0, 160));
    ok(![...ph.errs, ...p1.errs, ...p2.errs].length, 'game: без ошибок JS ' + [...ph.errs, ...p1.errs, ...p2.errs].join('; '));
    await ch.close(); await c1.close(); await c2.close();
  }

  // ---------- п.9 «Спроси друга»: черновик и «кому» сохраняются при возврате к той же карте через «Все карты» ----------
  if (run('ask')) for (const mob of [true, false]) {
    const nm = mob ? 'iphone' : 'desktop';
    const [c, p] = await ctxOf(br, mob);
    await p.goto(B + '/library?play=friend'); await p.waitForSelector('#gal .tile');
    await p.locator('#gal .tile').nth(3).click(); await p.waitForURL(/\/play\/DC-/); const code = p.url().match(/DC-\d+/)[0];
    await p.waitForSelector('#pf');
    await p.fill('#pq', 'Мой вопрос ' + nm); await p.fill('#pt', 'Мой ответ ' + nm); await p.click('[data-who=many]');
    await p.click('.x-quiet a'); await p.waitForURL(/\/library\?play=friend/); await p.waitForSelector('#gal .tile');
    await p.locator(`#gal .tile[aria-label="${code}"]`).click(); await p.waitForURL(new RegExp('/play/' + code)); await p.waitForSelector('#pf');
    const st = await p.evaluate(() => ({ q: document.querySelector('#pq').value, t: document.querySelector('#pt').value, many: document.querySelector('[data-who=many]').getAttribute('aria-checked'),
      note: document.querySelector('#pt-h').textContent, btn: document.querySelector('#pf [type=submit]').getAttribute('aria-label'), dis: document.querySelector('#pf [type=submit]').disabled }));
    ok(st.q === 'Мой вопрос ' + nm && st.t === 'Мой ответ ' + nm, `ask ${nm}: вопрос и ответ на месте (${st.q} / ${st.t})`);
    ok(st.many === 'true' && /каждый, кто ответит/.test(st.note), `ask ${nm}: «Нескольким людям» выбрано, пояснение для нескольких`);
    ok(st.btn === 'Отправить нескольким людям' && !st.dis, `ask ${nm}: кнопка «Отправить нескольким людям» активна`);
    await p.screenshot({ path: OUT + `ask-${nm}.png` });
    ok(!p.errs.length, `ask ${nm}: без ошибок JS ${p.errs.join(';')}`);
    await c.close();
  }
  // ---------- п.9 «Сведения о карте» → «Написать историю» ----------
  if (run('story')) for (const mob of [true, false]) {
    const nm = mob ? 'iphone' : 'desktop';
    const [c, p] = await ctxOf(br, mob);
    await p.goto(B + '/library'); await p.waitForSelector('#gal .tile');
    const tile = p.locator('#gal .tile').nth(2); const code = await tile.getAttribute('aria-label'); await tile.click();
    await p.waitForSelector('.viewer.is-open'); await p.locator('.viewer.is-open [data-info]').first().click();
    await p.waitForSelector('.sheet-story a', { state: 'visible' }); await p.click('.sheet-story a');
    await p.waitForURL(new RegExp('/stories/' + code)); await p.waitForSelector('.st-pop #st-text');
    const img = await p.locator('.st-pop [data-zoom] img').getAttribute('src');
    const thumb = cards.find((x) => x.code === code).thumb;
    ok(img === thumb, `story ${nm}: «Написать историю» из сведений — редактор с картой ${code}`);
    ok(await p.locator('.st-pop [data-change]').isVisible(), `story ${nm}: в редакторе есть «Другая карта»`);
    await p.screenshot({ path: OUT + `story-${nm}.png` });
    ok(!p.errs.length, `story ${nm}: без ошибок JS ${p.errs.join(';')}`);
    await c.close();
  }
  // ---------- п.9 колокольчик при нуле; «Как проходит Dialogue Flow?» ----------
  if (run('bell')) for (const [nm, who] of [['гость', null], ['вошедший', 'bell-zero@example.org']]) {
    const [c, p] = await ctxOf(br, true);
    if (who) await login(c, who, 'Без уведомлений');
    await p.goto(B + '/'); await p.waitForSelector('#bell');
    ok(await p.locator('#bell .bell-dot').isHidden(), `bell ${nm}: счётчик скрыт при нуле`);
    await p.click('#bell'); await p.waitForURL(/\/bell/); await p.waitForSelector('[data-bell-page]');
    ok(/Уведомления/.test(await p.locator('main h1').innerText()), `bell ${nm}: колокольчик открывается при нуле: ` + (await p.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 120));
    ok(!p.errs.length, `bell ${nm}: без ошибок JS ${p.errs.join(';')}`);
    await c.close();
  }
  if (run('flow')) {
    const [c, p] = await ctxOf(br, true);
    await p.goto(B + '/meetings'); await p.waitForSelector('.about-df summary');
    await p.click('.about-df summary');
    const st = await p.evaluate(() => ({ n: document.querySelectorAll('.about-df ol.steps li').length, alone: (document.querySelector('.about-df .df-alone') || {}).textContent || '', vis: !!document.querySelector('.about-df .df-alone').offsetParent }));
    ok(st.n === 3, `flow: три шага (${st.n})`);
    ok(st.vis && /Можно прийти одному/.test(st.alone), 'flow: пояснение «Можно прийти одному» видно');
    await p.screenshot({ path: OUT + 'flow.png', fullPage: true });
    await c.close();
  }

  // ---------- п.10 авторская работа: кадрирование 7:12 → на рассмотрение → решение куратора → статус у автора ----------
  if (run('work')) {
    const sharp = require('sharp'); const fs = require('fs');
    const sq = OUT + 'square.jpg'; fs.writeFileSync(sq, await sharp({ create: { width: 1200, height: 1200, channels: 3, background: '#3a7' } }).jpeg().toBuffer());
    const [c, p] = await ctxOf(br, false);
    const demo = (as) => p.evaluate(async ([B, as]) => (await fetch('/api/demo/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify({ as }) })).status, [B, as]);
    await p.goto(B + '/'); ok((await demo('artist')) === 200, 'work: демо-вход автора');
    await p.goto(B + '/artist/submit'); await p.waitForSelector('.sb-flow');
    if (await p.locator('#terms').count()) { if (!(await p.isChecked('#terms'))) await p.check('#terms'); await p.click('#tnext, #next'); }
    // 15.12.2026: у демо-автора уже есть подачи — повторная подача короче («Шаг 1 из 2»); идём до загрузки, сколько бы ни было шагов
    for (let i = 0; i < 3; i++) {
      await p.waitForFunction(() => document.querySelector('#files') || (document.querySelector('#next') && !document.querySelector('#next').disabled));
      if (await p.locator('#files').count()) break;
      await p.click('#next');
    }
    await p.setInputFiles('#files', sq);
    await p.waitForSelector('[data-apply]'); ok(true, 'work: квадратный файл — открылось кадрирование');
    await p.screenshot({ path: OUT + 'work-crop.png' });
    await p.click('[data-apply]'); await p.waitForSelector('#prev .cell img');
    const ar = await p.locator('#prev .cell img').evaluate((i) => new Promise((r) => { const f = () => r(i.naturalWidth / i.naturalHeight); i.complete ? f() : i.onload = f; }));
    ok(Math.abs(ar - 7 / 12) < 0.01, `work: после кадрирования файл 7:12 (${ar.toFixed(3)})`);
    await p.click('#next'); await p.waitForSelector('#send');
    const wr = p.waitForResponse((r) => r.url().endsWith('/api/artist/works') && r.request().method() === 'POST');
    await p.click('#send'); const wj = await (await wr).json(); const wid = (wj.ids || [])[0];
    ok(!!wid, 'work: работа отправлена, id ' + wid);
    await p.waitForTimeout(800);
    await p.goto(B + '/artist/works/' + wid); await p.waitForSelector('main h1');
    const s1 = (await p.locator('main').innerText()).replace(/\s+/g, ' ');
    ok(/рассмотрен/i.test(s1), 'work: у автора статус «на рассмотрении»: ' + s1.slice(0, 160));
    // куратор
    ok((await demo('curator')) === 200, 'work: демо-вход куратора');
    await p.goto(B + '/curator/works/' + wid); await p.waitForSelector('#df');
    await p.check('#df input[name=action][value=return]'); await p.waitForSelector('#crit-wrap:not([hidden])');
    await p.locator('#df input[name=reason]').first().check();
    await p.fill('#df textarea[name=comment]', 'Проверочный комментарий e2e');
    await p.click('#dsubmit'); await p.waitForTimeout(1200);
    ok(!(await p.locator('#df').count()), 'work: решение куратора отправлено (формы решения больше нет)');
    // снова автор
    await demo('artist'); await p.goto(B + '/artist/works/' + wid); await p.waitForSelector('main h1');
    const s2 = (await p.locator('main').innerText()).replace(/\s+/g, ' ');
    ok(/доработк/i.test(s2) && /Проверочный комментарий e2e/.test(s2), 'work: у автора — «на доработке» с комментарием куратора: ' + s2.slice(0, 200));
    await p.screenshot({ path: OUT + 'work-author.png', fullPage: true });
    await p.goto(B + '/artist'); await p.waitForTimeout(800);
    ok(/доработк/i.test(await p.locator('main').innerText()), 'work: в кабинете автора видно «на доработке»');
    // возвращённая работа: выбор исправленного файла доступен с клавиатуры (Tab попадает на поле, у него имя с номером работы)
    const fix = p.locator(`form[data-fix="${wid}"] input[name=image]`);
    ok(await fix.count() === 1 && !(await fix.evaluate((i) => i.hidden)) && /№\s*\d+/.test(await fix.getAttribute('aria-label') || ''), 'work: поле нового файла возвращённой работы доступно, имя: ' + (await fix.getAttribute('aria-label').catch(() => '')));
    await p.locator(`form[data-fix="${wid}"] input[name=note]`).focus(); let fixFocused = false;
    for (let i = 0; i < 6 && !fixFocused; i++) { await p.keyboard.press('Tab'); fixFocused = await fix.evaluate((i) => document.activeElement === i); }
    ok(fixFocused, 'work: Tab доходит до «Загрузить новую версию»');
    if (fixFocused) { const [fc] = await Promise.all([p.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null), p.keyboard.press('Space')]); ok(!!fc, 'work: пробел открывает выбор файла'); }
    ok(!p.errs.length, 'work: без ошибок JS ' + p.errs.join('; '));
    await c.close();
  }

  // ---------- п.10 тестовая встреча: запись участника и уведомление в приложении (без push) ----------
  // Нужен сервер с ADMIN_PASSWORD (локально): администратор выдаёт роль фасилитатора тестовому аккаунту.
  if (run('meet') && process.env.ADMIN_PASSWORD) {
    const [co] = await ctxOf(br, false); const [cf, pf] = await ctxOf(br, false); const [cu, pu] = await ctxOf(br, true);
    await co.request.post(B + '/api/auth/owner', { headers: H, data: { password: process.env.ADMIN_PASSWORD } });
    const fu = await login(cf, `fac-${Date.now()}@example.org`, 'Фасилитатор E2E');
    const g = await co.request.post(B + `/api/admin/users/${fu.user.id}/roles`, { headers: H, data: { role: 'facilitator', grant: true } });
    ok(g.status() === 200, 'meet: роль фасилитатора выдана тестовому аккаунту');
    const TITLE = 'Тестовая встреча E2E ' + Date.now().toString(36);
    const day = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);
    const m = await (await cf.request.post(B + '/api/fac/meetings', { headers: H, data: { title: TITLE, country: 'Россия', city: 'Казань', venue: 'Кафе', language: 'ru', timezone: 'Europe/Moscow', priceType: 'free', capacity: 5, firstDate: `${day}T19:00` } })).json();
    ok(!!m.id, 'meet: встреча создана ' + JSON.stringify(m).slice(0, 80));
    const dates = await (await cu.request.get(B + '/api/meetings?country=' + encodeURIComponent('Россия') + '&city=' + encodeURIComponent('Казань'))).json();
    const dt = dates.dates.find((x) => JSON.stringify(x).includes(TITLE));
    ok(!!dt, 'meet: дата встречи найдена в поиске');
    await login(cu, `part-${Date.now()}@example.org`, 'Участник E2E');
    await pu.goto(B + '/m/' + dt.id); await pu.waitForSelector('#rf');
    if (!(await pu.inputValue('#rf-name'))) await pu.fill('#rf-name', 'Участник E2E');
    if (!(await pu.inputValue('#rf-email'))) await pu.fill('#rf-email', 'part-form@example.org');
    await pu.click('#rf [type=submit]'); await pu.waitForTimeout(1500);
    const after = (await pu.locator('main').innerText()).replace(/\s+/g, ' ');
    ok(/записан|подтверд/i.test(after), 'meet: участник после записи: ' + after.slice(0, 160));
    await pu.screenshot({ path: OUT + 'meet-registered.png' });
    const ub = await (await cu.request.get(B + '/api/bell')).json();
    ok(JSON.stringify(ub).includes('Вы записаны на встречу'), 'meet: у участника в колокольчике «Вы записаны на встречу»');
    const fb = await (await cf.request.get(B + '/api/bell')).json();
    ok(JSON.stringify(fb).includes(`Записи на «${TITLE}»`) && /записано: 1 из 5/.test(JSON.stringify(fb)), 'meet: у фасилитатора — «Записи на …», записано 1 из 5');
    await pf.goto(B + '/bell'); await pf.waitForSelector('[data-bell-page]');
    ok((await pf.locator('main').innerText()).includes(`Записи на «${TITLE}»`), 'meet: фасилитатор видит уведомление на экране колокольчика');
    ok(![...pf.errs, ...pu.errs].length, 'meet: без ошибок JS ' + [...pf.errs, ...pu.errs].join('; '));
    await co.close(); await cf.close(); await cu.close();
  }
  console.log('\n' + res.filter((r) => r.startsWith('FAIL')).length + ' FAIL из ' + res.length);
  await br.close();
})().catch((e) => { console.error(e); process.exit(1); });
