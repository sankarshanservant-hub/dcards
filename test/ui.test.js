// Проверки разметки интерфейса без браузера (отдельный процесс: здесь подставлены минимальные document/localStorage).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

globalThis.document = { documentElement: { lang: 'ru', dataset: {} }, querySelector: () => null, addEventListener() {}, cookie: '' };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { pathname: '/', search: '', hash: '', href: 'http://localhost/' };

test('timeline: подпись — обычный текст, ссылка экранируется', async () => {
  const ui = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'ui.js')).href);
  const html = ui.timeline([{ title: 'A<b>', note: '<img src=x>', state: 'done' }, { title: 'B', note: 'Карта DC-1', href: '/cards/DC-1"x', state: 'todo' }, { title: 'C', note: '', state: 'now' }]);
  assert.ok(html.includes('<b>A&lt;b&gt;</b>'));
  assert.ok(html.includes('&lt;img src=x&gt;') && !html.includes('<img'), 'подпись не превращается в разметку');
  assert.ok(html.includes('<a href="/cards/DC-1&quot;x">Карта DC-1</a>'));
  assert.equal((html.match(/class="small"/g) || []).length, 2, 'пустая подпись не выводится');
});

test('заголовок вкладки — по экрану', async () => {
  const { pageTitle, APP_TITLE } = await import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'util.js')).href);
  assert.equal(pageTitle('Галерея карт'), 'Галерея карт · Dialogue Cards');
  assert.equal(pageTitle('  DC-0001\n  демо '), 'DC-0001 демо · Dialogue Cards', 'пробелы и переносы разметки схлопываются');
  assert.equal(pageTitle(''), APP_TITLE, 'экран без заголовка — название приложения');
  assert.equal(pageTitle(null), APP_TITLE);
  assert.equal(pageTitle('Dialogue Cards'), 'Dialogue Cards', 'главная — без повтора названия');
  assert.equal(pageTitle('Вход в Dialogue Cards'), 'Вход в Dialogue Cards', 'название уже в заголовке — без повтора');
  const long = pageTitle('я'.repeat(200));
  assert.ok(long.length < 100 && long.endsWith('… · Dialogue Cards'), 'длинный заголовок обрезается');
  // роутер ставит заголовок после отрисовки экрана и на «Страница не найдена»
  const fs = require('fs');
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  assert.ok(/document\.title = /.test(app) && (app.match(/setTitle\(\)/g) || []).length >= 3, 'app.js: заголовок вкладки ставит роутер');
});

test('кнопки шапки: область нажатия — не меньше 44 px при любом размере кружка', () => {
  const fs = require('fs');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'app.css'), 'utf8');
  assert.match(css, /--tap:\s*44px/);
  const rule = css.split('\n').find((l) => l.includes('.bell-btn::after'));
  assert.ok(rule, 'накладка области нажатия есть');
  for (const sel of ['.top .lang::after', '.theme-btn::after', '.acct::after', '.bell-btn::after', '.signin-btn::after']) assert.ok(rule.includes(sel), `${sel} — с накладкой`);
  assert.ok(/position:\s*absolute/.test(rule) && rule.includes('var(--tap)'), 'накладка считается от --tap');
});
