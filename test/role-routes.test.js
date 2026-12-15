// Переходы по ролям (15.12.2026): одно правило адреса для всех входов; каждая роль — отдельно (без браузера).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

globalThis.document = { documentElement: { lang: 'ru', dataset: {} }, querySelector: () => null, addEventListener() {}, cookie: '' };
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.location = { pathname: '/', search: '', hash: '', href: 'http://localhost/' };
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'roles.js')).href);

test('гость и новичок — к знакомству или заявке', async () => {
  const { rolePath } = await load();
  for (const roles of [[], ['print']]) {
    assert.equal(rolePath('illustrate', { roles }), '/artist/about');
    assert.equal(rolePath('host', { roles }), '/facilitator/about');
    assert.equal(rolePath('curate', { roles }), '/curator/apply');
  }
});

test('действующая роль — в свой кабинет; другая роль путь не меняет', async () => {
  const { rolePath } = await load();
  assert.equal(rolePath('illustrate', { roles: ['artist'] }), '/artist', 'автор (первая работа отправлена) — в кабинет со статусами');
  assert.equal(rolePath('host', { roles: ['artist'] }), '/facilitator/about', 'роль автора не делает фасилитатором');
  assert.equal(rolePath('curate', { roles: ['artist'] }), '/curator/apply');
  assert.equal(rolePath('host', { roles: ['facilitator'] }), '/facilitator');
  assert.equal(rolePath('illustrate', { roles: ['facilitator'] }), '/artist/about');
  assert.equal(rolePath('curate', { roles: ['curator'] }), '/curator');
  const multi = ['artist', 'facilitator'];
  assert.deepEqual(['illustrate', 'host', 'curate'].map((a) => rolePath(a, { roles: multi })), ['/artist', '/facilitator', '/curator/apply'], 'несколько ролей: по каждой отдельно');
});

test('администратор: кабинеты фасилитатора и куратора у него есть, автором становится как все', async () => {
  const { rolePath } = await load();
  assert.equal(rolePath('host', { roles: ['admin'] }), '/facilitator');
  assert.equal(rolePath('curate', { roles: ['admin'] }), '/curator');
  assert.equal(rolePath('illustrate', { roles: ['admin'] }), '/artist/about');
});

test('из кабинета автора «Предложить иллюстрацию» запускает подачу, а не тот же кабинет', async () => {
  const { rolePath } = await load();
  assert.equal(rolePath('illustrate', { roles: ['artist'], here: '/artist' }), '/artist/submit');
  assert.equal(rolePath('illustrate', { roles: ['artist'], here: '/artist/' }), '/artist/submit');
  assert.equal(rolePath('illustrate', { roles: ['artist'], here: '/library' }), '/artist');
  assert.equal(rolePath('host', { roles: ['facilitator'], here: '/facilitator' }), '/facilitator', 'у фасилитатора «Создать встречу» — своя кнопка кабинета');
});

test('ссылка несёт data-role-go: адрес пересчитывается при нажатии', async () => {
  const { roleLink } = await load();
  assert.match(roleLink('curate'), /^href="\/curator\/apply" data-role-go="curate"$/);
});
