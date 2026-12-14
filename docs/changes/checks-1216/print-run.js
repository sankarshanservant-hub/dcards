// 16.12.2026 (задание 14.12.2026, docs/changes/2026-12-16.md): печатные колоды — общий итог тиража, личный блок, вход гостя с
// возвратом к форме, запрос подтверждения с предпросмотром и отменой, подтверждение, 40/25, границы 29/30, 49/50, 99/100, >100,
// снижение цены для ранней заявки без повторного подтверждения, «Написать подтвердившим», «Колоды готовы к печати» с
// перепроверкой, старые уведомления после нового сбора, повышение цены только с новым согласием, ответственные, телефон и 320 px.
// Отдельно: причина 0/2 — второй сервер на базе прежнего формата с «обработанной» заявкой на 2 колоды.
// Запуск: NODE_PATH=/opt/node-tools/node_modules B=http://localhost:42xx ADMIN_PASSWORD=<пароль владельца> DB=<DATA_DIR>/dcards.sqlite OUT=/папка/ node print-run.js
// Сервер — локальный, своя пустая DATA_DIR, без SMTP_URL (код входа — на экране как демо). Почты — *@example.org.
const { chromium, devices } = require('playwright');
const { DatabaseSync } = require('node:sqlite');
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const B = process.env.B || 'http://localhost:4291'; const OUT = process.env.OUT || os.tmpdir() + '/';
const PASS = process.env.ADMIN_PASSWORD || '';
const db = new DatabaseSync(process.env.DB);
const res = []; const ok = (c, m) => { res.push((c ? 'PASS ' : 'FAIL ') + m); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const H = { Origin: B, 'Content-Type': 'application/json' };
const LEAD = 'Мы собираем предварительные заявки.\nКогда их будет достаточно для запуска тиража, вы получите уведомление с ценой за колоду.'; // 14.12.2026, с новой строки
const CAPTION = 'Цена за одну колоду из 40 карт в твёрдой коробке.\nДоставка оплачивается отдельно.';
const sp = (s) => s.replace(/[\s ]+/g, ' ').trim();
const noHScroll = (p) => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const txt = async (p, sel) => sp(await p.locator(sel).first().innerText());
const bellsOf = (email, like = '%') => db.prepare("SELECT n.* FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.email = ? AND n.kind = 'print_decks' AND n.title LIKE ? ORDER BY n.id").all(email, like);
const rowsOf = (email) => db.prepare('SELECT p.* FROM print_requests p JOIN users u ON u.id = p.user_id WHERE u.email = ? ORDER BY p.id').all(email);
let keyN = 0; const key = () => `chk-key-${String(++keyN).padStart(6, '0')}`;

async function person(br, email, name, opts = {}) {
  const c = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU', ...opts });
  const r1 = await (await c.request.post(B + '/api/auth/request', { headers: H, data: { email } })).json();
  await c.request.post(B + '/api/auth/verify', { headers: H, data: { email, code: r1.demoCode, name } });
  const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  return { c, p, errs, email, name };
}
const apply = (x, count, extra = {}) => x.c.request.post(B + '/api/print-request', { headers: H, data: { count, country: 'Россия', city: 'Москва', key: key(), ...extra } }).then((r) => r.json());
const runId = () => db.prepare('SELECT id FROM print_runs ORDER BY id DESC LIMIT 1').get().id;
async function openPage(x, q = '?from=menu') { await x.p.goto(B + '/print-request' + q); await x.p.waitForSelector('#pr-gauge .pr-gauge'); await x.p.waitForTimeout(150); }
const gaugeN = async (p) => (await p.locator('[data-decks]').innerText()).trim();

(async () => {
  const br = await chromium.launch();
  const admin = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' });
  ok((await admin.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } })).ok(), 'вход владельца');
  const ap = await admin.newPage(); const aErrs = []; ap.on('pageerror', (e) => aErrs.push(e.message));
  const adminDecks = async (q = '') => { await ap.goto(B + '/admin/decks' + q); await ap.waitForSelector('.pr-sum-grid'); };
  const sumOf = async (label) => { const t = await ap.locator('.pr-run .pr-sum-grid > div', { hasText: label }).first().locator('dd').innerText(); return sp(t); };

  // ---------- 1. А оставляет заявку на 2 колоды (телефон) ----------
  const A = await person(br, 'run-a@example.org', 'Заявитель А', { ...devices['iPhone 13'] });
  await openPage(A);
  ok(await txt(A.p, 'h1') === 'Печатные колоды', 'заголовок страницы — «Печатные колоды»');
  ok((await A.p.locator('.pr-lead').first().innerText()).trim() === LEAD, `подзаголовок до цены — «${LEAD}»`);
  ok((await A.p.locator('.pr-price-note').first().innerText()).trim() === CAPTION, `подпись под шкалой — «${CAPTION}»`);
  ok(await A.p.locator('.pr-next').count() === 0 && !(await A.p.locator('.pr-page').innerText()).includes('здесь появится цена за колоду'), 'отдельной фразы «…здесь появится цена за колоду» перед формой нет (14.12.2026)');
  ok((await A.p.locator('.pr-page').innerText()).split('Доставка оплачивается отдельно').length === 2, 'про доставку — один раз');
  ok(await A.p.locator('#backbar [data-home]').isVisible() && await A.p.locator('#backbar .back-bar a[href]:not([data-home])').count() === 1, 'домик рядом со стрелкой «Назад» (14.12.2026)');
  ok((await A.p.locator('.pr-page').innerText()).split('Доставка оплачивается отдельно').length === 2, 'фраза про доставку на странице один раз');
  const page0 = await txt(A.p, '.pr-page');
  ok(!/email|проверим доставку|Как с вами свяжутся|администрац/i.test(page0), 'нет прежнего объяснения про email, связь и проверку доставки');
  ok(await gaugeN(A.p) === '0' && (await txt(A.p, '.pr-g-head')).includes('колод в заявках'), 'пустой сбор: 0 и «колод в заявках»');
  ok(await A.p.locator('textarea[name=comment]').getAttribute('rows') === '2', 'комментарий виден сразу, две строки');
  const h0 = await A.p.locator('textarea[name=comment]').evaluate((e) => e.offsetHeight);
  await A.p.fill('textarea[name=comment]', 'строка 1\nстрока 2\nстрока 3\nстрока 4'); await A.p.locator('textarea[name=comment]').dispatchEvent('input');
  const h1 = await A.p.locator('textarea[name=comment]').evaluate((e) => e.offsetHeight);
  ok(h1 > h0, `комментарий растёт при добавлении строк (${h0} → ${h1} px)`);
  await A.p.fill('#pf [name=count]', '2'); await A.p.fill('#pf [name=country]', 'Россия'); await A.p.fill('#pf [name=city]', 'Москва');
  ok(await txt(A.p, '#pf [type=submit]') === 'Оставить заявку', 'кнопка первичной подачи — «Оставить заявку»');
  await A.p.evaluate(() => { const f = document.querySelector('#pf'); const b = f.querySelector('[type=submit]'); f.requestSubmit(b); f.requestSubmit(b); b.click(); });
  await A.p.waitForSelector('.pr-state:not([hidden])');
  ok(rowsOf(A.email).length === 1, 'двойное нажатие — одна заявка');
  ok(await txt(A.p, '.pr-st-head') === 'Вы оставили заявку на 2 колоды' && await A.p.locator('.pr-st-head b').count() === 1, 'блок: полужирное «Вы оставили заявку на 2 колоды»');
  ok((await txt(A.p, '.pr-state')).includes('Здесь появится цена за колоду'), 'уточнение «Здесь появится цена за колоду»');
  ok(await A.p.evaluate(() => document.activeElement && document.activeElement.classList.contains('pr-st-head')), 'фокус на первой строке блока');
  ok(await A.p.evaluate(() => window.scrollY) === 0, 'страница прокручена к началу');
  ok(await A.p.locator('.pr-state').evaluate((e) => getComputedStyle(e).borderTopColor) === 'rgb(246, 194, 60)', 'жёлтая обводка блока');
  ok(await A.p.locator('#pf').count() === 0 && !/Ваша заявка/.test(await txt(A.p, '.pr-page')), 'повторной формы и заголовка «Ваша заявка» нет');
  const order = await A.p.evaluate(() => ['h1', '.pr-state', '.pr-lead', '.pr-gauge'].map((s) => document.querySelector(s).getBoundingClientRect().top));
  ok(order.every((t, i) => i === 0 || t > order[i - 1]), 'блок — под заголовком');
  await A.p.reload(); await A.p.waitForSelector('.pr-state:not([hidden])');
  ok(await txt(A.p, '.pr-st-head') === 'Вы оставили заявку на 2 колоды', 'после обновления страницы блок на месте');
  ok(await noHScroll(A.p), 'iPhone 13: без горизонтальной прокрутки');
  await A.p.screenshot({ path: OUT + 'run-a-iphone.png', fullPage: true });

  // ---------- 2. Итог одинаков у всех и на всех входах ----------
  const Bp = await person(br, 'run-b@example.org', 'Заявитель Б');
  const G = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' }); const gp = await G.newPage(); const gErrs = []; gp.on('pageerror', (e) => gErrs.push(e.message));
  const checkAll = async (n, label) => {
    for (const q of ['?from=admin', '?from=menu', '?from=library', '?from=facilitator', '']) {
      for (const [who, pg] of [['гость', gp], ['Б', Bp.p], ['А', A.p], ['администратор', ap]]) {
        await pg.goto(B + '/print-request' + q); await pg.waitForSelector('#pr-gauge .pr-gauge');
        const v = (await pg.locator('[data-decks]').innerText()).trim();
        if (v !== String(n)) { ok(false, `${label}: ${who} ${q || '(без from)'} видит ${v}, ожидалось ${n}`); return; }
      }
    }
    ok(true, `${label}: общий итог ${n} у гостя, А, Б и администратора на всех входах (from=admin, menu, library, facilitator, без from)`);
  };
  await checkAll(2, 'А — 2 колоды');
  await gp.goto(B + '/print-request?from=menu'); await gp.waitForSelector('#pf');
  ok(await gp.locator('.pr-state:not([hidden])').count() === 0, 'у гостя личного блока нет');
  await Bp.p.goto(B + '/print-request?from=menu'); await Bp.p.waitForSelector('#pf');
  ok(await Bp.p.locator('.pr-state:not([hidden])').count() === 0, 'у Б (без заявки) личного блока нет');
  const bMine = await (await Bp.c.request.get(B + '/api/print-request')).json();
  ok(bMine.request === null && !JSON.stringify(bMine).includes('run-a@'), 'Б не получает данных заявки А');
  ok((await Bp.c.request.get(B + `/api/print-requests/${rowsOf(A.email)[0].id}`)).status() === 403, 'Б: заявка А по прямой ссылке закрыта');
  await adminDecks();
  ok(await ap.locator('[data-pr]').count() === 1 && await sumOf('Заявителей') === '1' && await sumOf('Колод в заявках') === '2', 'администратор: одна заявка, 1 заявитель, 2 колоды');
  ok(await ap.locator('text=Отметить обработанной').count() === 0 && await ap.locator('.pr-quote, [data-publish]').count() === 0, 'нет «Обработано» и построчных цен');
  ok(await ap.locator('.adm-main >> text=Запросить печатную колоду').count() === 0, 'в управлении нет кнопки подачи личной заявки');
  // Б подаёт заявку на 3
  await Bp.p.goto(B + '/print-request?from=library'); await Bp.p.waitForSelector('#pf');
  await Bp.p.fill('#pf [name=count]', '3'); await Bp.p.fill('#pf [name=country]', 'Россия'); await Bp.p.fill('#pf [name=city]', 'Тверь');
  await Bp.p.click('#pf [type=submit]'); await Bp.p.waitForSelector('.pr-state:not([hidden])');
  ok(await txt(Bp.p, '.pr-st-head') === 'Вы оставили заявку на 3 колоды', 'Б: «Вы оставили заявку на 3 колоды»');
  await checkAll(5, 'после заявки Б');
  await adminDecks();
  ok(await sumOf('Заявителей') === '2' && await ap.locator('[data-pr]').count() === 2, 'администратор: два заявителя');

  // ---------- 3. Гость: вход по email и возврат к той же форме с введённым ----------
  const GC = await br.newContext({ ...devices['iPhone 13'], locale: 'ru-RU' }); const gcp = await GC.newPage(); const gcErrs = []; gcp.on('pageerror', (e) => gcErrs.push(e.message));
  await gcp.goto(B + '/print-request?from=library'); await gcp.waitForSelector('#pf');
  ok(await txt(gcp, '#pf [type=submit]') === 'Войти и оставить заявку', 'гость: «Войти и оставить заявку»');
  await gcp.fill('#pf [name=count]', '4'); await gcp.fill('#pf [name=country]', 'Таиланд'); await gcp.fill('#pf [name=city]', 'Чиангмай'); await gcp.fill('#pf [name=comment]', 'для клуба');
  await gcp.click('#pf [type=submit]');
  await gcp.waitForSelector('#f1'); await gcp.fill('#f1 [name=email]', 'run-c@example.org'); await gcp.click('#f1 [type=submit]');
  await gcp.waitForSelector('#f2'); const code = (await gcp.locator('.notice.demo b').last().innerText()).trim();
  await gcp.fill('#f2 [name=code]', code); await gcp.click('#f2 [type=submit]');
  await gcp.waitForSelector('#f3'); await gcp.fill('#f3 [name=name]', 'Гость В'); await gcp.click('#f3 [type=submit]');
  await gcp.waitForSelector('#pf'); await gcp.waitForTimeout(200);
  ok(new URL(gcp.url()).pathname.endsWith('/print-request'), 'после входа — снова страница печатных колод');
  const vals = await gcp.evaluate(() => ['count', 'country', 'city', 'comment'].map((n) => document.querySelector(`#pf [name=${n}]`).value));
  ok(JSON.stringify(vals) === JSON.stringify(['4', 'Таиланд', 'Чиангмай', 'для клуба']), `введённое вернулось в форму: ${vals.join(' / ')}`);
  ok(rowsOf('run-c@example.org').length === 0, 'анонимной отправки не было — заявки до нажатия нет');
  await gcp.click('#pf [type=submit]'); await gcp.waitForSelector('.pr-state:not([hidden])');
  ok(await txt(gcp, '.pr-st-head') === 'Вы оставили заявку на 4 колоды', 'после входа заявка на 4 колоды');
  // смена аккаунта в той же вкладке: Б видит своё, не чужое
  await GC.request.post(B + '/api/auth/logout', { headers: H });
  { const r1 = await (await GC.request.post(B + '/api/auth/request', { headers: H, data: { email: 'run-b@example.org' } })).json(); await GC.request.post(B + '/api/auth/verify', { headers: H, data: { email: 'run-b@example.org', code: r1.demoCode } }); }
  await gcp.goto(B + '/print-request?from=menu'); await gcp.waitForSelector('.pr-state:not([hidden])');
  ok(await txt(gcp, '.pr-st-head') === 'Вы оставили заявку на 3 колоды' && await gaugeN(gcp) === '9', 'смена аккаунта: блок Б (3), общий итог 9');

  // ---------- 4. Запрос подтверждения: предпросмотр, отмена, отправка ----------
  await adminDecks();
  await ap.click('[data-act=ask]'); await ap.waitForSelector('[data-preview=ask]');
  const pvTxt = await txt(ap, '[data-preview=ask]');
  ok(/Цена за колоду 1 400 ₽/.test(pvTxt) && /Колод в заявках 9/.test(pvTxt) && /Получателей 3/.test(pvTxt), `предпросмотр: цена 1 400 ₽, 9 колод, 3 получателя`);
  await ap.click('[data-act=cancel]'); await ap.waitForSelector('[data-act=ask]');
  ok(db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'print_decks'").get().n === 0, 'отмена предпросмотра — без отправки');
  await ap.click('[data-act=ask]'); await ap.waitForSelector('[data-preview=ask]');
  await ap.selectOption('#pr-ask-price', '1200'); await ap.waitForTimeout(300);
  ok(/от 50 подтверждённых колод/.test(await txt(ap, '[data-preview=ask]')), 'при 1 200 ₽ виден требуемый объём — 50 колод');
  await ap.selectOption('#pr-ask-price', '1400'); await ap.waitForTimeout(300);
  await ap.evaluate(() => { const b = document.querySelector('[data-act=ask-send]'); b.click(); b.click(); });
  await ap.waitForSelector('[data-act=launch]');
  for (const e of [A.email, 'run-b@example.org', 'run-c@example.org']) {
    const b = bellsOf(e);
    ok(b.length === 1 && sp(b[0].title) === 'Цена за колоду — 1 400 ₽. Подтвердите ваш заказ' && b[0].url === `/print-request?run=${runId()}&from=bell#order`, `${e}: одно уведомление «Цена за колоду — 1 400 ₽…» со ссылкой на блок тиража`);
  }
  ok(db.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM notifications WHERE kind = 'print_decks'").get().n === 3, 'рассылка — только подавшим заявку на тираж');

  // ---------- 5. А подтверждает из уведомления ----------
  await A.p.goto(B + bellsOf(A.email)[0].url); await A.p.waitForSelector('#pr-confirm');
  const st = await txt(A.p, '.pr-state');
  ok(st.includes('2 × 1 400 ₽') && st.includes('2 800 ₽') && st.includes('Если тираж вырастет, цена может снизиться') && st.includes('Доставка оплачивается отдельно'), 'блок: 2 × 1 400 ₽, 2 800 ₽, «цена может снизиться», «доставка отдельно»');
  await A.p.evaluate(() => { const b = document.querySelector('#pr-confirm'); b.click(); b.click(); });
  await A.p.waitForFunction(() => /Заказ подтверждён/.test(document.querySelector('.pr-state').innerText));
  ok(await txt(A.p, '.pr-st-head') === 'Заказ подтверждён. Сбор на тираж продолжается', 'после подтверждения — «Заказ подтверждён. Сбор на тираж продолжается»');
  ok(rowsOf(A.email).length === 1 && rowsOf(A.email)[0].agreed_price === 1400, 'одна заявка, согласие — 1 400 ₽ за колоду');
  await A.p.reload(); await A.p.waitForSelector('.pr-state:not([hidden])');
  ok(await txt(A.p, '.pr-st-head') === 'Заказ подтверждён. Сбор на тираж продолжается', 'после обновления — то же состояние');
  ok(sp(await A.p.locator('[data-confirmed]').innerText()) === 'подтверждено: 2' && await gaugeN(A.p) === '9', 'шкала: 9 в заявках, рядом «подтверждено: 2»');

  // ---------- 6. Новый участник видит цену сразу и подтверждает одним нажатием ----------
  const D = await person(br, 'run-d@example.org', 'Новый Г');
  await openPage(D);
  await D.p.fill('#pf [name=count]', '5'); await D.p.locator('#pf [name=count]').dispatchEvent('input');
  ok((await txt(D.p, '#pf-offer')).includes('5 × 1 400 ₽ = 7 000 ₽'), 'новый участник: сумма для выбранного количества');
  ok(await txt(D.p, '#pf [type=submit]') === 'Подтвердить заказ', 'новый участник: «Подтвердить заказ» без ожидания рассылки');
  await D.p.fill('#pf [name=country]', 'Россия'); await D.p.fill('#pf [name=city]', 'Пермь');
  await D.p.evaluate(() => { const f = document.querySelector('#pf'); const b = f.querySelector('[type=submit]'); f.requestSubmit(b); b.click(); });
  await D.p.waitForSelector('.pr-state:not([hidden])');
  ok(rowsOf(D.email).length === 1 && rowsOf(D.email)[0].status === 'confirmed', 'одно нажатие — одна заявка с подтверждением');
  ok(await txt(D.p, '.pr-st-head') === 'Заказ подтверждён. Сбор на тираж продолжается', 'новый участник: «Заказ подтверждён…»');

  // ---------- 7. 40 в заявках, 25 подтверждено ----------
  const more = [];
  const P = async (n, confirm, nm) => { const x = await person(br, `run-${nm}@example.org`, `Участник ${nm}`); more.push(x); const r = await apply(x, n, confirm ? { confirm: true, price: 1400 } : {}); return { x, r }; };
  await P(18, true, 'f'); const Gx = await P(8, false, 'g');
  await adminDecks();
  ok(await sumOf('Колод в заявках') === '40' && await sumOf('Подтверждено колод') === '25', 'сводка: 40 в заявках, 25 подтверждено');
  ok(await ap.locator('[data-act=launch]').isDisabled(), '40/25: «Колоды готовы к печати» недоступна');
  ok(/нужно ещё 5 подтверждённых колод/.test(await txt(ap, '#pr-run-actions')), 'видно, сколько не хватает (5)');
  // ранее подавший заявку Б пополняет тот же тираж
  await Bp.p.goto(B + '/print-request?run=' + runId() + '&from=bell'); await Bp.p.waitForSelector('#pr-confirm'); await Bp.p.click('#pr-confirm');
  await Bp.p.waitForFunction(() => /Заказ подтверждён/.test(document.querySelector('.pr-state').innerText));
  ok(rowsOf('run-b@example.org')[0].status === 'confirmed', 'ранее подавший заявку Б подтвердил в том же тираже: 28');
  await P(1, true, 'h'); await adminDecks();
  ok(await ap.locator('[data-act=launch]').isDisabled(), '29 подтверждённых — запуск недоступен');
  await P(1, true, 'i'); await adminDecks();
  ok(!(await ap.locator('[data-act=launch]').isDisabled()) && /хватает для тиража по 1 400 ₽/.test(await txt(ap, '#pr-run-actions')), '30 — запуск возможен по 1 400 ₽');
  ok((await (await admin.request.get(B + `/api/admin/print-runs/${runId()}/launch-preview`)).json()).price === 1400, '30: цена 1 400 ₽');
  const lp = async () => (await (await admin.request.get(B + `/api/admin/print-runs/${runId()}/launch-preview`)).json()).price;
  await P(19, true, 'j'); ok(await lp() === 1400, '49: 1 400 ₽');
  await P(1, true, 'k'); ok(await lp() === 1200, '50: 1 200 ₽');
  await A.p.goto(B + '/print-request?from=menu'); await A.p.waitForSelector('.pr-state:not([hidden])');
  let ast = await txt(A.p, '.pr-state');
  ok(ast.includes('2 × 1 200 ₽') && ast.includes('2 400 ₽') && ast.includes('до 2 800 ₽'), 'ранняя заявка: 2 400 ₽ без повторного подтверждения, согласие до 2 800 ₽');
  ok(await A.p.locator('#pr-confirm').count() === 0, 'нового подтверждения не требуется');
  await P(49, true, 'l'); ok(await lp() === 1200, '99: 1 200 ₽');
  await P(1, true, 'm'); ok(await lp() === 1000, '100: 1 000 ₽');
  await A.p.reload(); await A.p.waitForSelector('.pr-state:not([hidden])');
  ok((await txt(A.p, '.pr-state')).includes('2 000 ₽'), 'при 100 подтверждённых у ранней заявки — 2 000 ₽');
  await P(5, true, 'n'); ok(await lp() === 1000, '>100: 1 000 ₽');
  await openPage(A);
  ok(await gaugeN(A.p) === '117' && sp(await A.p.locator('[data-confirmed]').innerText()) === 'подтверждено: 105', 'после 100 — фактическое число (117 в заявках), подтверждено отдельно (105)');
  ok(await A.p.locator('.pr-g-fill').evaluate((e) => e.style.width) === '100%', 'шкала заполнена до конца, число — фактическое');

  // ---------- 8. «Написать подтвердившим» ----------
  await adminDecks();
  await ap.click('[data-act=msg]'); await ap.waitForSelector('[data-preview=msg]');
  const confirmedUsers = db.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM print_requests WHERE run_id = ? AND status = 'confirmed'").get(runId()).n;
  ok(sp(await ap.locator('[data-preview=msg] .pr-sum-grid dd').innerText()) === String(confirmedUsers), `предпросмотр: получателей ${confirmedUsers}`);
  await ap.click('[data-act=cancel]');
  ok(bellsOf(A.email, 'Печатные колоды').length === 0, 'отмена — без отправки');
  await ap.click('[data-act=msg]'); await ap.waitForSelector('#pr-msg'); await ap.fill('#pr-msg', 'Сроки печати уточним на этой неделе.');
  await ap.evaluate(() => { const b = document.querySelector('[data-act=msg-send]'); b.click(); b.click(); });
  await ap.waitForSelector('[data-act=launch]');
  ok(bellsOf(A.email, 'Печатные колоды').length === 1 && bellsOf(Gx.x.email, 'Печатные колоды').length === 0 && bellsOf('run-c@example.org', 'Печатные колоды').length === 0, 'сообщение — только подтвердившим, одно (двойное нажатие)');
  ok(bellsOf(A.email, 'Печатные колоды')[0].url === `/print-request?run=${runId()}&from=bell#order`, 'ссылка сообщения — на блок тиража');

  // ---------- 9. «Колоды готовы к печати»: перепроверка после предпросмотра ----------
  await ap.click('[data-act=launch]'); await ap.waitForSelector('[data-preview=launch]');
  const l1 = await txt(ap, '[data-preview=launch]');
  ok(/Подтверждённых колод 105/.test(l1) && /Итоговая цена за колоду 1 000 ₽/.test(l1), 'предпросмотр запуска: 105 колод, 1 000 ₽');
  await P(1, true, 'o'); // состав изменился, пока администратор смотрел
  await ap.click('[data-act=launch-send]'); await ap.waitForSelector('[data-preview=launch] [role=alert]:not([hidden])');
  ok(/Подтверждённых колод 106/.test(await txt(ap, '[data-preview=launch]')), 'изменение после предпросмотра — показан обновлённый итог (106)');
  ok(db.prepare('SELECT status FROM print_runs WHERE id = ?').get(runId()).status === 'confirming', 'тираж не закрыт без повторной проверки');
  const run1 = runId();
  await ap.evaluate(() => { const b = document.querySelector('[data-act=launch-send]'); b.click(); b.click(); });
  await ap.waitForSelector('[data-act=new]');
  ok(db.prepare('SELECT status, final_price, final_decks FROM print_runs WHERE id = ?').get(run1).final_decks === 106, 'тираж зафиксирован: 106 колод по 1 000 ₽');
  const lb = bellsOf(A.email, 'Колоды готовы%');
  ok(lb.length === 1 && sp(lb[0].title) === 'Колоды готовы к печати. Цена снизилась до 1 000 ₽ за колоду', 'А: одно уведомление «Цена снизилась до 1 000 ₽ за колоду»');
  ok(bellsOf(Gx.x.email, 'Колоды готовы%').length === 0 && bellsOf('run-c@example.org', 'Колоды готовы%').length === 0, 'неподтвердившим уведомления о запуске нет');
  ok((await (await Bp.c.request.post(B + '/api/print-request', { headers: H, data: { count: 2, country: 'Россия', city: 'Тверь', key: key() } })).json()).error === 'print_run_closed', 'приём на закрытый тираж закрыт');

  // ---------- 10. Новый сбор; старые уведомления ----------
  await ap.click('[data-act=new]'); await ap.waitForFunction(() => /Тираж 2/.test(document.querySelector('.pr-run h3').innerText));
  await gp.goto(B + '/print-request?from=menu'); await gp.waitForSelector('#pr-gauge .pr-gauge');
  ok(await gaugeN(gp) === '0', 'новый сбор: индикатор с нуля');
  await A.p.goto(B + lb[0].url); await A.p.waitForSelector('.pr-state:not([hidden])');
  const old = await txt(A.p, '.pr-state');
  ok(/^Заказ подтверждён/.test(old) && old.includes('2 × 1 000 ₽') && old.includes('2 000 ₽') && await A.p.locator('#pr-confirm').count() === 0, 'старое уведомление подтвердившего: «Заказ подтверждён», 2 000 ₽');
  const cBell = bellsOf('run-c@example.org')[0];
  const Cx = await person(br, 'run-c@example.org');
  await Cx.p.goto(B + cBell.url); await Cx.p.waitForSelector('.pr-state:not([hidden])');
  ok(await txt(Cx.p, '.pr-st-head') === 'Сбор на этот тираж завершён' && await Cx.p.locator('#pr-confirm').count() === 0 && !/Заказ подтверждён/.test(await txt(Cx.p, '.pr-state')), 'старое приглашение неподтвердившего: завершено, без кнопки и без ложной отметки');
  await adminDecks(`?run=${run1}`);
  ok(await ap.locator('[data-state=in_run]').count() > 0 && await ap.locator('[data-state=lapsed]').count() === 2, 'прошлый тираж доступен: в тираже и вне тиража');
  await Cx.p.goto(B + '/print-request?from=menu'); await Cx.p.waitForSelector('#pf');
  ok(await Cx.p.locator('.pr-state:not([hidden])').count() === 0, 'в новый тираж людей не переносим — у В снова форма');

  // ---------- 11. Повышение цены — только с новым согласием ----------
  const Q = await person(br, 'run-q@example.org', 'Участник Q');
  await apply(Q, 30);
  await admin.request.post(B + `/api/admin/print-runs/${runId()}/ask`, { headers: H, data: { price: 1200 } });
  const qid = rowsOf(Q.email)[0].id;
  await Q.c.request.post(B + `/api/print-request/${qid}/confirm`, { headers: H, data: { price: 1200 } });
  await adminDecks();
  ok(await ap.locator('[data-act=launch]').isDisabled(), 'обещано 1 200 ₽, подтверждено 30: закрыть на 30 по 1 400 ₽ нельзя');
  await ap.click('[data-act=ask]'); await ap.waitForSelector('[data-preview=ask]'); await ap.selectOption('#pr-ask-price', '1400'); await ap.waitForTimeout(300);
  ok(/Цена выше прежнего согласия у 1 чел\./.test(await txt(ap, '[data-preview=ask]')), 'предпросмотр повышения: новое согласие нужно 1 участнику');
  await ap.click('[data-act=ask-send]'); await ap.waitForSelector('[data-act=launch]');
  ok(await ap.locator('[data-act=launch]').isDisabled(), 'до нового согласия колоды по 1 400 ₽ не считаются');
  await Q.p.goto(B + '/print-request?from=menu'); await Q.p.waitForSelector('#pr-confirm');
  ok(/Цена изменилась: 1 400 ₽ за колоду/.test(await txt(Q.p, '.pr-state')), 'участник видит новые условия и кнопку подтверждения');
  await Q.p.click('#pr-confirm'); await Q.p.waitForFunction(() => /Заказ подтверждён/.test(document.querySelector('.pr-state').innerText));
  await adminDecks();
  ok(!(await ap.locator('[data-act=launch]').isDisabled()), 'после нового согласия — запуск по 1 400 ₽');
  await ap.click('[data-act=launch]'); await ap.waitForSelector('[data-act=launch-send]'); await ap.click('[data-act=launch-send]'); await ap.waitForSelector('[data-act=new]');
  const qb = bellsOf(Q.email, 'Колоды готовы%');
  ok(qb.length === 1 && sp(qb[0].title) === 'Колоды готовы к печати. Цена — 1 400 ₽ за колоду', 'цена та же — уведомление без слов о снижении');

  // ---------- 12. Ответственный за печать ----------
  const R = await person(br, 'run-r@example.org', 'Ответственный');
  await admin.request.post(B + '/api/admin/print-staff', { headers: H, data: { email: R.email } });
  await R.p.goto(B + '/print-requests'); await R.p.waitForSelector('.pr-sum-grid');
  ok(await R.p.locator('[data-pr]').count() > 0 && await R.p.locator('[data-act]').count() === 0 && await R.p.locator('text=Написать').count() === 0, 'ответственный видит тираж и заявки, без действий');
  ok((await R.c.request.post(B + `/api/admin/print-runs/${runId()}/ask`, { headers: H, data: { price: 1400 } })).status() === 403, 'ответственный не запрашивает подтверждение (сервер)');
  const anyId = db.prepare('SELECT id FROM print_requests ORDER BY id LIMIT 1').get().id;
  ok((await R.c.request.get(B + `/api/print-requests/${anyId}`)).ok(), 'ответственный: заявка по прямой ссылке');
  await admin.request.post(B + `/api/admin/print-staff/${db.prepare('SELECT id FROM users WHERE email = ?').get(R.email).id}/revoke`, { headers: H, data: {} });
  ok((await R.c.request.get(B + `/api/print-requests/${anyId}`)).status() === 403 && (await R.c.request.get(B + '/api/print-requests')).status() === 403, 'после отзыва: и список, и прямая ссылка закрыты');

  // ---------- 13. Телефон и 320 px (новый сбор) ----------
  await admin.request.post(B + '/api/admin/print-runs/new', { headers: H, data: {} });
  for (const [label, vp] of [['iPhone 13', devices['iPhone 13']], ['320 px', { viewport: { width: 320, height: 640 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }]]) {
    const M = await person(br, `run-m-${label.replace(/\D/g, '')}@example.org`, 'Телефон', vp);
    await openPage(M);
    ok(await noHScroll(M.p), `${label}: форма без горизонтальной прокрутки`);
    const hBtn = await M.p.locator('#pf [type=submit]').evaluate((e) => e.getBoundingClientRect().height);
    ok(hBtn >= 44, `${label}: кнопка не ниже 44 px (${Math.round(hBtn)})`);
    const t0 = await M.p.locator('textarea[name=comment]').evaluate((e) => e.offsetHeight);
    await M.p.fill('textarea[name=comment]', 'длинная строка комментария, которая переносится на телефоне на несколько строк подряд'); await M.p.locator('textarea[name=comment]').dispatchEvent('input');
    ok(await M.p.locator('textarea[name=comment]').evaluate((e) => e.offsetHeight) > t0, `${label}: поле комментария растёт при переносе`);
    await M.p.fill('#pf [name=count]', '1'); await M.p.fill('#pf [name=country]', 'Россия'); await M.p.fill('#pf [name=city]', 'Омск');
    await M.p.click('#pf [type=submit]'); await M.p.waitForSelector('.pr-state:not([hidden])');
    ok(await txt(M.p, '.pr-st-head') === 'Вы оставили заявку на 1 колоду', `${label}: «Вы оставили заявку на 1 колоду»`);
    ok(await M.p.evaluate(() => document.activeElement && document.activeElement.classList.contains('pr-st-head')), `${label}: фокус на блоке`);
    ok(await noHScroll(M.p), `${label}: блок без горизонтальной прокрутки`);
    await M.p.screenshot({ path: OUT + `run-mobile-${label.replace(/\D/g, '') || 'x'}.png`, fullPage: true });
    if (M.errs.length) ok(false, `${label}: ошибки JS ${M.errs.join('; ')}`);
  }
  const AM = await br.newContext({ viewport: { width: 320, height: 640 }, locale: 'ru-RU' });
  await AM.request.post(B + '/api/auth/owner', { headers: H, data: { password: PASS } });
  const amp = await AM.newPage(); await amp.goto(B + '/admin/decks'); await amp.waitForSelector('.pr-sum-grid');
  ok(await noHScroll(amp), 'администратор, 320 px: управление тиражом без горизонтальной прокрутки');
  await amp.screenshot({ path: OUT + 'run-admin-320.png', fullPage: true });

  // ---------- 14. EN ----------
  const EN = await br.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' }); const ep = await EN.newPage();
  await ep.goto(B + '/print-request?from=menu&lang=en'); await ep.waitForSelector('#pr-gauge .pr-gauge');
  const enH = await txt(ep, 'h1');
  ok(enH === 'Printed decks' || enH === 'Печатные колоды', `EN: заголовок «${enH}»`);

  // ---------- 15. Причина 0/2: база прежнего формата с «обработанной» заявкой ----------
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-0of2-'));
  { const o = new DatabaseSync(path.join(dir, 'dcards.sqlite'));
    o.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT UNIQUE, name TEXT NOT NULL, public_name TEXT NOT NULL DEFAULT '', is_demo INTEGER NOT NULL DEFAULT 0, demo_key TEXT UNIQUE, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), last_login_at TEXT);
      CREATE TABLE print_requests (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','quoted','confirmed','done')), is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), count INTEGER, country TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', updated_at TEXT);
      INSERT INTO users (id, email, name, last_login_at) VALUES (1, 'old-done@example.org', 'Прежний', '2026-12-10T00:00:00Z');
      INSERT INTO print_requests (user_id, count, country, city, status) VALUES (1, 2, 'Россия', 'Москва', 'done');`);
    ok(o.prepare("SELECT COALESCE(SUM(count),0) AS n FROM print_requests WHERE status IN ('new','quoted','confirmed') AND is_demo = 0").get().n === 0, '0/2: прежний запрос итога на «обработанной» заявке даёт 0');
    o.close(); }
  const port2 = Number(new URL(B).port) + 500; const B2 = `http://localhost:${port2}`;
  const srv = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, DATA_DIR: dir, PORT: String(port2), ADMIN_PASSWORD: PASS || 'local-check-pass' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(B2 + '/'); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  const O = await br.newContext({ viewport: { width: 1363, height: 936 }, locale: 'ru-RU' });
  await O.request.post(B2 + '/api/auth/owner', { headers: { Origin: B2, 'Content-Type': 'application/json' }, data: { password: PASS || 'local-check-pass' } });
  const op = await O.newPage(); const seen = [];
  for (const q of ['?from=admin', '?from=menu']) { await op.goto(B2 + '/print-request' + q); await op.waitForSelector('#pr-gauge .pr-gauge'); seen.push((await op.locator('[data-decks]').innerText()).trim()); await op.reload(); await op.waitForSelector('#pr-gauge .pr-gauge'); seen.push((await op.locator('[data-decks]').innerText()).trim()); }
  ok(seen.every((v) => v === '2'), `0/2: после переноса «обработанная» заявка в итоге — from=admin и from=menu, с обновлением: ${seen.join(', ')}`);
  srv.kill(); fs.rmSync(dir, { recursive: true, force: true });

  for (const [w, e] of [['А', A.errs], ['Б', Bp.errs], ['гость', gErrs], ['гость→В', gcErrs], ['администратор', aErrs], ['Г', D.errs]]) ok(!e.length, `${w}: без ошибок JS${e.length ? ' — ' + e.join('; ') : ''}`);
  await br.close();
  const f = res.filter((x) => x.startsWith('FAIL')).length;
  console.log(`\n${res.length - f} PASS, ${f} FAIL`);
  process.exit(f ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
