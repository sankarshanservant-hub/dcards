const { demoWhere, demoScope } = require('./demo-scope');
const crypto = require('crypto');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const express = require('express');
const cookieParser = require('cookie-parser');
const multer = require('multer');
const QRCode = require('qrcode');

const config = require('./config');
const db = require('./db');
const auth = require('./auth');
const mail = require('./mail');
const cards = require('./cards');
const collections = require('./collections');
const works = require('./works');
const meetings = require('./meetings');
const community = require('./community');
const push = require('./push');
const bell = require('./bell');
const events = require('./events');
const exchanges = require('./exchanges');
const xhide = require('./xhide');
const xgroups = require('./xgroups');
const personal = require('./personal');
const pcshare = require('./pcshare');
const safe = (fn) => { try { fn(); } catch (e) { console.error('event:', e.message); } }; // событие не должно ломать основное действие
const demo = require('./demo');
const choices = require('./choices');
const places = require('./places');
const curatorInvites = require('./curator-invites');
const guideTexts = require('./guide-texts');
const guide = require('./guide');
const { cityKey } = require('./places-key');
const limits = require('./limits');
const retention = require('./retention');

cards.syncSeed();
// новый пароль владельца в окружении — прежние сессии владельца отзываются (сравнение отпечатков при запуске)
if (auth.checkOwnerPasswordRotation()) console.log('Owner password changed: owner sessions revoked.');
if (config.demoMode) for (const u of auth.DEMO_USERS) auth.demoUser(u.key);

const site = require('./site');
const feedback = require('./feedback');
const userDelete = require('./user-delete');
const app = express();
// Адрес клиента: nginx на этом же сервере (127.0.0.1) дописывает его в X-Forwarded-For; верим только ему,
// иначе первый адрес списка мог бы прислать сам клиент. TRUST_PROXY — для другой схемы (например, контейнер за своим прокси).
app.set('trust proxy', process.env.TRUST_PROXY || 'loopback');
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'",
  });
  next();
});
const r = express.Router();
r.use(site.middleware); // какой вход: dialogue.cards или портал (server/site.js)
r.use(express.json({ limit: '200kb' }));
r.use(cookieParser());
r.use(auth.loadUser);
// Подделка запросов с чужих сайтов (CSRF): изменяющий запрос принимается только со своего сайта — с любого из двух входов
// (dialogue.cards, в том числе www, и портал; site.ownOrigin). Проверяются все изменяющие запросы, а не только пути /api:
// маршруты Express не различают регистр (/API/… — тот же обработчик), и новый маршрут вне /api защищён сразу.
// Браузеры присылают Origin (или хотя бы Sec-Fetch-Site) — чужой источник отклоняется всегда. Запрос с cookie сессии без
// обоих заголовков тоже отклоняется (так поступает только не браузер — а ему cookie сессии ни к чему). Запросы гостей
// без cookie (их узнают по заголовку X-DC-Visitor, который чужая страница прислать не может) работают как раньше.
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
r.use((req, res, next) => {
  if (!MUTATING.has(req.method)) return next();
  const origin = req.get('origin');
  const fetchSite = req.get('sec-fetch-site');
  // свои источники — оба входа (dialogue.cards, в том числе www, и портал) и адрес самого запроса: site.ownOrigin
  if (origin) return site.ownOrigin(req, origin) ? next() : bad(res, 'bad_origin', 403);
  if (fetchSite) return fetchSite === 'same-origin' ? next() : bad(res, 'bad_origin', 403);
  if (req.cookies && req.cookies[auth.COOKIE]) return bad(res, 'bad_origin', 403);
  next();
});
// Гость: случайный идентификатор этого браузера (заголовок X-DC-Visitor) — привязка его обменов, колокольчика, записей.
r.use((req, res, next) => { const v = String(req.get('x-dc-visitor') || ''); req.visitor = /^[A-Za-z0-9-]{16,64}$/.test(v) ? v : null; next(); });
// язык интерфейса вошедшего человека — для push-уведомлений (только ru/en; хранится последний выбранный)
r.use((req, res, next) => { const l = String(req.get('x-dc-lang') || ''); if (req.user && (l === 'ru' || l === 'en') && req.user.lang !== l) { try { db.prepare('UPDATE users SET lang = ? WHERE id = ?').run(l, req.user.id); req.user.lang = l; } catch { /* */ } } next(); });

const VISITOR_RE = /^[A-Za-z0-9-]{16,64}$/;
// ---------- квоты на записи без входа (limits.js): по IP и по браузеру/аккаунту ----------
const { MIN, HOUR, DAY } = limits;
const who = (req) => (req.user ? 'u' + req.user.id : req.visitor || (req.body && typeof req.body.visitorId === 'string' && req.body.visitorId) || (req.body && typeof req.body.deviceId === 'string' && req.body.deviceId) || null);
const Q = {
  exIpH: limits.win(HOUR, 30), exIpD: limits.win(DAY, 150), exWhoH: limits.win(HOUR, 20), exWhoD: limits.win(DAY, 100),     // обмены
  ansIpH: limits.win(HOUR, 60), ansIpD: limits.win(DAY, 300),
  soloIpH: limits.win(HOUR, 120),                                                                                            // «Статистика»: начало одиночной игры                                                               // ответы на обмены
  // комнаты игр: по адресу — с запасом для встречи, где несколько компаний в одной сети и «продолжить компанией» — новая комната
  roomIpH: limits.win(HOUR, 40), roomIpD: limits.win(DAY, 120), roomWhoH: limits.win(HOUR, 10),
  chooseIp: limits.win(HOUR, 120), chooseWho: limits.win(HOUR, 60),                                                         // выбор карты
  chooseIpCard: limits.win(DAY, 20),            // выборов одной карты с одного адреса в сутки, которые идут в общий счёт
  // «Глаз-алмаз» другу и отправленные открытки — свои окна с теми же числами, что у обменов (не съедают квоту обменов)
  eaIpH: limits.win(HOUR, 30), eaIpD: limits.win(DAY, 150), eaWhoH: limits.win(HOUR, 20), eaWhoD: limits.win(DAY, 100),
  eaAnsIpH: limits.win(HOUR, 60), eaAnsIpD: limits.win(DAY, 300),
  pcIpH: limits.win(HOUR, 30), pcIpD: limits.win(DAY, 150), pcWhoH: limits.win(HOUR, 20), pcWhoD: limits.win(DAY, 100),
  // заявки на онлайн-занятия и подписки на встречи без входа: у браузера одна заявка и до 10 подписок, но новый браузер —
  // новый счёт, поэтому ещё и по адресу (с запасом для встречи, где все в одной сети)
  wsIpH: limits.win(HOUR, 20), wsIpD: limits.win(DAY, 60),
  // заявки на печатные колоды (13.12.2026): гость — по адресу; всего — общий потолок в сутки
  prWhoH: limits.win(HOUR, 30), prAllD: limits.win(DAY, 1000),
  subIpH: limits.win(HOUR, 40), subIpD: limits.win(DAY, 150),
  placeIpM: limits.win(MIN, 60), placeIpH: limits.win(HOUR, 600), // подсказки городов при вводе (запрос на каждую букву)
  // изображения к работе (исходники автора, источник сходства) — по человеку
  wfWhoH: limits.win(HOUR, 30), wfWhoD: limits.win(DAY, 120),
  // истории к картам: публикации и правки — по человеку и адресу; жалобы — по человеку/браузеру и адресу
  stWhoH: limits.win(HOUR, 30), stWhoD: limits.win(DAY, 100), stIpH: limits.win(HOUR, 120),
  scWhoH: limits.win(HOUR, 20), scIpH: limits.win(HOUR, 60),
  // запрос кода входа — по адресу посетителя (с запасом на встречу, где все в одной сети); по адресу почты — счёт в auth.js
  codeIpQ: limits.win(15 * MIN, 40), codeIpD: limits.win(DAY, 300),
};
const exchangeQuota = limits.guard((req) => [[Q.exIpH, req.ip], [Q.exIpD, req.ip], [Q.exWhoH, who(req)], [Q.exWhoD, who(req)]]);
const answerQuota = limits.guard((req) => [[Q.ansIpH, req.ip], [Q.ansIpD, req.ip]]);
const roomQuota = limits.guard((req) => [[Q.roomIpH, req.ip], [Q.roomIpD, req.ip], [Q.roomWhoH, who(req)]]);
const eagleQuota = limits.guard((req) => [[Q.eaIpH, req.ip], [Q.eaIpD, req.ip], [Q.eaWhoH, who(req)], [Q.eaWhoD, who(req)]]);
const eagleAnswerQuota = limits.guard((req) => [[Q.eaAnsIpH, req.ip], [Q.eaAnsIpD, req.ip]]);
const postcardQuota = limits.guard((req) => [[Q.pcIpH, req.ip], [Q.pcIpD, req.ip], [Q.pcWhoH, who(req)], [Q.pcWhoD, who(req)]]);
const workshopQuota = limits.guard((req) => (req.user ? [] : [[Q.wsIpH, req.ip], [Q.wsIpD, req.ip]]));
const placeQuota = limits.guard((req) => [[Q.placeIpM, req.ip], [Q.placeIpH, req.ip]]);
const workFileQuota = limits.guard((req) => [[Q.wfWhoH, who(req)], [Q.wfWhoD, who(req)]]);
const subQuota = limits.guard((req) => (req.user ? [] : [[Q.subIpH, req.ip], [Q.subIpD, req.ip]]));
const chooseQuota = limits.guard((req) => [[Q.chooseIp, req.ip], [Q.chooseWho, who(req)]]);
const CODE_RE = /^DC-\d{4,6}$/;
const baseUrl = (req) => req.site.origin; // адрес входа, с которого пришёл человек (server/site.js)
const bad = (res, error, status = 400, extra = {}) => res.status(status).json({ error, ...extra });
const out = (res, result, okStatus = 200) => (result && result.error
  ? bad(res, result.error, result.error === 'not_found' ? 404 : result.error === 'forbidden' ? 403 : 400, result)
  : res.status(okStatus).json(result));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isStaff = (req) => req.has('curator', 'admin');
// Демо-пользователи (тестовый переключатель ролей) работают только с демо-объектами: настоящие карты, работы,
// встречи, люди и сообщения им доступны лишь для просмотра.
const demoOnly = (req, res, isDemoTarget) => {
  if (!req.user || !req.user.is_demo || isDemoTarget) return true;
  bad(res, 'demo_readonly', 403); return false;
};
// Нет такой записи — «не демо»: демо-роль не должна проходить проверку на несуществующем номере.
const isDemoRow = (table, where, val) => { const r = db.prepare(`SELECT is_demo FROM ${table} WHERE ${where} = ?`).get(val); return !!r && !!r.is_demo; };

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 60 * 1024 * 1024, files: 20 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|tiff)$/.test(file.mimetype)),
});
// Работы авторов: только JPEG или PNG (условие проекта); неподходящий файл — понятная ошибка, а не молчаливый пропуск.
// До 10 МиБ на файл (требования для авторов, 03.12.2026); подробная проверка содержимого — server/author-image.js.
// 08.12.2026: тип, который прислал браузер, — не основание отказать. Браузер берёт его из имени файла и настроек системы
// («image/pjpeg», «image/x-png», пустой у файла без расширения), а форма проверяет файл по содержимому — и пропускала его,
// после чего сервер отказывал при каждой попытке. Теперь решает только содержимое (authorImage.check во всех трёх обработчиках);
// заведомо не изображения (тип вроде application/pdf) отклоняются сразу.
const artistUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 20 },
  fileFilter: (req, file, cb) => (/^(image\/[\w.+-]+|application\/octet-stream|)$/i.test(String(file.mimetype || '')) ? cb(null, true) : cb(Object.assign(new Error('bad_image_type'), { code: 'bad_image_type' }))),
});

// ---------- изображения ----------
// Карты: опубликованные — всем; снятые и прежние версии — автору, кураторам и администраторам. Демо — только в демо-режиме.
r.get('/media/:kind(full|thumb)/:file', (req, res) => {
  const file = path.basename(req.params.file);
  const info = cards.mediaInfo(file);
  if (!info) return res.sendStatus(404);
  const publicOk = info.status === 'published' && (!info.is_demo || req.showDemo);
  const privateOk = isStaff(req) || (req.user && info.artist_id === req.user.id);
  if (!publicOk && !privateOk) return res.sendStatus(404);
  res.set('Cache-Control', publicOk && !info.is_demo ? 'public, max-age=86400' : 'private, no-store');
  res.sendFile(path.join(config.mediaDir, req.params.kind, file), (err) => { if (err && !res.headersSent) res.sendStatus(404); });
});
// Работы на рассмотрении: автору, кураторам и администраторам.
r.get('/media/works/:kind(full|thumb)/:file', (req, res) => {
  const file = path.basename(req.params.file);
  if (!works.workMediaAllowed(file, req.user, req.roles)) return res.sendStatus(404);
  res.set('Cache-Control', 'private, no-store');
  res.sendFile(path.join(config.mediaDir, 'works', req.params.kind, file), (err) => { if (err && !res.headersSent) res.sendStatus(404); });
});

// ---------- общее ----------
// Вход по email без подключённой почты возможен только при локальной разработке (код показывается на экране).
// На сервере (NODE_ENV=production) без SMTP он выключен: иначе войти можно было бы под чужим адресом.
const emailLoginEnabled = () => mail.connected() || !config.isProduction;
r.get('/api/config', (req, res) => res.json({
  demoMode: config.demoMode, ownerLogin: auth.ownerLoginOpen(), mailConnected: mail.connected(), emailLogin: emailLoginEnabled(), siteLogin: !!config.siteAuthUrl && req.site.portal, translationConnected: false,
  termsVersion: config.termsVersion, authorTerms: terms.active() ? { active: true, editionId: (terms.current('ru') || {}).id } : { active: false }, basePath: req.site.base, maxCollectionSize: config.maxCollectionSize, languages: meetings.LANGS, meetingConfirm: meetings.confirmOn(),
}));
r.get('/api/me', (req, res) => res.json({ user: auth.publicUser(req.user), demoMode: config.demoMode, showDemo: !!req.showDemo, sessions: req.user ? auth.sessionCount(req.user.id) : 0 }));
r.patch('/api/me', auth.requireUser, (req, res) => {
  // Имя и публичное имя меняются только переданными значениями: пустое имя не затирает сохранённое (05.12.2026).
  const name = String(req.body.name ?? '').trim().slice(0, 100);
  if (!name) return bad(res, 'name_required');
  if (req.body.publicName === undefined) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, req.user.id);
  else db.prepare('UPDATE users SET name = ?, public_name = ? WHERE id = ?').run(name, String(req.body.publicName ?? '').trim().slice(0, 100), req.user.id);
  res.json({ ok: true, user: auth.publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

// ---------- вход ----------
// Ответы входа по коду одинаковы для новых и известных адресов: есть ли аккаунт, видно только после верного кода.
r.post('/api/auth/request', limits.guard((req) => [[Q.codeIpQ, req.ip], [Q.codeIpD, req.ip]]), wrap(async (req, res) => {
  if (!emailLoginEnabled()) return bad(res, 'mail_not_configured', 503);
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!auth.EMAIL_RE.test(email)) return bad(res, 'bad_email');
  const result = await auth.requestCode(email, req.body.lang === 'en' ? 'en' : 'ru');
  if (result.limited) return limits.tooMany(res, result.retryAfter);
  res.json({ sent: result.sent, demo: result.demo, failed: !!result.failed, demoCode: result.code });
}));
r.post('/api/auth/verify', (req, res) => {
  if (!emailLoginEnabled()) return bad(res, 'mail_not_configured', 503);
  const email = String(req.body.email || '').trim().toLowerCase();
  const v = auth.checkCode(email, req.body.code);
  if (v.error) return bad(res, v.error, 401);
  // Вход: email → код. Имя не просим на этом шаге (05.12.2026): новый аккаунт создаётся с пустым именем, и браузер один раз
  // спрашивает «Имя» (needName). Имя известного аккаунта при входе не меняется. Прежние клиенты, приславшие имя, — как раньше.
  if (!auth.consumeCode(v.id)) return bad(res, 'no_code', 401);
  const u = auth.findOrCreateUser(email, req.body.name, req.body.publicName, { allowEmptyName: true });
  auth.issue(res, req, u.id, 'email');
  res.json({ user: auth.publicUser(u), needName: !String(u.name || '').trim() });
});
// Вход общим аккаунтом сайта: браузер передаёт сессию сайта, сервер проверяет её у сайта.
r.post('/api/auth/site', wrap(async (req, res) => {
  const x = await auth.siteLogin(req.body && req.body.session);
  if (x.error) return bad(res, x.error, x.error === 'site_unreachable' ? 502 : 401);
  auth.issue(res, req, x.user.id, 'site');
  res.json({ user: auth.publicUser(x.user) });
}));
// Явная привязка аккаунта сайта к вошедшему аккаунту (владелец, люди с правами): только по нажатию, не по email.
r.post('/api/auth/site/link', auth.requireUser, wrap(async (req, res) => {
  const x = await auth.linkSite(req.user, req.body && req.body.session);
  if (x.error) return bad(res, x.error, x.error === 'site_unreachable' ? 502 : x.error === 'forbidden' ? 403 : x.error === 'site_account_in_use' ? 409 : 401);
  res.json({ ok: true, detached: x.detached, user: auth.publicUser(auth.userById(req.user.id)) });
}));
r.post('/api/auth/owner', (req, res) => {
  if (!auth.ownerLoginOpen()) return bad(res, 'owner_login_closed', 403);
  const c = auth.checkOwnerPassword(req, req.body && req.body.password);
  if (!c.ok) return bad(res, c.error, c.error === 'too_many_attempts' ? 429 : 401);
  const u = auth.ownerUser();
  auth.issue(res, req, u.id, 'password');
  res.json({ user: auth.publicUser(u) });
});
// «?» — вопрос, идея или ошибка из приложения → общая сводка сообщений (server/feedback.js); можно и без входа
r.post('/api/feedback', wrap(async (req, res) => {
  const r2 = await feedback.submit(req.body, { who: req.user ? (req.user.public_name || req.user.name || '') : '', ip: req.ip, origin: baseUrl(req), ua: req.get('user-agent') || '' });
  if (r2.error) return bad(res, r2.error, r2.status || 400);
  res.json(r2);
}));
r.post('/api/auth/logout', (req, res) => { auth.logout(req, res); res.json({ ok: true }); });
// «Выйти на всех устройствах»: все сессии аккаунта, включая эту, перестают действовать.
r.post('/api/auth/logout-all', auth.requireUser, (req, res) => { auth.revokeAll(req.user.id); auth.clear(res); res.json({ ok: true }); });
// Тестовый переключатель ролей (только в демо-режиме). Права всё равно проверяются по ролям демо-пользователя.
r.post('/api/demo/login', wrap(async (req, res) => {
  if (!config.demoMode) return bad(res, 'demo_disabled', 403);
  const u = auth.demoUser(String(req.body.as || ''));
  if (!u) return bad(res, 'unknown_role');
  try { await demo.ensure(); } catch (e) { console.error('demo seed', e); } // демо-данные создаются при первом входе в демо
  auth.issue(res, req, u.id, 'demo');
  res.cookie(auth.DEMO_COOKIE, '1', { sameSite: 'lax', path: auth.cpath(), maxAge: 30 * 24 * 3600 * 1000 });
  res.json({ user: auth.publicUser(u) });
}));
r.post('/api/demo/view', (req, res) => {
  if (!config.demoMode) return bad(res, 'demo_disabled', 403);
  if (req.body.on) res.cookie(auth.DEMO_COOKIE, '1', { sameSite: 'lax', path: auth.cpath(), maxAge: 30 * 24 * 3600 * 1000 });
  else res.clearCookie(auth.DEMO_COOKIE, { path: auth.cpath() });
  res.json({ ok: true });
});

// ---------- карты и обсуждения ----------
r.get('/api/cards', (req, res) => res.json({ cards: cards.listPublished(req.showDemo) }));
r.get('/api/cards/:code', (req, res) => {
  const c = CODE_RE.test(req.params.code) && cards.getPublished(req.params.code, req.showDemo);
  if (!c) return bad(res, 'not_found', 404);
  // Свой ли выбор у этого браузера/аккаунта (visitor — необязательный идентификатор браузера).
  const v = typeof req.query.visitor === 'string' && VISITOR_RE.test(req.query.visitor) ? req.query.visitor : null;
  if (v || req.user) c.chosenByMe = !!choices.mine(c.id ?? db.prepare('SELECT id FROM cards WHERE code = ?').get(c.code).id, v, req.user);
  res.json(c);
});
// Выбор для обсуждения в общей библиотеке («Вдвоём», «В группе»): без входа; в общий счёт — только явный выбор, один раз.
const publishedCardRow = (req) => {
  const row = CODE_RE.test(req.params.code) && db.prepare('SELECT * FROM cards WHERE code = ?').get(req.params.code);
  return row && row.status === 'published' && (!row.is_demo || req.showDemo) ? row : null;
};
r.post('/api/cards/:code/choose', chooseQuota, (req, res) => {
  const row = publishedCardRow(req); if (!row) return bad(res, 'not_found', 404);
  const v = visitorFrom(req, res); if (!v) return;
  // идентификатор браузера создаётся свободно: с одного адреса в общий счёт карты идёт не больше 20 выборов в сутки
  res.json(choices.choose(row, v, req.user, () => Q.chooseIpCard.hit(`${req.ip}|${row.id}`)));
});
r.post('/api/cards/:code/unchoose', (req, res) => {
  const row = publishedCardRow(req); if (!row) return bad(res, 'not_found', 404);
  const v = visitorFrom(req, res); if (!v) return;
  res.json(choices.unchoose(row, v, req.user));
});
const publishedCardId = (req) => {
  const row = CODE_RE.test(req.params.code) && db.prepare('SELECT * FROM cards WHERE code = ?').get(req.params.code);
  return row && row.status === 'published' && (!row.is_demo || req.showDemo) ? row.id : null;
};
r.get('/api/cards/:code/comments', (req, res) => {
  const id = publishedCardId(req);
  if (!id) return bad(res, 'not_found', 404); // у снятой карты обсуждение перестаёт быть публичным
  res.json({ comments: community.comments(id, req.user).filter((c) => !c.isDemo || req.showDemo) });
});
r.post('/api/cards/:code/comments', auth.requireUser, (req, res) => {
  const id = publishedCardId(req);
  if (!id) return bad(res, 'not_found', 404);
  out(res, community.addComment(id, req.user, req.body.text), 201);
});
r.delete('/api/comments/:id', auth.requireUser, (req, res, next) => (demoOnly(req, res, isDemoRow('comments', 'id', Number(req.params.id)) || !req.has('admin')) ? next() : undefined), (req, res) => out(res, community.deleteComment(Number(req.params.id), req.user, req.has('admin'))));
r.get('/api/criteria', (req, res) => res.json({ criteria: works.criteriaList() }));
// Справочник причин решения — открытый (список выбора у куратора, результат для автора).
r.get('/api/reasons', (req, res) => res.json({ reasons: reasons.list() }));
// Прежний адрес условий: после публикации соглашения с авторами — действующая редакция, иначе прежний черновик.
r.get('/api/terms', (req, res) => { const ed = terms.active() && terms.current('ru'); res.json(ed ? { version: ed.version, draft: false, publishedAt: ed.published_at, url: '/terms/authors' } : { version: config.termsVersion, draft: true }); });
// ---------- соглашение с авторами (25.11.2026) ----------
const terms = require('./terms');
// действующая редакция (если опубликована) — на языке читателя или русский оригинал, пока перевод на проверке
r.get('/api/terms/authors', (req, res) => { const e = terms.forReader(req.query.lang === 'en' ? 'en' : 'ru'); res.set('Cache-Control', 'no-store').json({ active: terms.active(), edition: e }); });
// конкретная редакция (например, принятая автором) — опубликованные открыты, черновики — только администрации
r.get('/api/terms/editions/:id', (req, res) => { const e = terms.editionText(req.params.id, req.user, req.has && req.has('admin')); if (!e) return bad(res, 'not_found', 404); res.json({ edition: e }); });
r.post('/api/artist/consent', auth.requireUser, (req, res) => { const b = req.body || {}; out(res, terms.accept(req.user, { editionId: b.editionId, purpose: b.purpose, target: b.target }), 201); });
r.get('/api/artist/consents', auth.requireUser, (req, res) => res.json({ consents: terms.mine(req.user.id) }));

// ---------- подборка на встрече (участник, без аккаунта) ----------
function loadCollection(req, res) {
  const found = collections.getPublic(String(req.params.slug), req.showDemo);
  if (!found) { bad(res, 'not_found', 404); return null; }
  return found;
}
function visitorFrom(req, res) {
  const v = req.body && req.body.visitorId;
  if (typeof v !== 'string' || !VISITOR_RE.test(v)) { bad(res, 'bad_visitor'); return null; }
  return v;
}
function roundFrom(req, res) {
  const n = Number(req.body && req.body.round);
  if (!Number.isInteger(n) || n < 1 || n > config.maxRounds) { bad(res, 'bad_round'); return null; }
  return n;
}
r.get('/api/c/:slug', (req, res) => { const f = loadCollection(req, res); if (f) res.json(f.data); });
r.post('/api/c/:slug/visit', (req, res) => {
  const f = loadCollection(req, res); if (!f) return;
  const v = visitorFrom(req, res); if (!v) return;
  collections.recordVisit(f.col, v);
  res.json(collections.visitorState(f.col, v));
});
r.post('/api/c/:slug/select', (req, res) => {
  const f = loadCollection(req, res); if (!f) return;
  const v = visitorFrom(req, res); if (!v) return;
  const round = roundFrom(req, res); if (!round) return;
  const x = collections.select(f.col, v, String(req.body.code || ''), round, req.user);
  if (x.error) return bad(res, x.error);
  res.json({ ...collections.visitorState(f.col, v), notCounted: x.notCounted || null });
});
r.post('/api/c/:slug/unselect', (req, res) => {
  const f = loadCollection(req, res); if (!f) return;
  const v = visitorFrom(req, res); if (!v) return;
  const round = roundFrom(req, res); if (!round) return;
  collections.unselect(f.col, v, round);
  res.json(collections.visitorState(f.col, v));
});
r.get('/api/c/:slug/qr.:fmt(svg|png)', wrap(async (req, res) => {
  const f = loadCollection(req, res); if (!f) return;
  const url = `${site.shareUrl()}/s/${f.col.slug}`; // QR — для других людей: dialogue.cards
  const opts = { errorCorrectionLevel: 'M', margin: 2, color: { dark: '#0f1430', light: '#ffffff' } };
  if (req.params.fmt === 'svg') return res.type('image/svg+xml').send(await QRCode.toString(url, { ...opts, type: 'svg' }));
  const size = Math.min(Math.max(Number(req.query.size) || 1024, 256), 2048);
  if (req.query.download) res.attachment(`dialogue-cards-${f.col.slug}.png`);
  res.type('png').send(await QRCode.toBuffer(url, { ...opts, width: size }));
}));

// ---------- встречи (публично) ----------
// Справочник городов для подписки на новые встречи — открытый, только названия (без пояса и координат).
r.get('/api/places/search', placeQuota, (req, res) => res.json({ places: req.query.suggest ? places.suggest(String(req.query.q || '').slice(0, 80)) : places.search(String(req.query.q || '').slice(0, 80), String(req.query.country || '').slice(0, 80)) }));
r.get('/api/meetings/places', (req, res) => res.json({ places: meetings.places(req.showDemo) }));
r.get('/api/meetings', (req, res) => res.json({ dates: meetings.upcoming({ country: req.query.country, city: req.query.city, mode: req.query.mode, language: req.query.language, from: req.query.from }, req.showDemo) }));
// Подписки на новые встречи (22.11.2026): аккаунт или гость (этот браузер)
const msubs = require('./meeting-subs');
// Предварительные заявки на онлайн-занятия (28.11.2026): без регистрации; повтор — та же заявка.
const workshops = require('./workshops');
const stats = require('./stats');
// «Статистика»: одиночная игра открыта (на сервере у неё нет записи — только этот счётчик, без текстов и выборов)
r.post('/api/stats/solo', limits.guard((req) => [[Q.soloIpH, req.ip]]), (req, res) => out(res, stats.soloStarted(req.user, req.visitor, req.body)));
r.get('/api/workshops/mine', (req, res) => res.json({ request: workshops.mine(req.user, req.visitor) }));
r.post('/api/workshops', workshopQuota, (req, res) => { if (!req.user && !req.visitor) return bad(res, 'bad_visitor'); out(res, workshops.submit(req.user, req.visitor, req.body || {}), 201); });
// Отзывы о проекте и о прошедших встречах (12.12.2026): без регистрации, закрытые. С одного адреса — 10 в час и 40 в сутки,
// на одну дату с адреса — 5 в сутки; с браузера — 10 в час.
const siteReviews = require('./site-reviews');
Object.assign(Q, { sfIpH: limits.win(HOUR, 10), sfIpD: limits.win(DAY, 40), sfIpDate: limits.win(DAY, 5), sfWhoH: limits.win(HOUR, 10) });
// id даты — целое число или строка из цифр; пусто — отзыв о проекте; иначе — -1 (не найдено)
const feedbackDateId = (v) => (v == null || v === '' ? null : (typeof v === 'number' && Number.isInteger(v) && v > 0 && v < 1e9) || /^\d{1,9}$/.test(String(v)) ? Number(v) : -1);
const siteFeedbackQuota = limits.guard((req) => {
  const d = feedbackDateId((req.body || {}).dateId);
  return [[Q.sfIpH, req.ip], [Q.sfIpD, req.ip], [Q.sfWhoH, who(req)], ...(d ? [[Q.sfIpDate, `${req.ip}|${d}`]] : [])];
});
r.get('/api/site-feedback/meeting/:id', (req, res) => out(res, siteReviews.meetingInfo(idOf(req.params.id), req.showDemo)));
// QR ссылки на отзыв о встрече — для других людей, поэтому на нейтральный адрес (site.shareUrl).
r.get('/api/site-feedback/meeting/:id/qr.svg', wrap(async (req, res) => {
  const d = siteReviews.openDate(idOf(req.params.id), req.showDemo);
  if (!d) return bad(res, 'not_found', 404);
  res.type('image/svg+xml').send(await QRCode.toString(`${site.shareUrl()}/feedback/m/${d.id}`, { type: 'svg', errorCorrectionLevel: 'M', margin: 2, color: { dark: '#0f1430', light: '#ffffff' } }));
}));
r.post('/api/site-feedback', siteFeedbackQuota, (req, res) => {
  const b = req.body || {};
  if (typeof b.text !== 'string' || (b.name != null && typeof b.name !== 'string')) return bad(res, 'site_feedback_empty');
  const d = feedbackDateId(b.dateId);
  if (d === -1 || d === 0) return bad(res, 'not_found', 404);
  out(res, siteReviews.submit({ user: req.user, visitor: req.visitor, showDemo: req.showDemo }, { dateId: d, name: b.name, text: b.text, publicOk: b.publicOk === true }), 201);
});
// Раздел «Отзывы»: опубликованные администратором отзывы с разрешением участника (читать можно без входа)
r.get('/api/site-feedback/public', (req, res) => res.json({ items: siteReviews.publicList(req.showDemo) }));
const subWho = (req, res) => { if (!req.user && !req.visitor) { bad(res, 'bad_visitor'); return false; } return true; };
r.get('/api/meeting-subs', (req, res) => res.json({ subs: msubs.list(req.user, req.visitor) }));
r.post('/api/meeting-subs', subQuota, (req, res) => { if (subWho(req, res)) out(res, msubs.create(req.user, req.visitor, req.body || {}), 201); });
r.patch('/api/meeting-subs/:id', (req, res) => { if (subWho(req, res)) out(res, msubs.update(req.user, req.visitor, req.params.id, req.body || {})); });
r.delete('/api/meeting-subs/:id', (req, res) => { if (subWho(req, res)) out(res, msubs.remove(req.user, req.visitor, req.params.id)); });
r.get('/api/meetings/dates/:id', (req, res) => {
  const d = meetings.datePublic(Number(req.params.id), req.showDemo, req.user ? { id: req.user.id, isAdmin: req.has('admin') } : null);
  if (!d) return bad(res, 'not_found', 404);
  res.json(d);
});
// Запись на встречу без аккаунта: с одного адреса — 20 в час и 60 в сутки, на одну дату — 8 в сутки; на дату всего — 60 в час.
Object.assign(Q, { regIpH: limits.win(HOUR, 20), regIpD: limits.win(DAY, 60), regIpDate: limits.win(DAY, 8), regDate: limits.win(HOUR, 60), regConfirm: limits.win(HOUR, 30) });
const registerQuota = limits.guard((req) => [[Q.regIpH, req.ip], [Q.regIpD, req.ip], [Q.regIpDate, `${req.ip}|${req.params.id}`], [Q.regDate, String(req.params.id)]]);
r.post('/api/meetings/dates/:id/register', registerQuota, wrap(async (req, res) => {
  const r0 = await meetings.register(Number(req.params.id), { ...(req.body || {}), userId: req.user && !req.user.is_demo ? req.user.id : null, visitorId: req.visitor }, baseUrl(req), req.body.lang === 'en' ? 'en' : 'ru');
  if (r0.ok) safe(() => events.registered(r0.token));
  out(res, r0, 201);
}));
// Подтверждение записи по ссылке из письма: место занимается сейчас.
r.post('/api/registrations/confirm', limits.guard((req) => [[Q.regConfirm, req.ip]]), wrap(async (req, res) => {
  const x = await meetings.confirmRegistration((req.body || {}).token, baseUrl(req));
  if (x.ok && x.created) safe(() => events.registered(x.token));
  out(res, x);
}));
r.get('/api/registrations/:token', (req, res) => {
  const x = meetings.registrationByToken(String(req.params.token));
  if (!x) return bad(res, 'not_found', 404);
  res.json(x);
});
r.get('/api/registrations/:token/ics', (req, res) => {
  const ics = meetings.icsByToken(String(req.params.token), baseUrl(req), req.query.lang === 'en' ? 'en' : 'ru');
  if (!ics) return bad(res, 'not_found', 404);
  res.set('Content-Type', 'text/calendar; charset=utf-8').set('Content-Disposition', 'attachment; filename="dialogue-flow.ics"').set('Cache-Control', 'no-store').send(ics);
});
r.post('/api/registrations/:token/cancel', (req, res) => { const r0 = meetings.cancelByToken(String(req.params.token)); if (r0.ok && !r0.already) safe(() => events.registrationCancelled(String(req.params.token))); out(res, r0); });

// ---------- автор ----------
// Роль автора выдаётся автоматически при первой подаче работ (правила выдачи ролей ещё уточняются).
r.get('/api/artist/works', auth.requireUser, (req, res) => res.json({ works: works.myWorks(req.user.id), cards: works.myCards(req.user.id), criteria: works.criteriaList() }));
// повторная подача (15.12.2026): что уже пройдено — только про себя, без кэша
r.get('/api/artist/submit-state', auth.requireUser, (req, res) => { res.set('Cache-Control', 'no-store'); res.json(works.submitState(req.user)); });
r.post('/api/artist/works', auth.requireUser, artistUpload.array('images', 20), wrap(async (req, res) => {
  const notes = [].concat(req.body.notes || []);
  const result = await works.submit(req.user, req.files || [], { termsAccepted: req.body.termsAccepted === 'true', termsVersion: req.body.termsVersion, notes, clientKey: req.body.clientKey, part: req.body.part, consentId: req.body.consentId });
  if (!result.error) auth.grant(req.user.id, 'artist');
  // необязательная история создания к каждой карте (по порядку файлов) — хранится у работы, публична только после публикации карты
  if (!result.error && !result.repeated && !(result.failed && result.failed.length)) { const st = [].concat(req.body.stories || []); if (st.some((x) => String(x || '').trim())) safe(() => stories.attachToWorks(req.user, result.ids, st)); }
  if (!result.error && !result.repeated) safe(() => events.worksQueued(!!req.user.is_demo, req.user.id));
  out(res, result, 201);
}));
// ---------- «Карты с историями» (05.12.2026): публичное чтение, публикация вошедшим, общая проверка кураторами ----------
const stories = require('./stories');
const ID_RE = /^\d{1,12}$/;
const storyQuota = limits.guard((req) => [[Q.stWhoH, who(req)], [Q.stWhoD, who(req)], [Q.stIpH, req.ip]]);
const complaintQuota = limits.guard((req) => [[Q.scWhoH, who(req)], [Q.scIpH, req.ip]]);
r.get('/api/stories', (req, res) => {
  const kind = ['author', 'participants'].includes(req.query.kind) ? req.query.kind : '';
  const all = stories.listCards(req.showDemo);
  res.json({ cards: kind ? all.filter((c) => (kind === 'author' ? c.authorCount : c.participantCount)) : all, items: kind ? stories.feed(req.showDemo, kind) : undefined,
    totals: { author: all.reduce((n, c) => n + c.authorCount, 0), participants: all.reduce((n, c) => n + c.participantCount, 0), cards: all.length } });
});
r.get('/api/stories/mine', auth.requireUser, (req, res) => res.json({ stories: stories.mine(req.user) }));
r.get('/api/stories/:code', (req, res) => { if (!CODE_RE.test(req.params.code)) return bad(res, 'not_found', 404); out(res, stories.cardStories(req.params.code, req.showDemo, req.user)); });
r.post('/api/stories', auth.requireUser, storyQuota, (req, res) => { const b = req.body || {}; if (!CODE_RE.test(String(b.code || ''))) return bad(res, 'not_found', 404); out(res, stories.create(req.user, { code: b.code, text: b.text, clientId: b.clientId, creation: b.creation === true }), 201); });
r.patch('/api/stories/:id', auth.requireUser, storyQuota, (req, res) => { if (!ID_RE.test(req.params.id)) return bad(res, 'not_found', 404); out(res, stories.edit(req.user, req.params.id, (req.body || {}).text)); });
r.delete('/api/stories/:id', auth.requireUser, (req, res) => { if (!ID_RE.test(req.params.id)) return bad(res, 'not_found', 404); out(res, stories.remove(req.user, req.params.id)); });
r.post('/api/stories/:id/complaints', complaintQuota, (req, res) => {
  if (!ID_RE.test(req.params.id)) return bad(res, 'not_found', 404);
  const reporter = req.user ? 'u' + req.user.id : req.visitor ? 'v' + req.visitor : null;
  if (!reporter) return bad(res, 'bad_visitor');
  out(res, stories.complain(reporter, req.params.id, (req.body || {}).reason, req.showDemo), 201);
});
r.get('/api/artist/works/:id/story', auth.requireUser, (req, res) => { if (!ID_RE.test(req.params.id)) return bad(res, 'not_found', 404); out(res, stories.workStory(req.user, req.params.id)); });
r.put('/api/artist/works/:id/story', auth.requireUser, storyQuota, (req, res) => { if (!ID_RE.test(req.params.id)) return bad(res, 'not_found', 404); out(res, stories.saveWorkStory(req.user, req.params.id, (req.body || {}).text)); });
// кураторы (и администрация): общая очередь, жалобы, архив; действия — независимые, результат общий
const storyStaff = auth.requireRole('curator');
const staffDemo = (req) => req.showDemo || !!req.user.is_demo;
r.get('/api/curation/stories', storyStaff, (req, res) => res.json(stories.staffList(['new', 'complaints', 'checked'].includes(req.query.tab) ? req.query.tab : 'new', staffDemo(req), req.query.filter === 'hidden' ? 'hidden' : '')));
r.get('/api/curation/stories/counts', storyStaff, (req, res) => res.json(stories.counts(staffDemo(req))));
r.get('/api/curation/stories/:id/log', storyStaff, (req, res) => { if (!ID_RE.test(req.params.id)) return bad(res, 'not_found', 404); res.json({ log: stories.logOf(req.params.id) }); });
r.post('/api/curation/stories/:id/:action(check|hide|restore|warn|close_complaints)', storyStaff, (req, res) => {
  if (!ID_RE.test(req.params.id)) return bad(res, 'not_found', 404);
  const b = req.body || {};
  const r0 = stories.moderate(req.user, req.params.id, req.params.action, { reason: b.reason, key: b.key, rev: b.rev == null ? null : Number(b.rev) });
  if (r0.error === 'stale') return res.status(409).json(r0);
  out(res, r0);
});
r.post('/api/artist/works/:id/versions', auth.requireUser, artistUpload.single('image'), wrap(async (req, res) => {
  if (!req.file) return bad(res, 'no_image');
  const r0 = await works.addVersion(req.user, Number(req.params.id), req.file, req.body.note, req.body.consentId);
  if (r0.ok) safe(() => events.worksQueued(!!req.user.is_demo, req.user.id));
  out(res, r0);
}));
r.post('/api/artist/cards/:code/replace', auth.requireUser, artistUpload.single('image'), wrap(async (req, res) => {
  if (!req.file) return bad(res, 'no_image');
  const r0 = await works.proposeReplacement(req.user, req.params.code, req.file, { termsAccepted: req.body.termsAccepted === 'true', termsVersion: req.body.termsVersion, note: req.body.note, consentId: req.body.consentId });
  if (r0.id) safe(() => events.worksQueued(!!req.user.is_demo, req.user.id));
  out(res, r0, 201);
}));
r.post('/api/artist/cards/:code/withdraw', auth.requireUser, (req, res) => out(res, works.withdrawCard(req.user, req.params.code)));
r.post('/api/artist/cards/:code/versions/:vid/revoke', auth.requireUser, (req, res) => out(res, works.revokeOldVersion(req.user, req.params.code, req.params.vid)));
r.post('/api/artist/works/:id/withdraw', auth.requireUser, (req, res) => out(res, works.withdrawWork(req.user, Number(req.params.id))));
// ---------- изменения в коллекции: история для фасилитаторов ----------
const collection = require('./collection');
const printRequests = require('./print-requests');
const directPublish = require('./direct-publish');
const announcements = require('./announcements');
r.get('/api/fac/changes', auth.requireUser, (req, res) => { if (!req.has('facilitator') && !req.has('admin')) return bad(res, 'forbidden', 403); res.json({ changes: collection.history(req.showDemo), unseen: collection.unseen(req.user.id, req.showDemo), unreadRemoved: db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND kind = 'collection_removed' AND read_at IS NULL").get(req.user.id).n }); });
r.post('/api/fac/changes/seen', auth.requireUser, (req, res) => { if (!req.has('facilitator') && !req.has('admin')) return bad(res, 'forbidden', 403); res.json(collection.markSeen(req.user.id)); });
r.get('/api/works/:id', auth.requireUser, (req, res) => {
  const id = Number(req.params.id);
  if (!works.canSee(req.user, req.roles, id)) return bad(res, 'not_found', 404);
  res.json(works.detail(id, req.user, req.roles));
});

// ---------- кураторы ----------
const curator = auth.requireRole('curator');
r.get('/api/curation/queue', curator, (req, res) => res.json({ queue: works.queue(demoScope(req)), recent: works.recentDecided(demoScope(req)), criteria: works.criteriaList(), me: req.user.id,
  // открытые пересмотры — в общей очереди «На рассмотрении» с пометкой «На повторной проверке»
  reviews: require('./reviews').queue(demoScope(req)).map((x) => ({ reviewId: x.id, status: x.status, createdAt: x.created_at, work: works.detail(x.work_id, req.user, ['curator']) })).map((x) => ({ ...x, work: { ...x.work, versions: undefined, history: undefined, review: undefined } })) }));
r.use('/api/curation/works/:id', (req, res, next) => (demoOnly(req, res, isDemoRow('works', 'id', Number(req.params.id))) ? next() : undefined));
r.post('/api/curation/works/:id/decide', curator, (req, res) => {
  const result = works.decide(req.user, Number(req.params.id), req.body || {});
  if (result.decisionId && !result.recommended) { push.onWorkDecision(result.decisionId).catch(() => {}); safe(() => events.workDecided(result.decisionId)); } // автору — о возврате или отклонении
  if (result.recommended) safe(() => events.workRecommended(Number(req.params.id), req.user.id));
  out(res, result);
});
r.post('/api/curation/works/:id/discuss', curator, (req, res) => { const r0 = works.discuss(req.user, Number(req.params.id), req.body.question ?? req.body.comment); if (r0.ok) safe(() => events.workDiscussed(Number(req.params.id), req.user.id)); out(res, r0); });
r.post('/api/curation/works/:id/vote', curator, (req, res) => out(res, works.vote(req.user, Number(req.params.id), req.body.vote, req.body.comment)));

// ---------- чаты: общий и ролевые; сообщения с изображениями; «Медиа» ----------
const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 6 },
  fileFilter: (req, file, cb) => (/^image\/(jpeg|png|webp)$/.test(file.mimetype) ? cb(null, true) : cb(Object.assign(new Error('bad_image_type'), { code: 'bad_image_type' }))),
});
const CHAT_DIR = path.join(config.mediaDir, 'chat');
for (const d of ['full', 'thumb']) fs.mkdirSync(path.join(CHAT_DIR, d), { recursive: true });
async function chatImage(buf) {
  const meta = await sharp(buf).metadata();
  if (!meta.width || !meta.height) throw Object.assign(new Error('bad_image_type'), { code: 'bad_image_type' });
  const name = `${crypto.randomBytes(12).toString('base64url')}.webp`;
  const full = await sharp(buf).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toBuffer({ resolveWithObject: true });
  await sharp(buf).rotate().resize({ width: 360, withoutEnlargement: true }).webp({ quality: 78 }).toFile(path.join(CHAT_DIR, 'thumb', name));
  fs.writeFileSync(path.join(CHAT_DIR, 'full', name), full.data);
  return { file: name, width: full.info.width, height: full.info.height };
}
// ---------- пересмотр решений и изображения к работе (03.12.2026) ----------
const reviews = require('./reviews');
const reasons = require('./reasons');
const idOf = (v) => (/^\d{1,9}$/.test(String(v)) ? Number(v) : 0);
// Изображения к работе: автор — исходники к ответу, пересмотру, обращению; куратор и администратор — источник сходства (№ 2/3).
// Тип — по содержимому (sharp), сохраняется своё перекодированное изображение без метаданных.
r.post('/api/works/:id/files', auth.requireUser, workFileQuota, chatUpload.array('images', 6), wrap(async (req, res) => {
  const id = idOf(req.params.id);
  const w = id && db.prepare('SELECT artist_id, is_demo FROM works WHERE id = ?').get(id);
  if (!w || !works.canSee(req.user, req.roles, id)) return bad(res, 'not_found', 404);
  if (req.user.is_demo && !w.is_demo) return bad(res, 'demo_readonly', 403);
  const purpose = w.artist_id === req.user.id ? 'author' : 'similarity';
  if (purpose === 'similarity' && !req.has('curator', 'admin')) return bad(res, 'not_found', 404);
  if (!(req.files || []).length) return bad(res, 'no_images');
  const ids = [];
  for (const f of req.files) ids.push(reviews.addFile(req.user, id, purpose, await chatImage(f.buffer)));
  res.status(201).json({ files: reviews.filesOut(id, ids) });
}));
r.get('/api/works/:id/files/:kind(full|thumb)/:file', auth.requireUser, (req, res) => {
  const id = idOf(req.params.id); const file = path.basename(String(req.params.file));
  if (!id || !works.canSee(req.user, req.roles, id) || !reviews.fileOfWork(id, file)) return bad(res, 'not_found', 404);
  res.set('Cache-Control', 'private, no-cache');
  res.sendFile(path.join(CHAT_DIR, req.params.kind, file), (e) => { if (e && !res.headersSent) res.sendStatus(404); });
});
r.post('/api/artist/works/:id/reply', auth.requireUser, (req, res) => out(res, works.reply(req.user, idOf(req.params.id), req.body || {})));
r.post('/api/artist/works/:id/review-request', auth.requireUser, (req, res) => {
  const r0 = reviews.request(req.user, idOf(req.params.id), req.body || {});
  if (r0.ok && !r0.repeated) safe(() => events.reviewRequested(r0.id));
  out(res, r0, 201);
});
r.post('/api/artist/works/:id/appeal', auth.requireUser, (req, res) => {
  const r0 = reviews.appeal(req.user, idOf(req.params.id), req.body || {});
  if (r0.ok && !r0.repeated) safe(() => events.appealCreated(r0.id));
  out(res, r0, 201);
});
const reviewDemo = (req, res, next) => (demoOnly(req, res, isDemoRow('reviews', 'id', idOf(req.params.id))) ? next() : undefined);
r.post('/api/curation/reviews/:id/vote', auth.requireRole('curator'), reviewDemo, (req, res) => {
  const r0 = reviews.vote(req.user, idOf(req.params.id), req.body || {});
  if (r0.finished) safe(() => events.reviewFinished(r0.finished.reviewId));
  else if (r0.escalated) safe(() => events.reviewEscalated(idOf(req.params.id)));
  out(res, r0);
});
r.post('/api/curation/reviews/:id/note', auth.requireRole('curator'), reviewDemo, (req, res) => out(res, reviews.note(req.user, idOf(req.params.id), (req.body || {}).text)));
const roomGuard = (req, res, next) => {
  const room = req.params.room;
  const owner = community.dmOwner(room);
  if (owner) { // личная переписка с администрацией: сам участник или администратор
    if (owner !== req.user.id && !req.has('admin')) return bad(res, 'forbidden', 403);
    if (!db.prepare('SELECT id FROM users WHERE id = ?').get(owner)) return bad(res, 'not_found', 404);
    return next();
  }
  if (!community.ROOMS[room]) return bad(res, 'not_found', 404);
  if (!community.canRoom(room, req.has)) return bad(res, 'forbidden', 403);
  next();
};
// Краткие критерии и полный гайд для авторов (03.12.2026): тексты открыты всем; отметки прочтения — в аккаунте.
const authorGuide = require('./author-guide');
r.get('/api/author/criteria', (req, res) => res.json({ intro: authorGuide.INTRO[req.get('x-dc-lang') === 'en' ? 'en' : 'ru'], sections: authorGuide.sections(req.get('x-dc-lang') === 'en' ? 'en' : 'ru'),
  progress: req.user ? authorGuide.progress(req.user.id) : null }));
r.put('/api/author/criteria/:key', auth.requireUser, (req, res) => {
  const key = String(req.params.key); if (!/^[a-z]{2,20}$/.test(key)) return bad(res, 'not_found', 404);
  out(res, authorGuide.mark(req.user.id, key, (req.body || {}).read !== false));
});
r.get('/api/author/guide', (req, res) => { res.set('Cache-Control', 'no-cache'); res.json(authorGuide.fullGuide()); });
r.get('/guide/authors.docx', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  // имя: латиницей для старых программ и по-русски (filename*) для браузеров
  res.set('Content-Disposition', `attachment; filename="Dialogue_Cards_Guide_Authors.docx"; filename*=UTF-8''${encodeURIComponent('Карты Диалога — гайд для авторов.docx')}`);
  res.type('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  res.sendFile(authorGuide.DOCX);
});
// Утверждённый гайд в PDF — кнопка «Скачать гайд» (07.12.2026); DOCX выше работает по прежнему адресу, кнопкой не предлагается
r.get('/guide/authors.pdf', (req, res) => {
  res.set('Cache-Control', 'no-cache');
  res.set('Content-Disposition', 'attachment; filename="Dialogue_Cards_Author_Guide_RU.pdf"');
  res.type('application/pdf');
  res.sendFile(authorGuide.PDF);
});
r.get('/guide/authors/ship.jpg', (req, res) => { res.set('Cache-Control', 'public, max-age=86400'); res.sendFile(authorGuide.SHIP); });
// Руководство фасилитатора — открытое: скачать может любой.
r.get('/guide/dialogue-flow-guide.docx', (req, res) => {
  const f = guide.docxPath(); if (!f) return bad(res, 'not_found', 404);
  res.set('Cache-Control', 'no-cache');
  res.download(f, 'Dialogue Flow — руководство фасилитатора.docx');
});
r.get('/api/chats', auth.requireUser, (req, res) => res.json({ rooms: community.rooms(req.has, req.user.id, req.showDemo),
  direct: { unread: community.dmUnread(req.user.id), ...(req.has('admin') ? { adminThreads: community.dmUnreadAdmin(req.user.id, req.showDemo) } : {}) } }));
// Личная переписка с администрацией (28.11.2026): участник видит свою; сообщения администрации подписаны «Администрация».
r.get('/api/messages', auth.requireUser, (req, res) => res.json({ room: 'dm-' + req.user.id, messages: community.dmForOwner(req.user.id, req.showDemo), unread: community.dmUnread(req.user.id) }));
r.get('/api/chats/:room', auth.requireUser, roomGuard, (req, res) => res.json({
  messages: community.chat(req.params.room, req.showDemo, { id: req.user.id, isAdmin: req.has('admin') }),
  people: community.people(req.params.room, req.showDemo),
  notify: push.roomMode(req.user.id, req.params.room), rooms: community.rooms(req.has, req.user.id, req.showDemo),
}));
r.post('/api/chats/:room/read', auth.requireUser, roomGuard, (req, res) => res.json(community.markRead(req.user.id, req.params.room, (req.body || {}).lastId)));
r.put('/api/chats/:room/notify', auth.requireUser, roomGuard, (req, res) => out(res, push.setRoomMode(req.user.id, req.params.room, (req.body || {}).mode)));
r.post('/api/chats/:room/messages/:id/restore', auth.requireUser, roomGuard, (req, res) => {
  if (!req.has('admin')) return bad(res, 'forbidden', 403);
  out(res, community.restoreMessage(req.params.room, Number(req.params.id), req.user));
});
r.post('/api/chats/:room/messages/:id/forward', auth.requireUser, roomGuard, (req, res) => {
  const r0 = community.forward(req.params.room, Number(req.params.id), req.user, String((req.body || {}).to || ''));
  if (r0.ok) push.onMessage(r0.id).catch(() => {});
  out(res, r0, 201);
});
r.get('/api/admin/chat-log', auth.requireUser, (req, res) => (req.has('admin') ? res.json({ log: community.modLog() }) : bad(res, 'forbidden', 403)));
// ---------- push-уведомления: подписка по согласию, настройки, проверка ----------
r.get('/api/push', auth.requireUser, (req, res) => res.json({ ...push.status(req.user), demo: !!req.user.is_demo }));
r.post('/api/push/subscribe', auth.requireUser, (req, res) => out(res, push.subscribe(req.user, (req.body || {}).subscription, req.get('user-agent') || '')));
r.post('/api/push/unsubscribe', auth.requireUser, (req, res) => out(res, push.unsubscribe(req.user, (req.body || {}).endpoint)));
r.put('/api/push/prefs', auth.requireUser, (req, res) => { const b = req.body || {}; const patch = {}; for (const k of ['enabled', ...push.CATS]) if (typeof b[k] === 'boolean') patch[k] = b[k]; res.json({ prefs: push.setPrefs(req.user.id, patch) }); });
r.post('/api/push/test', auth.requireUser, wrap(async (req, res) => { const sent = await push.test(req.user); res.json({ sent }); }));
r.post('/api/chats/:room', auth.requireUser, roomGuard, chatUpload.array('images', 6), wrap(async (req, res) => {
  const b = req.body || {};
  if (b.clientId) { const dup = db.prepare('SELECT id FROM chat_messages WHERE user_id = ? AND client_id = ?').get(req.user.id, String(b.clientId).slice(0, 64)); if (dup) return res.status(201).json({ ok: true, id: dup.id, duplicate: true }); }
  const files = [];
  for (const f of req.files || []) files.push(await chatImage(f.buffer));
  const r0 = community.post(req.params.room, req.user, b.text, { files, category: b.category, clientId: b.clientId, replyTo: b.replyTo, mentions: b.mentions });
  if (r0.ok && !r0.duplicate) { push.onMessage(r0.id).catch((e) => console.error('push:', e.message)); safe(() => events.chatMessage(r0.id)); } // в фоне: ответ не ждёт push-сервисов
  out(res, r0, 201);
}));
r.delete('/api/chats/:room/messages/:id', auth.requireUser, roomGuard, (req, res) => out(res, community.deleteMessage(req.params.room, Number(req.params.id), req.user, req.has('admin'), (req.body || {}).reason || req.query.reason)));
r.get('/api/chats/:room/media', auth.requireUser, roomGuard, (req, res) => res.json({ media: community.media(req.params.room, req.showDemo, String(req.query.category || '')) }));
// Файлы вложений — только тем, у кого есть доступ к комнате, и только у неудалённых сообщений (не публичные адреса /media).
r.get('/api/chats/:room/media/:kind(full|thumb)/:file', auth.requireUser, roomGuard, (req, res) => {
  const file = path.basename(req.params.file);
  if (!community.attachmentFile(req.params.room, file)) return bad(res, 'not_found', 404);
  res.set('Cache-Control', 'private, no-cache'); // всегда перепроверять: удалённое сообщение не должно оставаться видимым из кэша
  res.sendFile(path.join(CHAT_DIR, req.params.kind, file));
});

// ---------- фасилитатор: подборки ----------
const fac = auth.requireRole('facilitator');
// «Вопросы для встречи» (11.12.2026): два PDF — на белом и на чёрном фоне; только фасилитаторам (и администрации).
// Вариант — из закрытого списка, путь к файлу из адреса не собирается.
const QUESTIONS_PDF = {
  white: { file: path.join(__dirname, 'data', 'questions-white.pdf'), ascii: 'Dialogue_Flow_Questions_white.pdf', name: 'Вопросы для встречи — белый фон.pdf' },
  black: { file: path.join(__dirname, 'data', 'questions-black.pdf'), ascii: 'Dialogue_Flow_Questions_black.pdf', name: 'Вопросы для встречи — чёрный фон.pdf' },
};
r.get('/guide/questions-:bg(white|black).pdf', fac, (req, res) => {
  const q = QUESTIONS_PDF[req.params.bg];
  res.set('Cache-Control', 'private, no-cache');
  res.set('Content-Disposition', `attachment; filename="${q.ascii}"; filename*=UTF-8''${encodeURIComponent(q.name)}`);
  res.type('application/pdf');
  res.sendFile(q.file);
});
const ownsCollection = (req, id) => collections.ownerOf(id) === req.user.id || (req.has('admin') && (!req.user.is_demo || isDemoRow('collections', 'id', id)));
r.get('/api/collections', fac, (req, res) => res.json({
  collections: collections.listAll(req.has('admin') ? null : req.user.id).filter((c) => (req.user.is_demo ? c.isDemo : !c.isDemo || req.showDemo)), baseUrl: site.shareUrl(),
}));
r.post('/api/collections', fac, (req, res) => res.json({ id: collections.create(req.body && req.body.title, !!(req.body && req.body.isTest), req.user.id, !!req.user.is_demo) }));
r.get('/api/collections/:id', fac, (req, res) => {
  const id = Number(req.params.id);
  if (!collections.exists(id) || !ownsCollection(req, id)) return bad(res, 'not_found', 404);
  const d = collections.adminDetail(id);
  res.json({ ...d, url: `${site.shareUrl()}/s/${d.slug}` });
});
r.patch('/api/collections/:id', fac, (req, res) => {
  const id = Number(req.params.id);
  if (!collections.exists(id) || !ownsCollection(req, id)) return bad(res, 'not_found', 404);
  collections.update(id, req.body || {}); res.json({ ok: true });
});
r.put('/api/collections/:id/cards', fac, (req, res) => {
  const id = Number(req.params.id);
  if (!collections.exists(id) || !ownsCollection(req, id)) return bad(res, 'not_found', 404);
  out(res, collections.setCards(id, req.body && req.body.codes));
});
r.delete('/api/collections/:id', fac, (req, res) => {
  const id = Number(req.params.id);
  if (!collections.exists(id) || !ownsCollection(req, id)) return bad(res, 'not_found', 404);
  collections.remove(id); res.json({ ok: true });
});

// ---------- фасилитатор: встречи ----------
const ownsMeeting = (req, id) => meetings.facilitatorOf(id) === req.user.id || (req.has('admin') && (!req.user.is_demo || isDemoRow('meetings', 'id', id)));
r.get('/api/fac/meetings', fac, (req, res) => res.json({ meetings: meetings.mine(req.user.id) }));
// Отзывы о прошедшей дате встречи — её фасилитатору и администратору; чужая или несуществующая дата — not_found.
r.get('/api/fac/dates/:id/feedback', fac, (req, res) => {
  const id = idOf(req.params.id);
  const row = id && db.prepare('SELECT meeting_id FROM meeting_dates WHERE id = ?').get(id);
  if (!row || !ownsMeeting(req, row.meeting_id)) return bad(res, 'not_found', 404);
  res.json({ items: siteReviews.forDate(id) });
});
// Поиск места/адреса для точки на карте (через сервер; OpenStreetMap Nominatim). Результат подтверждает фасилитатор.
// Правила Nominatim: не чаще 1 запроса в секунду со всего сервера, повторы — из памяти. Поэтому: общая очередь с шагом
// 1,1 с (дольше 10 с ждать — «попробуйте позже»), одинаковые запросы в пути — один запрос, ответы — в памяти на 30 дней
// (до 2000 строк), и лимит на человека — 20 в минуту и 300 в сутки (из памяти — не в счёт).
const GEO_STEP = 1100; const GEO_MAX_WAIT = 10000; const GEO_TTL = 30 * DAY;
const geoCache = new Map(); const geoPending = new Map(); let geoNext = 0;
Object.assign(Q, { geoUserM: limits.win(MIN, 20), geoUserD: limits.win(DAY, 300) });
function geoSlot() { // синхронно: два одновременных запроса не получат одно и то же место в очереди
  const now = Date.now(); const at = Math.max(now, geoNext);
  if (at - now > GEO_MAX_WAIT) return -1;
  geoNext = at + GEO_STEP; return at - now;
}
async function geocodeOnce(q, cc, lang) {
  const wait = geoSlot(); if (wait < 0) throw Object.assign(new Error('busy'), { busy: true });
  if (wait) await new Promise((r2) => setTimeout(r2, wait));
  const url = `${process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org/search'}?${new URLSearchParams({ format: 'jsonv2', limit: '5', q, 'accept-language': lang, ...(cc ? { countrycodes: cc } : {}) })}`;
  const rr = await fetch(url, { headers: { 'User-Agent': 'DialogueCards/1.0 (+https://dialogue.cards/)' }, signal: AbortSignal.timeout(8000) });
  if (!rr.ok) throw new Error('geocoder ' + rr.status);
  return (await rr.json()).slice(0, 5).map((x) => ({ label: String(x.display_name || '').slice(0, 300), lat: Number(x.lat), lng: Number(x.lon) })).filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
}
r.get('/api/places/geocode', fac, wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().replace(/\s+/g, ' ').slice(0, 200); const cc = /^[a-z]{2}$/i.test(req.query.cc || '') ? req.query.cc.toLowerCase() : '';
  const lang = req.query.lang === 'en' ? 'en' : 'ru';
  if (q.length < 3) return res.json({ results: [] });
  const key = `${cc}|${lang}|${q.toLowerCase()}`;
  const hit = geoCache.get(key);
  if (hit && hit.at + GEO_TTL > Date.now()) return res.json({ results: hit.results });
  if (!geoPending.has(key)) { // уже идущий такой же запрос — ждём его, не в счёт
    const wait = limits.take([[Q.geoUserM, 'u' + req.user.id], [Q.geoUserD, 'u' + req.user.id]]);
    if (wait) return limits.tooMany(res, wait);
  }
  try {
    if (!geoPending.has(key)) geoPending.set(key, geocodeOnce(q, cc, lang).finally(() => geoPending.delete(key)));
    const results = await geoPending.get(key);
    geoCache.delete(key); geoCache.set(key, { results, at: Date.now() }); // в конец: давно не нужные уходят первыми
    if (geoCache.size > 2000) geoCache.delete(geoCache.keys().next().value);
    res.json({ results });
  } catch (e) { bad(res, e.busy ? 'geocoder_busy' : 'geocoder_unavailable', 503); }
}));
// Город встречи → часовой пояс (пояс вручную не выбирается). ?city=&country=&placeId=
r.get('/api/places/resolve', fac, (req, res) => res.json(places.resolve({ city: req.query.city, country: req.query.country, placeId: req.query.placeId })));
/**
 * Пояс встречи определяется по городу на сервере; присланный клиентом timezone не используется.
 * При повторе встречи (sameAs) и при сохранении без смены города пояс берётся у исходной встречи.
 */
function meetingPlace(req, existing) {
  const b = req.body || {};
  // онлайн-встреча: города нет, пояс выбирает фасилитатор (время вводится в этом поясе)
  if (b.mode === 'online') return meetings.validTz(String(b.timezone || '')) ? { city: '', country: '', timezone: String(b.timezone) } : { error: 'bad_timezone' };
  const same = (m) => m && cityKey(m.city) === cityKey(b.city) && cityKey(m.country) === cityKey(b.country);
  if (same(existing)) return { city: existing.city, country: existing.country, timezone: existing.timezone };
  const srcId = Number(b.sameAs);
  if (!existing && srcId && meetings.facilitatorOf(srcId) && ownsMeeting(req, srcId)) {
    const src = meetings.oneForEditor(srcId);
    if (same(src)) return { city: src.city, country: src.country, timezone: src.timezone };
  }
  const r = places.resolve({ city: b.city, country: b.country, placeId: b.placeId });
  if (r.status !== 'ok') return { error: r.status === 'empty' ? 'required_fields' : 'city_unresolved', options: r.options || [] };
  return { city: r.place.city, country: r.place.country, timezone: r.place.timezone };
}
r.post('/api/fac/meetings', fac, (req, res) => {
  const pl = meetingPlace(req, null); if (pl.error) return res.status(400).json(pl);
  const r0 = meetings.create(req.user, { ...req.body, ...pl });
  if (r0.id) safe(() => msubs.notifyNew(r0.id)); // подписчикам — о новой встрече
  out(res, r0, 201);
});
r.get('/api/fac/meetings/:id', fac, (req, res) => {
  const id = Number(req.params.id);
  if (!meetings.facilitatorOf(id) || !ownsMeeting(req, id)) return bad(res, 'not_found', 404);
  res.json(meetings.oneForEditor(id));
});
r.put('/api/fac/meetings/:id', fac, (req, res) => {
  const id = Number(req.params.id);
  if (!meetings.facilitatorOf(id) || !ownsMeeting(req, id)) return bad(res, 'not_found', 404);
  const pl = meetingPlace(req, meetings.oneForEditor(id)); if (pl.error) return res.status(400).json(pl);
  const before = db.prepare('SELECT venue, city, country FROM meetings WHERE id = ?').get(id);
  const r0 = meetings.update(id, { ...req.body, ...pl });
  if (r0.ok) safe(() => events.placeChanged(id, before, req.user.id));
  out(res, r0);
});
r.post('/api/fac/meetings/:id/dates', fac, (req, res) => {
  const id = Number(req.params.id);
  if (!meetings.facilitatorOf(id) || !ownsMeeting(req, id)) return bad(res, 'not_found', 404);
  out(res, meetings.addDates(id, req.body || {}));
});
r.post('/api/fac/meetings/:id/publish', fac, (req, res) => {
  const id = Number(req.params.id);
  if (!meetings.facilitatorOf(id) || !ownsMeeting(req, id)) return bad(res, 'not_found', 404);
  const r0 = meetings.setPublished(id, !!req.body.published);
  if (r0.becamePublished) safe(() => msubs.notifyNew(id)); // повторная публикация не дублирует (dedupe по встрече)
  out(res, r0);
});
r.patch('/api/fac/dates/:id', fac, (req, res) => {
  const mid = meetings.meetingOfDate(Number(req.params.id));
  if (!mid || !ownsMeeting(req, mid)) return bad(res, 'not_found', 404);
  const did = Number(req.params.id);
  const was = db.prepare('SELECT status FROM meeting_dates WHERE id = ?').get(did);
  const r0 = meetings.setDate(did, req.body || {});
  if (r0.ok && was && was.status !== 'cancelled' && req.body && req.body.status === 'cancelled') safe(() => events.dateCancelled(did, req.user.id));
  out(res, r0);
});

// ---------- встреча по телефонам (live): пульт фасилитатора и экран участника ----------
const live = require('./live');
const FEEDBACK_DIR = path.join(config.mediaDir, 'feedback');
fs.mkdirSync(FEEDBACK_DIR, { recursive: true });
// Отзыв встречи: аудио или видео. Расширение файла — по проверенному типу (не по имени файла),
// содержимое сверяется с типом по первым байтам.
const FEEDBACK_TYPES = {
  'audio/mpeg': ['.mp3', 'mpeg'], 'audio/mp3': ['.mp3', 'mpeg'], 'audio/aac': ['.aac', 'mpeg'],
  'audio/mp4': ['.m4a', 'mp4'], 'audio/x-m4a': ['.m4a', 'mp4'], 'audio/m4a': ['.m4a', 'mp4'], 'audio/3gpp': ['.3gp', 'mp4'],
  'video/mp4': ['.mp4', 'mp4'], 'video/quicktime': ['.mov', 'mp4'], 'video/3gpp': ['.3gp', 'mp4'],
  'audio/webm': ['.webm', 'webm'], 'video/webm': ['.webm', 'webm'], 'video/x-matroska': ['.mkv', 'webm'],
  'audio/ogg': ['.ogg', 'ogg'], 'video/ogg': ['.ogv', 'ogg'],
  'audio/wav': ['.wav', 'wav'], 'audio/x-wav': ['.wav', 'wav'], 'audio/wave': ['.wav', 'wav'],
  'audio/flac': ['.flac', 'flac'], 'audio/amr': ['.amr', 'amr'],
};
const mediaType = (mime) => String(mime || '').split(';')[0].trim().toLowerCase();
/** Первые байты файла соответствуют заявленному контейнеру. */
function mediaMatches(family, b) {
  const at = (o, str) => b.length >= o + str.length && b.toString('latin1', o, o + str.length) === str;
  switch (family) {
    case 'mpeg': return at(0, 'ID3') || (b.length > 1 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case 'mp4': return ['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip'].some((t) => at(4, t));
    case 'webm': return b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    case 'ogg': return at(0, 'OggS');
    case 'wav': return at(0, 'RIFF') && at(8, 'WAVE');
    case 'flac': return at(0, 'fLaC');
    case 'amr': return at(0, '#!AMR');
    default: return false;
  }
}
function fileHead(file, n = 16) {
  const fd = fs.openSync(file, 'r');
  try { const b = Buffer.alloc(n); return b.subarray(0, fs.readSync(fd, b, 0, n, 0)); } finally { fs.closeSync(fd); }
}
const dropUpload = (req) => { if (req.file && req.file.path) try { fs.rmSync(req.file.path, { force: true }); } catch (e) { console.error('feedback file:', e.message); } };
const feedbackUpload = multer({
  storage: multer.diskStorage({ destination: FEEDBACK_DIR, filename: (req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex') + FEEDBACK_TYPES[mediaType(file.mimetype)][0]) }),
  limits: { fileSize: 80 * 1024 * 1024, files: 1, fields: 10, fieldSize: 64 * 1024 },
  fileFilter: (req, file, cb) => (FEEDBACK_TYPES[mediaType(file.mimetype)] ? cb(null, true) : cb(Object.assign(new Error('bad_media_type'), { code: 'bad_media_type' }))),
});
const liveDevice = (req, res) => { const v = (req.body && req.body.deviceId) || req.query.device; if (typeof v !== 'string' || !VISITOR_RE.test(v)) { bad(res, 'bad_visitor'); return null; } return v; };
const liveDone = (res, r) => { if (r && r.ok && r.sessionId) live.touch(r.sessionId); out(res, r); };
// Начать встречу (12.12.2026): из подборки — { collectionId } (публичная встреча не создаётся); из своей опубликованной встречи —
// { collectionId, meetingDateId } (дата со страницы /m/<id>). Чужая подборка или встреча — not_found, как несуществующая.
const posId = (v) => (Number.isSafeInteger(v) && v > 0 ? v : typeof v === 'string' && /^[1-9]\d{0,15}$/.test(v) ? Number(v) : null);
r.post('/api/fac/live', fac, (req, res) => {
  const body = req.body || {};
  const cid = posId(body.collectionId);
  const col = cid && db.prepare('SELECT slug FROM collections WHERE id = ?').get(cid);
  if (!col || !ownsCollection(req, cid)) return bad(res, 'not_found', 404);
  let meeting = null;
  if (body.meetingDateId != null) {
    const did = posId(body.meetingDateId);
    const m = did && db.prepare(`SELECT m.id, m.mode FROM meeting_dates d JOIN meetings m ON m.id = d.meeting_id
      WHERE d.id = ? AND m.facilitator_id = ? AND m.status = 'published'`).get(did, req.user.id);
    if (!m) return bad(res, 'not_found', 404);
    meeting = { id: m.id, dateId: did, mode: m.mode };
  }
  const x = live.start(cid, req.user, meeting);
  if (x.ok && !x.existing) live.bus.emit('col' + col.slug); // открытые страницы QR узнают о новой встрече
  out(res, x, 201);
});
r.get('/api/fac/live/active', fac, (req, res) => res.json({ session: live.activeOf(req.user.id) }));
r.get('/api/fac/live', fac, (req, res) => res.json({ sessions: live.mine(req.user.id, req.has('admin')) }));
const liveFac = (req, res) => { const s = live.forFacilitator(Number(req.params.id), req.user, req.has('admin')); if (!s) { bad(res, 'not_found', 404); return null; } return s; };
r.get('/api/fac/live/:id', fac, (req, res) => { const s = liveFac(req, res); if (!s) return; const d = req.query.device; if (typeof d === 'string' && VISITOR_RE.test(d)) live.setFacDevice(s, d); res.json(live.panel(live.forFacilitator(s.id, req.user, true))); });
const LIVE_ACTIONS = {
  start_round: (s) => live.startRound(s), advance: (s) => live.advance(s), talk: (s, b) => live.startTalk(s, b.minutes), add_time: (s, b) => live.addTime(s, b.minutes),
  end_round: (s) => live.endRound(s), recall: (s) => live.recall(s), minutes: (s, b) => live.setMinutes(s, b.minutes), end: (s) => live.end(s),
  remove: (s, b) => live.removeMember(s, b.memberId), odd: (s, b) => live.setOddMode(s, b.mode),
};
r.post('/api/fac/live/:id/:action(start_round|advance|talk|add_time|end_round|recall|minutes|end|remove|odd)', fac, (req, res) => {
  const s = liveFac(req, res); if (!s) return;
  const x = LIVE_ACTIONS[req.params.action](s, req.body || {});
  if (x.error) return bad(res, x.error);
  live.touch(s.id); res.json(live.panel(live.forFacilitator(s.id, req.user, true)));
});
r.post('/api/fac/live/:id/self', fac, (req, res) => {
  const s = liveFac(req, res); if (!s) return;
  const d = liveDevice(req, res); if (!d) return;
  live.selfJoin(s, req.user, d, !!(req.body || {}).on); live.touch(s.id); res.json(live.panel(live.forFacilitator(s.id, req.user, true)));
});
r.get('/api/fac/live/:id/feedback/:fid/file', fac, (req, res) => {
  const s = liveFac(req, res); if (!s) return;
  const f = live.feedbackFile(s.id, req.params.fid);
  if (!f || !f.file) return bad(res, 'not_found', 404);
  res.set('Cache-Control', 'private, no-cache'); res.type(f.mime || 'application/octet-stream');
  res.sendFile(path.join(FEEDBACK_DIR, path.basename(f.file)));
});
// Поток событий: при каждом изменении — номер версии; клиент перечитывает состояние. Буферизацию nginx отключаем заголовком.
function liveStream(req, res, sessionId) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  res.flushHeaders();
  const send = (v) => res.write(`data: ${v}\n\n`);
  send(live.version(sessionId));
  const on = (v) => send(v);
  live.bus.on('s' + sessionId, on);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); live.bus.off('s' + sessionId, on); });
}
r.get('/api/fac/live/:id/events', fac, (req, res) => { const s = liveFac(req, res); if (s) liveStream(req, res, s.id); });
r.get('/api/live/:slug/state', (req, res) => {
  const d = liveDevice(req, res); if (!d) return;
  const st = live.participantState(req.params.slug, d);
  if (!st) return bad(res, 'not_found', 404);
  res.set('Cache-Control', 'no-store'); res.json(st);
});
r.get('/api/live/:slug/events', (req, res) => {
  const { s, last } = live.bySlug(req.params.slug);
  const id = s ? s.id : last ? last.id : 0;
  liveStream(req, res, id);
  // новая встреча по этому QR: слушаем и её
  if (!s) { const on = () => res.write('data: new\n\n'); live.bus.on('col' + req.params.slug, on); req.on('close', () => live.bus.off('col' + req.params.slug, on)); }
});
r.post('/api/live/:slug/join', (req, res) => { const d = liveDevice(req, res); if (d) liveDone(res, live.join(req.params.slug, d, (req.body || {}).name, req.user)); });
r.post('/api/live/:slug/leave', (req, res) => { const d = liveDevice(req, res); if (d) liveDone(res, live.leave(req.params.slug, d)); });
r.post('/api/live/:slug/pick', (req, res) => { const d = liveDevice(req, res); if (d) liveDone(res, live.holderPick(req.params.slug, d, (req.body || {}).code)); });
r.post('/api/live/:slug/partner', (req, res) => { const d = liveDevice(req, res); if (d) liveDone(res, live.listenerPick(req.params.slug, d, (req.body || {}).slotId)); });
// Отзыв: сначала проверка встречи и участника (до приёма файла), затем файл; при любой ошибке принятый файл удаляется.
r.post('/api/live/feedback/:id', (req, res, next) => {
  const v = (req.body && req.body.deviceId) || req.query.device || req.visitor;
  if (typeof v !== 'string' || !VISITOR_RE.test(v)) return bad(res, 'bad_visitor');
  const g = live.feedbackAllowed(Number(req.params.id), v);
  if (g.error) return bad(res, g.error, g.status || 400);
  req.liveDevice = v;
  feedbackUpload.single('media')(req, res, (err) => {
    if (!err) return next();
    dropUpload(req);
    bad(res, err.code === 'bad_media_type' ? 'bad_media_type' : err.code === 'LIMIT_FILE_SIZE' ? 'media_too_large' : 'upload_error');
  });
}, (req, res) => {
  let done = false;
  try {
    const b = req.body || {};
    if (b.deviceId !== undefined && b.deviceId !== req.liveDevice) return bad(res, 'bad_visitor');
    let file = null; let mime = null;
    if (req.file) {
      mime = mediaType(req.file.mimetype);
      if (!mediaMatches(FEEDBACK_TYPES[mime][1], fileHead(req.file.path))) return bad(res, 'bad_media_type');
      file = req.file.filename;
    }
    const x = live.feedback(Number(req.params.id), req.liveDevice, { text: b.text, file, mime, mayPublish: b.mayPublish === '1' || b.mayPublish === true });
    if (x.error) return bad(res, x.error, x.status || 400);
    done = true;
    live.touch(Number(req.params.id));
    res.status(201).json({ ok: true });
  } finally { if (!done) dropUpload(req); }
});

// ---------- игры компанией (без фасилитатора): комната по QR/коду ----------
const group = require('./group');
// Код комнаты — 5 символов: неудачные попытки найти комнату с одного адреса ограничены (30 за 10 минут), остальные
// запросы к комнатам — щедро (телефоны компании в одной сети перечитывают состояние после каждого хода).
Object.assign(Q, { roomMiss: limits.win(10 * MIN, 30), roomAny: limits.win(10 * MIN, 3000), roomJoin: limits.win(10 * MIN, 60) });
r.use('/api/group/:code', (req, res, next) => {
  const wait = limits.take([[Q.roomAny, req.ip], ...(req.method === 'POST' && /\/join$/.test(req.path) ? [[Q.roomJoin, req.ip]] : [])]);
  if (wait) return limits.tooMany(res, wait);
  if (!Q.roomMiss.ok(req.ip)) return limits.tooMany(res, Q.roomMiss.retryAfter(req.ip));
  if (!group.room(req.params.code)) { Q.roomMiss.hit(req.ip); return bad(res, 'group_not_found', 404); }
  next();
});
const groupDone = (res, x, status = 200) => { if (x && x.ok && x.id) group.touch(x.id); out(res, x, status); };
r.post('/api/group', roomQuota, (req, res) => { const d = liveDevice(req, res); if (!d) return; const b = req.body || {}; const x = group.create({ format: b.format, deviceId: d, name: b.name, showDemo: req.showDemo, codes: Array.isArray(b.codes) ? b.codes : (b.collection && req.user ? personal.collectionCodes(req.user.id, b.collection) : null), from: typeof b.from === 'string' ? b.from : null }); if (x.fromId) group.touch(x.fromId); out(res, x, 201); });
r.get('/api/group/:code/state', (req, res) => {
  const d = liveDevice(req, res); if (!d) return;
  const st = group.state(req.params.code, d, req.showDemo);
  if (!st) return bad(res, 'group_not_found', 404);
  res.set('Cache-Control', 'no-store'); res.json({ ...st, serverNow: new Date().toISOString() });
});
r.get('/api/group/:code/events', (req, res) => {
  const rm = group.room(req.params.code); if (!rm) return bad(res, 'group_not_found', 404);
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  res.flushHeaders(); res.write(`data: ${group.version(rm.id)}\n\n`);
  const on = (v) => res.write(`data: ${v}\n\n`); group.bus.on('g' + rm.id, on);
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(ping); group.bus.off('g' + rm.id, on); });
});
r.post('/api/group/:code/join', (req, res) => { const d = liveDevice(req, res); if (d) groupDone(res, group.join(req.params.code, d, (req.body || {}).name)); });
r.post('/api/group/:code/leave', (req, res) => { const d = liveDevice(req, res); if (d) groupDone(res, group.leave(req.params.code, d)); });
r.post('/api/group/:code/act', (req, res) => { const d = liveDevice(req, res); if (!d) return; const b = req.body || {}; groupDone(res, group.act(req.params.code, d, String(b.action || ''), b, req.showDemo)); });
r.get('/api/group/:code/qr.png', wrap(async (req, res) => {
  const rm = group.room(req.params.code); if (!rm) return bad(res, 'group_not_found', 404);
  const png = await QRCode.toBuffer(`${site.shareUrl()}/g/${rm.code}`, { width: Math.min(1600, Math.max(200, Number(req.query.size) || 600)), margin: 2 });
  res.type('png').send(png);
}));

// ---------- путь к роли фасилитатора ----------
r.get('/api/fac/application', auth.requireUser, (req, res) => {
  const g = guide.load();
  const chapters = g ? g.chapters.filter((c) => c.course) : null;
  res.json({
    application: community.application(req.user.id), isFacilitator: req.has('facilitator'),
    // главы курса: из загруженного руководства (с текстом) или названия глав без текста, пока руководство не загружено
    course: chapters && chapters.length === community.COURSE.length ? chapters.map((c) => c.title) : community.COURSE,
    chapters: chapters && chapters.length === community.COURSE.length ? chapters.map((c) => c.blocks) : null,
    extra: g ? g.chapters.filter((c) => !c.course) : [],
    guideTitle: g ? g.title : '', guideMissing: !(chapters && chapters.length === community.COURSE.length),
    questions: community.QUESTIONS.map(({ id, text, options }) => ({ id, text, options })), questionsPlaceholder: false,
  });
});
// Этап пути фасилитатора — коротко, для приглашения на странице встреч (без текста руководства).
r.get('/api/fac/application/status', auth.requireUser, (req, res) => { const a = community.application(req.user.id); res.json({ status: a ? a.status : null, isFacilitator: req.has('facilitator') }); });
r.post('/api/fac/application', auth.requireUser, (req, res) => res.json({ application: community.startApplication(req.user) }));
r.put('/api/fac/application', auth.requireUser, (req, res) => out(res, community.saveApplication(req.user, req.body || {})));
// Заявка на роль куратора (вошедший пользователь); решение — администратор.
r.get('/api/curator/application', auth.requireUser, (req, res) => res.json({ isCurator: req.roles.includes('curator'), application: community.curatorApplication(req.user.id) }));
r.post('/api/curator/application', auth.requireUser, (req, res) => { const r0 = community.submitCuratorApplication(req.user, req.body || {}); if (r0.ok) safe(() => events.applicationSubmitted('curator', req.user.id)); out(res, r0, 201); });
// Печатные колоды (общая страница /print-request; тиражи — 16.12.2026, server/print-requests.js). Отправить заявку может только
// вошедший (гостю — 401 need_login). Прежний адрес кабинета фасилитатора — тот же код.
const prId = (v) => (/^[1-9]\d{0,15}$/.test(String(v ?? '')) ? Number(v) : 0);
const runQ = (req) => prId(req.query.run) || null;
r.get('/api/fac/print-request', fac, (req, res) => res.json(printRequests.mine(req.user.id)));
r.post('/api/fac/print-request', fac, (req, res) => out(res, printRequests.save(req.user, req.body || {}), 201));
// Личная заявка в тираже (по умолчанию — текущем): только своя; гостю — только сведения о тираже.
r.get('/api/print-request', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(printRequests.mine(req.user ? req.user.id : null, runQ(req))); });
// Общий итог текущего тиража — всем одинаково: колоды в действующих заявках и подтверждённые; только числа; только чтение.
r.get('/api/print-request/total', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(printRequests.total()); });
r.post('/api/print-request', (req, res) => {
  if (!req.user) return bad(res, 'need_login', 401);
  const wait = limits.take([[Q.prWhoH, 'u' + req.user.id], [Q.prAllD, 'all']]);
  if (wait) return limits.tooMany(res, wait);
  out(res, printRequests.save(req.user, req.body || {}), 201);
});
// «Подтвердить заказ» — только сам заявитель; price — цена, которую он видел; повтор отвечает тем же подтверждением.
r.post('/api/print-request/:id/confirm', (req, res) => {
  if (!req.user) return bad(res, 'need_login', 401);
  const id = prId(req.params.id); if (!id) return bad(res, 'not_found', 404);
  out(res, printRequests.confirm(req.user, id, printRequests.priceArg(req.body && req.body.price)));
});
// Тираж и заявки — администратору и назначенному ответственному за печать (роль print); только чтение.
const printStaff = auth.requireRole('print');
r.get('/api/print-requests', printStaff, (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ ...printRequests.list(demoScope(req), runQ(req)), canMark: req.roles.includes('admin') }); });
r.get('/api/print-requests/:id', printStaff, (req, res) => {
  const id = prId(req.params.id);
  const one = id && printRequests.one(id, demoScope(req));
  res.set('Cache-Control', 'no-store');
  return one ? res.json({ request: one }) : bad(res, 'not_found', 404);
});
r.post('/api/fac/application/submit', auth.requireUser, (req, res) => { const r0 = community.submitApplication(req.user); if (r0.ok) safe(() => events.applicationSubmitted('facilitator', req.user.id)); out(res, r0); });
r.post('/api/fac/application/quiz', auth.requireUser, (req, res) => out(res, community.checkQuiz(req.user, (req.body || {}).answers)));
r.post('/api/fac/application/manual', auth.requireUser, (req, res) => { const r0 = community.manualReview(req.user, req.body || {}); if (r0.ok) safe(() => events.applicationSubmitted('facilitator', req.user.id, { manual: true })); out(res, r0); });

// ---------- печатное направление ----------
r.get('/api/print', auth.requireUser, (req, res) => {
  if (!req.has('curator', 'artist')) return bad(res, 'forbidden', 403); // состав печатной колоды определяет владелец проекта; фасилитатору отбор карт для печати не нужен
  const rows = db.prepare(`SELECT k.code, k.number, k.author, k.print_permission, k.image_thumb, k.width, k.height,
      ${choices.totalSql('k')} AS selections
    FROM cards k WHERE k.status = 'published' AND k.is_demo = 0 ORDER BY selections DESC, k.number LIMIT 60`).all();
  res.json({ downloadsEnabled: false, cards: rows.map((c) => ({ code: c.code, author: c.author, printPermission: c.print_permission, selections: c.selections,
    thumb: cards.mediaUrl('thumb', c.image_thumb), width: c.width, height: c.height })) });
});

// ---------- администратор ----------
const admin = express.Router();
admin.use(auth.requireRole('admin'));
// Демо-администратор: изменения — только над демо-объектами; журнал писем и чужие email ему не показываются.
admin.use((req, res, next) => {
  if (!req.user.is_demo) return next();
  const p = req.path; const m = req.method;
  if (m === 'GET') return p === '/outbox' ? bad(res, 'demo_readonly', 403) : next();
  let ok = false; let mm;
  if (p === '/demo/seed' || p === '/demo/clear') ok = true;
  else if ((mm = p.match(/^\/users\/(\d+)(?:\/|$)/))) ok = isDemoRow('users', 'id', Number(mm[1]));
  else if ((mm = p.match(/^\/applications\/(\d+)(?:\/|$)/))) ok = isDemoRow('fac_applications', 'user_id', Number(mm[1]));
  else if ((mm = p.match(/^\/print-requests\/(\d+)(?:\/|$)/))) ok = isDemoRow('print_requests', 'id', Number(mm[1]));
  else if ((mm = p.match(/^\/curator-applications\/(\d+)(?:\/|$)/))) ok = isDemoRow('curator_applications', 'user_id', Number(mm[1]));
  else if ((mm = p.match(/^\/meetings\/(\d+)(?:\/|$)/))) ok = isDemoRow('meetings', 'id', Number(mm[1]));
  else if ((mm = p.match(/^\/cards\/(DC-\d+)(?:\/|$)/)) && p !== '/cards/bulk-author') ok = isDemoRow('cards', 'code', mm[1]);
  return ok ? next() : bad(res, 'demo_readonly', 403);
});
// Цифры «Подключения и данные» (аудит 28.11, п.38): те же множества и тот же учёт демо-данных, что в списках —
// галерея (опубликованные карты), очередь куратора (без рекомендованных), «Работы» (ждут публикации), список встреч.
admin.get('/overview', (req, res) => {
  const sc = demoScope(req); const dw = (col = 'is_demo') => (sc === false ? `${col} = 0` : sc === 'only' ? `${col} = 1` : '1=1');
  const count = (sql) => db.prepare(sql).get().n;
  const byStatus = (table) => Object.fromEntries(db.prepare(`SELECT status AS s, COUNT(*) AS n FROM ${table} WHERE ${dw()} GROUP BY status`).all().map((x) => [x.s, x.n]));
  res.json({
    cards: byStatus('cards'), works: byStatus('works'), meetings: byStatus('meetings'),
    worksCurators: count(`SELECT COUNT(*) AS n FROM works WHERE status IN ('submitted','discussion') AND recommended_at IS NULL AND ${dw()}`),
    worksToPublish: count(`SELECT COUNT(*) AS n FROM works WHERE status IN ('submitted','discussion') AND recommended_at IS NOT NULL AND ${dw()}`),
    users: count(`SELECT COUNT(*) AS n FROM users WHERE ${dw()}`),
    pendingApplications: count(`SELECT COUNT(*) AS n FROM fac_applications WHERE status = 'submitted' AND ${dw()}`) + count(`SELECT COUNT(*) AS n FROM curator_applications WHERE status = 'submitted' AND ${dw()}`),
    registrations: count(`SELECT COUNT(*) AS n FROM registrations r JOIN meeting_dates d ON d.id = r.date_id JOIN meetings m ON m.id = d.meeting_id WHERE r.status = 'active' AND ${dw('m.is_demo')}`),
    comments: count(`SELECT COUNT(*) AS n FROM comments WHERE deleted_at IS NULL AND ${dw()}`),
    demoScope: sc, mailConnected: mail.connected(), demoMode: config.demoMode,
  });
});
admin.get('/site-feedback', (req, res) => res.json(siteReviews.adminList(String(req.query.kind || ''), req.showDemo || !!req.user.is_demo)));
// Объявления проекта (13.12.2026): публикует администратор; рассылка в колокольчик — server/announcements.js
admin.get('/announcements', (req, res) => res.json({ items: announcements.adminList(req.showDemo) }));
admin.post('/announcements', (req, res) => out(res, announcements.publish(req.user, req.body || {}), 201));
admin.post('/site-feedback/:id/publish', (req, res) => out(res, siteReviews.setPublished(req.user, idOf(req.params.id), (req.body || {}).on !== false, req.showDemo || !!req.user.is_demo)));
admin.get('/workshops', (req, res) => res.json(workshops.list(req.showDemo || !!req.user.is_demo)));
admin.post('/workshops/:id/status', (req, res) => out(res, workshops.setStatus(req.params.id, String((req.body || {}).status || ''), req.user.id)));
// «Требует внимания»: только то, что ждёт решения администратора, — счётчики для стартового экрана и меню разделов.
// Пересмотры и обращения к администратору; настройки правил (порог, автоматическое завершение — пока выключено)
admin.get('/reviews', (req, res) => res.json(reviews.adminLists(demoScope(req), req.user)));
admin.put('/review-settings', (req, res) => out(res, reviews.setSettings(req.body || {})));
admin.post('/reviews/:id/finish', (req, res) => { const r0 = reviews.adminFinish(req.user, idOf(req.params.id), req.body || {}); if (r0.ok) safe(() => events.reviewFinished(r0.reviewId)); out(res, r0); });
admin.post('/appeals/:id/decide', (req, res) => { const r0 = reviews.appealDecide(req.user, idOf(req.params.id), req.body || {}); if (r0.ok) { safe(() => events.appealDecided(r0.appealId)); safe(() => reviews.sweepRejected()); } out(res, r0); });
admin.get('/attention', (req, res) => {
  const sc = demoScope(req); const demo = sc !== false; const dw = (col) => (sc === false ? `${col} = 0` : sc === 'only' ? `${col} = 1` : '1=1');
  const n = (sql) => db.prepare(sql).get().n;
  res.json({
    works: n(`SELECT COUNT(*) AS n FROM works WHERE recommended_at IS NOT NULL AND status IN ('submitted','discussion','recommended') AND ${dw('is_demo')}`),
    facApps: n(`SELECT COUNT(*) AS n FROM fac_applications WHERE status = 'submitted' AND manual_review = 0 AND ${dw('is_demo')}`),
    facManual: n(`SELECT COUNT(*) AS n FROM fac_applications WHERE status = 'submitted' AND manual_review = 1 AND ${dw('is_demo')}`),
    curApps: n(`SELECT COUNT(*) AS n FROM curator_applications WHERE status = 'submitted' AND ${dw('is_demo')}`),
    messages: community.dmUnreadAdmin(req.user.id, demo),
    workshops: workshops.newCount(demo),
    reviews: reviews.adminPending(sc),
  });
});
// «Сообщения»: личные переписки участников с администрацией. Сам текст — через /api/chats/dm-<id> (общие механизмы чата).
admin.get('/messages', (req, res) => res.json({ threads: community.dmThreads(req.user.id, req.showDemo || !!req.user.is_demo).filter((t) => (req.user.is_demo ? t.isDemo : true)) }));
admin.get('/messages/:uid', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.uid));
  if (!u || (req.user.is_demo && !u.is_demo)) return bad(res, 'not_found', 404);
  const room = 'dm-' + u.id;
  res.json({ user: { id: u.id, name: u.public_name || u.name, roles: community.ROOMS && db.prepare('SELECT role FROM user_roles WHERE user_id = ?').all(u.id).map((x) => x.role), email: u.email, createdAt: u.created_at },
    room, messages: community.chat(room, true, { id: req.user.id, isAdmin: true }).map((m) => ({ ...m, fromAdmin: m.userId !== u.id })) });
});
admin.get('/users', (req, res) => {
  const rows = db.prepare(`SELECT * FROM users WHERE ${req.user.is_demo ? 'is_demo = 1' : req.showDemo ? '1=1' : 'is_demo = 0'} ORDER BY is_demo, id`).all();
  const cardsOf = db.prepare(`SELECT COUNT(*) AS n FROM cards WHERE artist_id = ? AND status = 'published'`);
  res.json({ users: rows.map((u) => ({ ...auth.publicUser(u), createdAt: u.created_at, lastLoginAt: u.last_login_at, cardCount: cardsOf.get(u.id).n })) });
});
// Привязать карты к аккаунту автора (например, первую колоду «Ананды Майи» — к её настоящему аккаунту):
// по этой связи сервер узнаёт автора, и его выбор своей карты не идёт в общий счёт.
admin.post('/users/:id/transfer-cards', (req, res) => {
  if (req.user.is_demo) return bad(res, 'demo_readonly', 403);
  const from = Number(req.params.id); const to = Number(req.body && req.body.to);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(to);
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(from) || !target || target.is_demo || from === to) return bad(res, 'not_found', 404);
  const r = db.prepare('UPDATE cards SET artist_id = ? WHERE artist_id = ? AND is_demo = 0').run(to, from);
  auth.grant(to, 'artist', req.user.id);
  res.json({ ok: true, moved: Number(r.changes) });
});
admin.post('/users/:id/roles', (req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) return bad(res, 'not_found', 404);
  if (!auth.ROLES.includes(req.body.role)) return bad(res, 'bad_role');
  // ответственный за печатные колоды видит контакты заявителей — только подтверждённому аккаунту (вошёл по коду на свой email)
  if (req.body.grant && req.body.role === 'print') {
    const t = db.prepare('SELECT email, last_login_at, is_demo FROM users WHERE id = ?').get(id);
    if (!t.email || !t.last_login_at || t.is_demo) return bad(res, 'print_needs_confirmed');
  }
  if (req.body.grant) auth.grant(id, req.body.role, req.user.id);
  else {
    if (req.body.role === 'admin' && id === req.user.id) return bad(res, 'cannot_revoke_own_admin');
    auth.revoke(id, req.body.role);
  }
  res.json({ ok: true, roles: auth.rolesOf(id) });
});
// «Удалить тестовый аккаунт» (12.12.2026): предпросмотр и удаление одной транзакцией — server/user-delete.js.
const userIdOf = (req) => (/^[1-9]\d{0,15}$/.test(String(req.params.id)) ? Number(req.params.id) : 0);
admin.get('/users/:id/delete-preview', (req, res) => out(res, userDelete.preview(userIdOf(req), req.user)));
admin.post('/users/:id/delete', (req, res) => {
  if (req.user.is_demo) return bad(res, 'demo_readonly', 403);
  out(res, userDelete.remove(userIdOf(req), req.user, req.body && req.body.confirmName));
});
admin.get('/user-deletions', (req, res) => res.json({ deletions: req.user.is_demo ? [] : userDelete.journal() }));
admin.patch('/users/:id', (req, res) => {
  const id = Number(req.params.id);
  const email = req.body.email ? String(req.body.email).trim().toLowerCase() : null;
  if (email && !auth.EMAIL_RE.test(email)) return bad(res, 'bad_email');
  try { db.prepare('UPDATE users SET email = COALESCE(?, email) WHERE id = ?').run(email, id); } catch { return bad(res, 'email_taken'); }
  res.json({ ok: true });
});
// Руководство фасилитатора (.docx) — текст глав вводного курса. Хранится в данных сервера, не в репозитории.
const docUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
admin.get('/guide', (req, res) => { const g = guide.load(); res.json({ uploadedAt: g ? g.uploadedAt : null, bundled: !!(g && g.bundled), title: g ? g.title : '', chapters: g ? g.chapters.map((c) => ({ title: c.title, course: c.course, blocks: c.blocks.length })) : [] }); });
admin.post('/guide', (req, res, next) => (req.user.is_demo ? bad(res, 'demo_readonly', 403) : next()), docUpload.single('file'), (req, res) => {
  if (!req.file) return bad(res, 'file_required');
  out(res, guide.save(req.file.buffer, req.user.id), 201);
});
// Материалы руководств (18.11.2026): полный PDF и аудиозаписи глав. Пока файлов нет — ничего не показывается (без заглушек-файлов).
// guide: facilitator | artist; аудио — глава n (с 1). Файлы — в DATA_DIR/guide-assets.
const assetDir = path.join(config.dataDir, 'guide-assets');
const assetUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 80 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => (/^(application\/pdf|audio\/(mpeg|mp4|x-m4a|aac|ogg|webm|wav))$/.test(file.mimetype) ? cb(null, true) : cb(Object.assign(new Error('bad_file_type'), { code: 'bad_file_type' }))) });
const assetName = (g, kind, n) => (['facilitator', 'artist', 'project'].includes(g) ? (kind === 'pdf' ? `${g}.pdf` : /^\d{1,2}$/.test(String(n)) ? `${g}-ch${Number(n)}.audio` : null) : null);
function guideAssets(g) {
  const out = { pdf: false, audio: {} };
  if (!['facilitator', 'artist', 'project'].includes(g)) return out; // g идёт в RegExp — только известные значения
  try { for (const f of fs.readdirSync(assetDir)) { if (f === `${g}.pdf`) out.pdf = true; const m = f.match(new RegExp(`^${g}-ch(\\d+)\\.audio$`)); if (m) out.audio[m[1]] = true; } } catch { /* ещё нет */ }
  return out;
}
// Открытые тексты для фасилитаторов (краткое руководство, «с приложением») — docs/guide/*.md, ru/en.
r.get('/api/guides/text/:name(short|with-app)', (req, res) => {
  const x = guideTexts.load(req.params.name, String(req.query.lang || 'ru'));
  if (!x) return bad(res, 'not_found', 404);
  res.set('Cache-Control', 'public, max-age=300'); res.json(x);
});
r.get('/api/guides/:g/assets', (req, res) => res.json(guideAssets(String(req.params.g))));
r.get('/guides/:g/:file', (req, res) => {
  const g = String(req.params.g); const f = String(req.params.file);
  const name = f === 'guide.pdf' ? assetName(g, 'pdf') : (f.match(/^chapter-(\d{1,2})$/) ? assetName(g, 'audio', f.split('-')[1]) : null);
  if (!name) return bad(res, 'not_found', 404);
  const full = path.join(assetDir, name); if (!fs.existsSync(full)) return bad(res, 'not_found', 404);
  let type = 'application/pdf'; try { type = name.endsWith('.pdf') ? 'application/pdf' : fs.readFileSync(full + '.type', 'utf8'); } catch { type = 'audio/mpeg'; }
  res.type(type).sendFile(full);
});
admin.post('/guides/:g/:kind', (req, res, next) => (req.user.is_demo ? bad(res, 'demo_readonly', 403) : next()), assetUpload.single('file'), (req, res) => {
  const name = assetName(String(req.params.g), req.params.kind === 'pdf' ? 'pdf' : 'audio', req.query.chapter);
  if (!name || !req.file) return bad(res, 'file_required');
  fs.mkdirSync(assetDir, { recursive: true }); fs.writeFileSync(path.join(assetDir, name), req.file.buffer);
  if (!name.endsWith('.pdf')) fs.writeFileSync(path.join(assetDir, name + '.type'), req.file.mimetype);
  res.status(201).json({ ok: true });
});
admin.get('/print-requests', (req, res) => res.json(printRequests.list(demoScope(req), runQ(req))));
// Тираж (16.12.2026): запрос подтверждения, сообщение подтвердившим, «Колоды готовы к печати», новый тираж — только администратор;
// каждое массовое действие — сначала предпросмотр, отправка — отдельным запросом; повтор не дублирует уведомления.
const printAdminWrite = (req, res, next) => (req.user.is_demo ? bad(res, 'demo_readonly', 403) : next());
admin.get('/print-runs/:id/ask-preview', (req, res) => out(res, printRequests.askPreview(prId(req.params.id), req.query.price)));
admin.post('/print-runs/:id/ask', printAdminWrite, (req, res) => out(res, printRequests.ask(prId(req.params.id), req.body && req.body.price)));
admin.get('/print-runs/:id/message-preview', (req, res) => out(res, printRequests.messagePreview(prId(req.params.id))));
admin.post('/print-runs/:id/message', printAdminWrite, (req, res) => out(res, printRequests.message(prId(req.params.id), req.body || {})));
admin.get('/print-runs/:id/launch-preview', (req, res) => out(res, printRequests.launchPreview(prId(req.params.id))));
admin.post('/print-runs/:id/launch', printAdminWrite, (req, res) => { const r0 = printRequests.launch(prId(req.params.id), req.body && req.body.token, req.user.id); return r0.error === 'print_launch_changed' ? bad(res, r0.error, 409, r0) : out(res, r0); });
admin.post('/print-runs/new', printAdminWrite, (req, res) => out(res, printRequests.openNew(req.user.id)));
// Ответственные за печатные колоды (роль print): список, назначение по email подтверждённого аккаунта, отзыв.
admin.get('/print-staff', (req, res) => res.json({ people: printRequests.staffPeople() }));
admin.post('/print-staff', (req, res) => {
  if (req.user.is_demo) return bad(res, 'demo_readonly', 403);
  const t = printRequests.confirmedUser(req.body && req.body.email);
  if (!t) return bad(res, 'print_needs_confirmed');
  auth.grant(t.id, 'print', req.user.id);
  res.json({ ok: true, people: printRequests.staffPeople() });
});
admin.post('/print-staff/:id/revoke', (req, res) => {
  if (req.user.is_demo) return bad(res, 'demo_readonly', 403);
  const id = prId(req.params.id);
  if (!id || !db.prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role = 'print'").get(id)) return bad(res, 'not_found', 404);
  auth.revoke(id, 'print');
  res.json({ ok: true, people: printRequests.staffPeople() });
});
admin.get('/curator-applications', (req, res) => res.json({ applications: community.curatorApplications(demoScope(req)) }));
admin.post('/curator-applications/:userId/decide', (req, res) => { const r0 = community.decideCuratorApplication(req.user.id, Number(req.params.userId), !!req.body.approve, req.body.note); if (r0.ok) safe(() => events.applicationDecided('curator', Number(req.params.userId), !!req.body.approve)); out(res, r0); });
// ---------- приглашение кураторов по email (11.12.2026, server/curator-invites.js) ----------
// Ссылка — от адреса входа администратора; токен — после «#», в журналы сервера не попадает.
const inviteLink = (req) => (t) => `${baseUrl(req)}${req.site.base}/invite/curator#t=${t}`;
const INV = { adminH: limits.win(HOUR, 30), adminD: limits.win(DAY, 100), emailM: limits.win(MIN, 1), emailD: limits.win(DAY, 5), ipH: limits.win(HOUR, 60), whoH: limits.win(HOUR, 20) };
const inviteQuota = (req, email) => limits.take([[INV.adminH, 'a' + req.user.id], [INV.adminD, 'a' + req.user.id], [INV.emailM, email], [INV.emailD, email]]);
const inviteLang = (req) => (req.get('x-dc-lang') === 'en' ? 'en' : 'ru');
admin.get('/curator-invites', (req, res) => res.json(req.user.is_demo ? { invites: [], curators: [] } : curatorInvites.list()));
admin.post('/curator-invites', wrap(async (req, res) => {
  const email = String((req.body || {}).email || '').trim().toLowerCase();
  const wait = inviteQuota(req, email); if (wait) return limits.tooMany(res, wait);
  out(res, await curatorInvites.invite(email, req.user, inviteLink(req), inviteLang(req)), 201);
}));
admin.post('/curator-invites/:id(\\d+)/resend', wrap(async (req, res) => {
  const row = db.prepare('SELECT email FROM curator_invites WHERE id = ?').get(Number(req.params.id));
  if (!row) return bad(res, 'not_found', 404);
  const wait = inviteQuota(req, row.email); if (wait) return limits.tooMany(res, wait);
  out(res, await curatorInvites.resend(req.params.id, inviteLink(req), inviteLang(req)));
}));
admin.post('/curator-invites/:id(\\d+)/cancel', (req, res) => out(res, curatorInvites.cancel(req.params.id)));
admin.get('/applications', (req, res) => res.json({ applications: community.applications(demoScope(req)) }));
admin.post('/applications/:userId/decide', (req, res) => { const r0 = community.decideApplication(req.user.id, Number(req.params.userId), !!req.body.approve, req.body.note); if (r0.ok) safe(() => events.applicationDecided('facilitator', Number(req.params.userId), !!req.body.approve)); out(res, r0); });
admin.get('/meetings', (req, res) => res.json({ meetings: meetings.allForAdmin(demoScope(req)) }));
admin.post('/meetings/:id/remove', (req, res) => { const r0 = meetings.removeByAdmin(req.user.id, Number(req.params.id), req.body.reason); if (r0.ok) safe(() => events.meetingRemoved(Number(req.params.id))); out(res, r0); });
admin.post('/meetings/:id/restore', (req, res) => out(res, meetings.restoreByAdmin(Number(req.params.id))));
admin.get('/comments', (req, res) => res.json({ comments: community.recentComments(demoScope(req)) }));
admin.put('/criteria', (req, res) => out(res, works.setCriteria(req.body && req.body.criteria)));
// Работы: очередь «Одобрено кураторами» (только рекомендации) и обзор всех решений; окончательное решение — администратор.
// «Статистика» (12.12.2026): период целыми днями в поясе tz; «Требует внимания сейчас» — без периода.
admin.get('/stats', (req, res) => out(res, stats.report({ from: req.query.from, to: req.query.to, tz: req.query.tz }, demoScope(req), req.user.id)));
admin.get('/exchange-stats', (req, res) => res.json(exchanges.stats(Math.min(365, Math.max(1, Number(req.query.days) || 30)), demoScope(req))));
admin.get('/works', (req, res) => res.json({ recommended: works.recommendedQueue(demoScope(req)), decisions: works.decisionsLog(demoScope(req)), criteria: works.criteriaList() }));
admin.post('/works/:id/decide', (req, res) => {
  const result = works.adminDecide(req.user, Number(req.params.id), req.body || {});
  if (result.decisionId) { push.onWorkDecision(result.decisionId).catch(() => {}); safe(() => events.workDecided(result.decisionId)); } // автору — о публикации, возврате или отклонении
  out(res, result);
});
admin.get('/outbox', (req, res) => res.json({ letters: db.prepare('SELECT id, to_email AS "to", subject, status, created_at AS createdAt FROM outbox ORDER BY id DESC LIMIT 50').all() }));
admin.post('/demo/seed', wrap(async (req, res) => { if (!config.demoMode) return bad(res, 'demo_disabled', 403); res.json(await demo.seed()); }));
admin.post('/demo/clear', (req, res) => { if (!config.demoMode) return bad(res, 'demo_disabled', 403); res.json(demo.clear()); });

// «Карты и статистика» и блок «Выбор карт» обзора (13.12.2026) — одна выборка: те же выборы (choices.totalSql, без тестовых и
// отменённых), тот же учёт демо-данных. Порядок «по числу выборов» — byChoices (так же сортирует таблица).
function adminCardRows(scope) {
  const rows = db.prepare(`
    SELECT k.*,
      ${choices.totalSql('k')} AS selections,
      (SELECT COUNT(*) FROM selections s WHERE s.card_id = k.id AND s.cancelled_at IS NULL AND s.is_test = 0 AND s.counted = 1) AS col_selections,
      (SELECT COUNT(*) FROM selections s WHERE s.card_id = k.id AND s.cancelled_at IS NULL AND (s.is_test = 1 OR s.counted = 0)) AS test_selections,
      (SELECT COUNT(*) FROM card_offers o WHERE o.card_id = k.id AND o.is_test = 0) AS offers,
      (SELECT COUNT(*) FROM collection_cards cc WHERE cc.card_id = k.id) AS in_collections,
      (SELECT COUNT(*) FROM comments c WHERE c.card_id = k.id AND c.deleted_at IS NULL) AS comments
    FROM cards k WHERE ${demoWhere(scope, 'k.is_demo')} ORDER BY k.number ASC`).all();
  return rows.map((x) => ({
    ...cards.publicCard(x, { withDetails: true }), status: x.status, source: x.source, removedAt: x.removed_at, removedBy: x.removed_by, purged: !!x.purged_at,
    selections: x.selections, colSelections: x.col_selections, testSelections: x.test_selections, offers: x.offers, inCollections: x.in_collections, comments: x.comments,
    printPermission: x.print_permission,
  }));
}
const byChoices = (a, b) => b.selections - a.selections || a.number - b.number;
admin.get('/cards', (req, res) => res.json({ cards: adminCardRows(demoScope(req)) }));
// Обзор: до трёх карт с наибольшим числом выборов (накопительно, «за всё время»); карты без выборов в рейтинг не входят.
admin.get('/top-cards', (req, res) => {
  const all = adminCardRows(demoScope(req));
  const top = all.filter((c) => c.selections > 0).sort(byChoices).slice(0, 3)
    .map((c) => ({ code: c.code, number: c.number, author: c.author, thumb: c.thumb, selections: c.selections, status: c.status }));
  res.json({ top, period: 'all_time', cards: all.length });
});
// Прямая публикация (13.12.2026): одна иллюстрация, кадр 7 : 12, автор, разрешение на печать — сразу в галерею (server/direct-publish.js).
admin.get('/cards/artists', (req, res) => res.json({ artists: directPublish.artists() }));
admin.post('/cards/direct', artistUpload.single('image'), wrap(async (req, res) => {
  const r = await directPublish.publish(req.user, req.file, req.body || {});
  if (r.error) return res.status(r.error === 'artist_not_found' ? 404 : 400).json(r);
  res.status(r.repeated ? 200 : 201).json(r);
}));
admin.post('/cards', upload.array('images', 20), wrap(async (req, res) => {
  const files = req.files || [];
  if (!files.length) return bad(res, 'no_images');
  const created = []; const failed = [];
  for (const f of files) {
    try { created.push(await cards.createFromImage(f.buffer, { author: req.body.author || '', originalName: f.originalname })); } catch { failed.push(f.originalname); }
  }
  res.status(created.length ? 200 : 400).json({ created, failed });
}));
admin.patch('/cards/:code', (req, res) => {
  const author = req.body && req.body.author;
  if (typeof author !== 'string') return bad(res, 'bad_request');
  const x = db.prepare('UPDATE cards SET author = ? WHERE code = ?').run(author.trim().slice(0, 200), req.params.code);
  if (!x.changes) return bad(res, 'not_found', 404);
  res.json({ ok: true });
});
admin.patch('/cards/:code/print', (req, res) => {
  if (!['not_set', 'allowed', 'denied'].includes(req.body.permission)) return bad(res, 'bad_request');
  const x = db.prepare('UPDATE cards SET print_permission = ? WHERE code = ?').run(req.body.permission, req.params.code);
  if (!x.changes) return bad(res, 'not_found', 404);
  res.json({ ok: true });
});
admin.post('/cards/bulk-author', (req, res) => {
  const author = String((req.body && req.body.author) || '').trim().slice(0, 200);
  if (!author) return bad(res, 'bad_request');
  res.json({ updated: db.prepare(`UPDATE cards SET author = ? WHERE author = ''`).run(author).changes });
});
admin.post('/cards/:code/remove', (req, res) => {
  const x = db.prepare(`UPDATE cards SET status = 'removed', removed_by = 'admin', removed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE code = ? AND status = 'published'`).run(req.params.code);
  if (!x.changes) return bad(res, 'not_found', 404);
  res.json({ ok: true });
});
// окончательное исключение карты из коллекции (в отличие от временного «Снять с публикации»): файлы удаляются, фасилитаторы уведомляются
admin.post('/cards/:code/exclude', (req, res) => { if (!(req.body && req.body.confirm)) return bad(res, 'confirm_required'); out(res, collection.removeFinal(req.params.code, 'admin')); });
admin.get('/removals', (req, res) => res.json({ removals: collection.adminRemovals(demoScope(req)), mailConnected: mail.connected() }));
admin.post('/removal-tasks/:id', (req, res) => out(res, collection.setTask(req.params.id, String((req.body || {}).status || ''), (req.body || {}).note, req.user.id)));
admin.post('/removals/retry-mail', wrap(async (req, res) => { await collection.processMail(); res.json({ ok: true }); }));
admin.get('/terms', (req, res) => res.json({ drafts: terms.drafts(), active: terms.active(), stats: db.prepare('SELECT e.version, e.lang, COUNT(c.id) AS n FROM terms_editions e LEFT JOIN terms_consents c ON c.edition_id = e.id AND c.used_at IS NOT NULL GROUP BY e.id').all() }));
admin.post('/terms/publish', (req, res) => { const b = req.body || {}; if (!b.confirm) return bad(res, 'confirm_required'); out(res, terms.publish(req.user, b.lang)); });
admin.post('/cards/:code/restore', (req, res) => {
  const pc = db.prepare('SELECT purged_at FROM cards WHERE code = ?').get(req.params.code);
  if (pc && pc.purged_at) return bad(res, 'card_purged'); // окончательно удалённую карту вернуть нельзя
  const x = db.prepare(`UPDATE cards SET status = 'published', removed_at = NULL, removed_by = '' WHERE code = ? AND status = 'removed'`).run(req.params.code);
  if (!x.changes) return bad(res, 'not_found', 404);
  res.json({ ok: true });
});
// ---------- обмен с другом «Что ты здесь видишь?» (exchanges.js) ----------
const pubCard = (code) => db.prepare("SELECT * FROM cards WHERE code = ? AND status = 'published'").get(String(code || ''));
// ---------- «Глаз-алмаз»: банк вопросов и обмен «Предложить другу» (22.11.2026) ----------
const eagle = require('./eagle');
r.get('/api/eagle/bank', (req, res) => {
  const codes = db.prepare("SELECT code, is_demo FROM cards WHERE status = 'published'").all().filter((c) => !c.is_demo || req.showDemo).map((c) => c.code);
  res.set('Cache-Control', 'no-store').json(eagle.forCards(codes));
});
r.post('/api/eagle/x', eagleQuota, (req, res) => { if (!req.visitor && !req.user) return bad(res, 'bad_visitor'); out(res, eagle.create(req.user, req.visitor, req.body || {}, !!req.showDemo && !!(req.user && req.user.is_demo)), 201); });
r.get('/api/eagle/x/:t', (req, res) => {
  const v = eagle.view(String(req.params.t), req.user, req.visitor, { look: req.query.look === '1' });
  if (!v) return bad(res, 'not_found', 404);
  const c = pubCard(v.code);
  res.set('Cache-Control', 'no-store').json({ ...v, card: c ? cards.publicCard(c) : null });
});
r.post('/api/eagle/x/:t/answer', eagleAnswerQuota, (req, res) => {
  const r0 = eagle.reply(String(req.params.t), req.user, req.visitor, req.body || {});
  if (r0.error) return out(res, r0);
  if (!r0.repeated) safe(() => bell.add(r0.x.from_user ? { userId: r0.x.from_user } : { visitorId: r0.x.from_visitor }, { kind: 'eagle_answered', title: 'Друг ответил', body: 'Открой, чтобы сравнить ваши ответы', url: `/e/${r0.x.secret}`, dedupe: `e:${r0.x.id}:${req.visitor}`, isDemo: !!r0.x.is_demo }));
  const v = eagle.view(String(req.params.t), req.user, req.visitor);
  const c = pubCard(v.code); res.json({ ok: true, repeated: !!r0.repeated, ...v, card: c ? cards.publicCard(c) : null });
});
r.get('/og/eagle.jpg', wrap(async (req, res) => {
  const file = path.join(ogDir, 'eagle-back.jpg');
  if (!fs.existsSync(file)) {
    fs.mkdirSync(ogDir, { recursive: true });
    const back = await sharp(path.join(__dirname, '..', 'public', 'img', 'card-back.webp')).resize({ height: 600, fit: 'inside' }).jpeg({ quality: 86 }).toBuffer();
    const meta = await sharp(back).metadata();
    await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#060c1e' } }).composite([{ input: back, left: Math.round((1200 - meta.width) / 2), top: Math.round((630 - meta.height) / 2) }]).jpeg({ quality: 85 }).toFile(file);
  }
  res.set('Cache-Control', 'public, max-age=86400').type('jpeg').sendFile(file);
}));

// Отправленная открытка (26.11.2026): ссылка на карту с посланием; превью — «Вам открытка!», без текста послания
r.post('/api/postcards/shared', postcardQuota, (req, res) => {
  const b = req.body || {}; const c = pubCard(b.code);
  if (!c || (c.is_demo && !req.showDemo)) return bad(res, 'not_found', 404);
  out(res, pcshare.create(c, req.user, req.visitor, { design: b.design, clientKey: b.clientKey, token: b.token }), 201);
});
r.get('/api/postcards/shared/:t', (req, res) => {
  const p = pcshare.get(String(req.params.t)); if (!p) return bad(res, 'not_found', 404);
  res.set('Cache-Control', 'no-store').json({ card: p.card ? cards.publicCard(p.card, { withDetails: true }) : null, design: p.design });
});
r.post('/api/exchanges', exchangeQuota, (req, res) => {
  const b = req.body || {}; const c = pubCard(b.code);
  if (!c || (c.is_demo && !req.showDemo)) return bad(res, 'not_found', 404);
  if (b.multi) return out(res, xgroups.create(c, req.user, req.visitor, { text: b.text, name: b.name, question: b.question, clientKey: b.clientKey, inviteToken: b.inviteToken }), 201); // «Отправить нескольким людям»
  out(res, exchanges.create(c, req.user, req.visitor, { text: b.text, name: b.name, question: b.question, clientKey: b.clientKey, inviteToken: b.inviteToken, origin: ['fresh', 'forward', 'public'].includes(b.origin) ? b.origin : 'fresh' }), 201);
});
r.get('/api/exchanges', (req, res) => {
  const list = exchanges.mine(req.user, req.visitor, req.query.card ? String(req.query.card) : null);
  const groups = req.query.card ? [] : xgroups.mine(req.user, req.visitor);
  const shown = (x) => !xhide.isHidden(x.kind === 'group' ? 'g' : 'x', x.id, req.user, req.visitor); // удалённые человеком из своего списка
  res.json({ exchanges: [...list, ...groups].filter(shown).sort((p, q) => String(q.createdAt).localeCompare(String(p.createdAt))) });
});
// «Удалить» в «Моих обменах» (11.12.2026): только из своего списка; адрес — личная ссылка участника. Чужой или
// неизвестный обмен — not_found.
r.post('/api/x/:token/hide', (req, res) => {
  const t = String(req.params.token);
  const { x, role } = exchanges.resolve(t, req.user, req.visitor);
  if (x) return ['a', 'b'].includes(role) ? out(res, xhide.hide('x', x.id, req.user, req.visitor)) : bad(res, 'not_found', 404);
  const G = xgroups.resolve(t, req.user, req.visitor);
  if (G.g && ['owner', 'member'].includes(G.role)) return out(res, xhide.hide('g', G.g.id, req.user, req.visitor));
  bad(res, 'not_found', 404);
});
r.get('/api/x/:token', (req, res) => {
  const t = String(req.params.token);
  const { x, role } = exchanges.resolve(t, req.user, req.visitor);
  if (!x) {
    const G = xgroups.resolve(t, req.user, req.visitor);
    if (!G.g) return bad(res, 'not_found', 404);
    const gi = xgroups.inviteForStranger(G.g, t, req.user, req.visitor);
    if (gi) return res.set('Cache-Control', 'no-store').json({ redirect: gi }); // пересланная личная ссылка — к приглашению
    return res.set('Cache-Control', 'no-store').json(xgroups.view(G.g, G.role, G.m));
  }
  const inv = exchanges.inviteForStranger(x, t, req.user, req.visitor);
  if (inv) return res.set('Cache-Control', 'no-store').json({ redirect: inv }); // пересланная личная ссылка — к приглашению
  exchanges.opened(x, role, req.get('user-agent')); // первое открытие человеком (не превью и не сам отправитель)
  res.set('Cache-Control', 'no-store').json(exchanges.view(x, role));
});
r.post('/api/x/:token/reply', exchangeQuota, (req, res) => {
  const b = req.body || {}; const c = pubCard(b.code);
  if (!c || (c.is_demo && !req.showDemo)) return bad(res, 'not_found', 404);
  out(res, exchanges.reply(String(req.params.token), req.user, req.visitor, c, { text: b.text, name: b.name, question: b.question, clientKey: b.clientKey, inviteToken: b.inviteToken }), 201);
});
r.post('/api/x/:token/sent', (req, res) => out(res, exchanges.sent(String(req.params.token), req.user, req.visitor, String((req.body || {}).via || ''))));
r.post('/api/x/:token/answer', answerQuota, (req, res) => {
  const b = req.body || {};
  const G = xgroups.answer(String(req.params.token), req.user, req.visitor, { text: b.text, name: b.name, answerKey: b.answerKey });
  if (G.error !== 'not_found') { if (G.error) return out(res, G); return res.status(201).json({ ok: true, repeated: !!G.repeated, exchange: xgroups.view(G.g, 'member', G.m) }); }
  const r0 = exchanges.answer(String(req.params.token), req.user, req.visitor, { text: b.text, name: b.name, answerKey: b.answerKey });
  if (r0.error) return out(res, r0);
  const { x, role } = exchanges.resolve(r0.secret, req.user, req.visitor);
  res.status(201).json({ ok: true, repeated: !!r0.repeated, exchange: exchanges.view(x, role) });
});
r.post('/api/x/:token/story', (req, res) => out(res, exchanges.story(String(req.params.token), req.user, req.visitor, req.body || {})));

// ---------- объявления проекта (лента в общем чате; чат — только вошедшим) ----------
r.get('/api/announcements', auth.requireUser, (req, res) => res.set('Cache-Control', 'no-store').json(announcements.list(req.user, req.showDemo)));
r.get('/api/announcements/:id', auth.requireUser, (req, res) => { res.set('Cache-Control', 'no-store'); out(res, announcements.one(req.user, req.params.id, req.showDemo)); });
r.post('/api/announcements/:id/read', auth.requireUser, (req, res) => out(res, announcements.markRead(req.user, req.params.id, req.showDemo)));

// ---------- колокольчик (bell.js) ----------
r.get('/api/bell', (req, res) => res.set('Cache-Control', 'no-store').json(bell.list(req.user, req.visitor, req.showDemo)));
r.post('/api/bell/read', (req, res) => out(res, bell.markRead(req.user, req.visitor, (req.body || {}).all ? 'all' : (req.body || {}).ids)));
// версия приложения: клиент сравнивает с загруженной и предлагает «Обновить»
const BUILD = String(Date.now());
r.get('/api/version', (req, res) => res.set('Cache-Control', 'no-store').json({ build: BUILD }));

// ---------- личное: заметки, избранное, подборки (personal.js); у гостя — в браузере ----------
r.get('/api/me/personal', auth.requireUser, (req, res) => res.json(personal.state(req.user.id)));
r.put('/api/me/notes/:code', auth.requireUser, (req, res) => out(res, personal.setNote(req.user.id, req.params.code, (req.body || {}).text)));
r.post('/api/me/collections', auth.requireUser, (req, res) => out(res, personal.createCollection(req.user.id, (req.body || {}).title), 201));
r.patch('/api/me/collections/:id', auth.requireUser, (req, res) => out(res, personal.renameCollection(req.user.id, req.params.id, (req.body || {}).title)));
r.delete('/api/me/collections/:id', auth.requireUser, (req, res) => out(res, personal.deleteCollection(req.user.id, req.params.id)));
r.post('/api/me/collections/:id/cards', auth.requireUser, (req, res) => out(res, personal.toggle(req.user.id, req.params.id === 'favorites' ? 'favorites' : req.params.id, (req.body || {}).code, (req.body || {}).on !== false)));
// после входа: обмены и колокольчик этого браузера — в аккаунт; личные данные гостя — по согласию (merge)
r.post('/api/me/claim', auth.requireUser, (req, res) => res.json({ ok: true, exchanges: exchanges.claim(req.visitor, req.user.id) + xgroups.claim(req.visitor, req.user.id), hidden: xhide.claim(req.visitor, req.user.id), notifications: bell.claim(req.visitor, req.user.id), meetingSubs: msubs.claim(req.visitor, req.user.id), eagle: eagle.claim(req.visitor, req.user.id) }));
r.get('/api/me/story-draft', auth.requireUser, (req, res) => res.set('Cache-Control', 'no-store').json(personal.storyDraft(req.user.id)));
r.put('/api/me/story-draft', auth.requireUser, (req, res) => out(res, personal.saveStoryDraft(req.user.id, req.body || {})));
r.put('/api/me/images/:id', auth.requireUser, (req, res) => out(res, personal.saveImage(req.user.id, { ...(req.body || {}), id: req.params.id })));
r.delete('/api/me/images/:id', auth.requireUser, (req, res) => out(res, personal.deleteImage(req.user.id, req.params.id)));
r.put('/api/me/postcards/:id', auth.requireUser, (req, res) => out(res, personal.savePostcard(req.user.id, { ...(req.body || {}), id: req.params.id })));
r.delete('/api/me/postcards/:id', auth.requireUser, (req, res) => out(res, personal.deletePostcard(req.user.id, req.params.id)));
r.post('/api/me/favorites/remove-all', auth.requireUser, (req, res) => out(res, personal.unfavoriteAll(req.user.id, (req.body || {}).code)));
r.post('/api/me/merge', auth.requireUser, (req, res) => out(res, personal.merge(req.user.id, req.body || {})));
r.post('/api/cards-by-codes', (req, res) => res.json({ cards: personal.cardsOf((Array.isArray((req.body || {}).codes) ? req.body.codes : []).slice(0, 200).map(String)) }));

// Страница приглашения куратора: токен — в теле запроса, не в адресе.
const inviteGuard = limits.guard((req) => [[INV.ipH, req.ip], [INV.whoH, req.user ? 'u' + req.user.id : '']]);
r.post('/api/curator-invite/info', inviteGuard, (req, res) => out(res, curatorInvites.info((req.body || {}).token)));
r.post('/api/curator-invite/accept', inviteGuard, auth.requireUser, (req, res) => out(res, curatorInvites.accept((req.body || {}).token, req.user)));
r.use('/api/admin', admin);
r.use('/api', (req, res) => bad(res, 'not_found', 404));

// ---------- фронтенд ----------
const publicDir = path.join(config.root, 'public');
// Стили и скрипты — всегда сверяются с сервером (ETag), чтобы после обновления не показывалась старая версия;
// шрифты и картинки интерфейса кэшируются на сутки.
r.use(express.static(publicDir, {
  index: false,
  setHeaders: (res, file) => res.set('Cache-Control', /\.(js|css|html|json)$/.test(file) ? 'no-cache' : 'public, max-age=86400'),
}));
const indexHtml = (base) => fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8').replaceAll('{{BASE}}', base).replaceAll('{{SHARE}}', site.shareMeta());
const cachedIndex = new Map(); // путь входа → index.html
// Превью ссылок для мессенджеров (19.11.2026): у приглашения и публичной ссылки карты — сама иллюстрация и вопрос.
// Никаких ответов и имён; запрос превью ничего не меняет в обмене и не считается открытием.
const OG_DESC = 'Повод для интересного разговора';
function ogFor(req) {
  // главная: заголовок — «Dialogue Cards», описание — слоган, без повторов названия и без встреч (23.11.2026)
  if (req.path === '/' || req.path === '') return { title: 'Dialogue Cards', home: true, image: `${baseUrl(req)}${req.site.base}/og/eagle.jpg`, url: `${site.shareUrl()}/` };
  // «Глаз-алмаз»: в превью вопрос скрыт, картинка — рубашка карты
  if (/^\/e\/[A-Za-z0-9_-]{22,40}\/?$/.test(req.path)) return { title: 'Проверим нашу наблюдательность?', desc: 'Рассмотри карту, запомни детали и ответь на вопрос. Потом сравним наши ответы.', image: `${baseUrl(req)}${req.site.base}/og/eagle.jpg`, url: `${baseUrl(req)}${req.site.base}${req.path}` };
  // отправленная открытка (26.11.2026): «Вам открытка!», описание и название сайта — без повторов бренда; послание в превью не попадает
  const pm = req.path.match(/^\/pc\/([A-Za-z0-9_-]{22,40})\/?$/);
  if (pm) {
    const p = pcshare.get(pm[1]); if (!p || !p.card || p.card.is_demo) return null;
    return { title: 'Вам открытка!', desc: 'Откройте, чтобы увидеть карту и прочитать послание.', plainTitle: true, image: `${baseUrl(req)}${req.site.base}/og/${p.card.code}.jpg`, url: `${baseUrl(req)}${req.site.base}${req.path}` };
  }
  const m = req.path.match(/^\/(x\/([A-Za-z0-9_-]{16,40})|play\/(DC-\d{4,6}))\/?$/);
  let code = m && m[3];
  let title = 'Что ты здесь видишь?';
  if (m && m[2]) { const x = db.prepare('SELECT card_id, question FROM exchanges WHERE invite_token = ? OR a_secret = ? OR b_secret = ? OR a_door = ?').get(m[2], m[2], m[2], m[2]) || xgroups.cardCodeOf(m[2]); code = x && (db.prepare('SELECT code FROM cards WHERE id = ?').get(x.card_id) || {}).code; if (x) title = exchanges.questionOf(x); }
  if (!code && req.path.startsWith('/library') && /^DC-\d{4,6}$/.test(String(req.query.card || ''))) code = String(req.query.card);
  const c = code && pubCard(code); if (!c || c.is_demo) return null;
  return { code: c.code, title, image: `${baseUrl(req)}${req.site.base}/og/${c.code}.jpg`, url: `${baseUrl(req)}${req.site.base}${req.path}` };
}
const ESC_ATTR = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escAttr = (t) => String(t).replace(/[&<>"']/g, (ch) => ESC_ATTR[ch]);
const ogDir = path.join(config.dataDir, 'og');
r.get('/og/:code.jpg', wrap(async (req, res) => {
  const c = pubCard(req.params.code); if (!c || c.is_demo) return bad(res, 'not_found', 404);
  const file = path.join(ogDir, `${c.code}-${String(c.image_full).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24)}.jpg`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(ogDir, { recursive: true });
    const src = path.join(config.mediaDir, 'full', c.image_full);
    const card = await sharp(src).resize({ height: 600, fit: 'inside' }).jpeg({ quality: 86 }).toBuffer();
    const meta = await sharp(card).metadata();
    // 1200×630: карта целиком по центру на тёмном фоне проекта
    await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#060c1e' } })
      .composite([{ input: card, left: Math.round((1200 - meta.width) / 2), top: Math.round((630 - meta.height) / 2) }]).jpeg({ quality: 85 }).toFile(file);
  }
  res.set('Cache-Control', 'public, max-age=86400').type('jpeg').sendFile(file);
}));
r.get('*', (req, res) => {
  const base = req.site.base;
  if (!cachedIndex.has(base) || !config.isProduction) cachedIndex.set(base, indexHtml(base));
  const html = cachedIndex.get(base);
  const og = ogFor(req);
  if (og) {
    const tags = `<meta property="og:type" content="website">${og.home ? '' : '<meta property="og:site_name" content="Dialogue Cards">'}<meta property="og:title" content="${escAttr(og.title)}"><meta property="og:description" content="${escAttr(og.desc || OG_DESC)}"><meta property="og:image" content="${escAttr(og.image)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:url" content="${escAttr(og.url)}"><meta name="twitter:card" content="summary_large_image">`;
    // приглашение и личные ссылки — не для поисковиков
    if (!og.home) res.set('X-Robots-Tag', 'noindex'); // главную индексировать можно
    const page = og.plainTitle ? html.replace(/<meta name="description" content="[^"]*">/, () => `<meta name="description" content="${escAttr(og.desc)}">`) : html;
    return res.set('Cache-Control', 'no-cache').type('html').send(page.replace('</head>', () => `${tags}\n</head>`).replace(/<title>[^<]*<\/title>/, () => (og.home ? '<title>Dialogue Cards</title>' : og.plainTitle ? `<title>${escAttr(og.title)}</title>` : `<title>${escAttr(og.title)} · Dialogue Cards</title>`))); // функции: «$» в тексте вопроса — обычный символ
  }
  res.set('Cache-Control', 'no-cache').type('html').send(html);
});

r.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err && err.code === 'bad_image_type') return bad(res, 'bad_image_type');
  if (err && err.code === 'bad_file_type') return bad(res, 'bad_file_type');
  if (err && err.code === 'bad_media_type') return bad(res, 'bad_media_type');
  console.error(err);
  if (err instanceof multer.MulterError) return bad(res, err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : 'upload_error');
  bad(res, 'server_error', 500);
});
// Один и тот же набор адресов — на каждом входе: '/dialogue-cards' (портал) и '' (dialogue.cards); без SITE_URL — только BASE_PATH.
// На своём домене старые адреса с /dialogue-cards/ ведут в корень (ссылки, скопированные с портала).
if (config.siteUrl && site.appHost) {
  app.use(config.siteBasePath, (req, res, next) => (String(req.get('host') || '').toLowerCase() === site.appHost ? res.redirect(301, '/' + req.originalUrl.slice(config.siteBasePath.length).replace(/^\/+/, '')) : next()));
}
for (const m of site.mounts()) app.use(m || '/', r);
const B = site.mounts()[0];
if (B && !config.siteUrl) app.get('/', (req, res) => res.redirect(B + '/'));

if (require.main === module) {
  if (auth.ownerPasswordTooShort()) {
    console.error(`ERROR: ADMIN_PASSWORD is shorter than ${config.minAdminPassword} characters: owner password login is disabled. Set a longer ADMIN_PASSWORD (for example: openssl rand -base64 24) and restart.`);
  } else if (!config.adminPassword) {
    console.warn(config.isProduction ? 'ADMIN_PASSWORD is not set: owner login is disabled.' : 'ADMIN_PASSWORD is not set: using development password "dcards-dev".');
  }
  console.log(`Demo mode: ${config.demoMode ? 'on' : 'off'}; mail: ${mail.connected() ? 'SMTP' : 'not connected (letters shown on screen)'}`);
  app.listen(config.port, () => console.log(`Dialogue Cards: http://localhost:${config.port}${B}/`));
  retention.schedule(); // удаление устаревших записей без аккаунта: при запуске и раз в 6 часов
  // файлы окончательно отклонённых работ (срок для пересмотра истёк или решение окончательное) — при запуске и раз в час
  const sweep = () => { try { reviews.sweepRejected(); } catch (e) { console.error('reviews sweep:', e.message); } };
  sweep(); setInterval(sweep, 3600e3).unref();
  // исходники, сохранённые до 08.12.2026: убрать место съёмки и другие личные данные (один раз, в фоне)
  setTimeout(() => require('./strip-meta').cleanStored([path.join(config.mediaDir, 'originals'), path.join(config.mediaDir, 'works', 'originals')], path.join(config.dataDir, '.originals-clean-v1'))
    .then((n) => { if (n) console.log(`originals cleaned: ${JSON.stringify(n)}`); }).catch((e) => console.error('originals clean:', e.message)), 5000).unref();
}

module.exports = app;
