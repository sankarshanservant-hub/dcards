// Push-уведомления (Web Push, VAPID) о сообщениях в чатах. Только по согласию человека; email о чатах не отправляется.
// Ключи VAPID создаются один раз и хранятся в DATA_DIR/vapid.json (не в репозитории).
// Кому: автору сообщения, на которое ответили («Ответы на мои сообщения»), упомянутым («Упоминания меня»),
// и тем, кто включил для комнаты «Все сообщения». Одно сообщение — не больше одного уведомления человеку.
const fs = require('fs');
const path = require('path');
const webpush = require('web-push');
const db = require('./db');
const community = require('./community');

const config = require('./config');
const site = require('./site');
const DATA_DIR = config.dataDir;
const SUBJECT = process.env.VAPID_SUBJECT || (config.publicUrl ? config.publicUrl + (config.siteUrl ? '' : config.basePath) + '/' : 'https://dialogue.cards/');
const MODES = ['all', 'mentions', 'none'];
const ROOM_TITLE = { general: 'Общий чат', curators: 'Чат кураторов', facilitators: 'Чат фасилитаторов' };

let keys = null;
// Порядок: ключи из окружения (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, например в /etc/dcards.env — там их можно хранить
// вместе с паролем владельца), затем DATA_DIR/vapid.json, иначе создаются новые. Потеря ключей не опасна: браузеры
// с разрешением сами переподпишутся на новый ключ при следующем открытии сайта (public/js/push.js, syncPush).
function vapid() {
  if (keys) return keys;
  const file = path.join(DATA_DIR, 'vapid.json');
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) keys = { publicKey: process.env.VAPID_PUBLIC_KEY.trim(), privateKey: process.env.VAPID_PRIVATE_KEY.trim() };
  else try { keys = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* ещё нет */ }
  if (!keys || !keys.publicKey || !keys.privateKey) {
    keys = webpush.generateVAPIDKeys();
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
  }
  webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
  return keys;
}

// Можно подменить в тестах (сеть к push-сервисам в тестовой среде закрыта).
let sender = (sub, payload, opts) => webpush.sendNotification(sub, payload, opts);
function setSender(fn) { sender = fn; }

// Категории уведомлений (аудит 26.11.2026). «Получать все уведомления» на странице — выбор всех применимых категорий.
// Настройки решают, что приходит на устройство (push); история в приложении (колокольчик) записывается всегда.
const CATS = ['replies', 'mentions', 'direct', 'exchanges', 'meetings', 'applications', 'works', 'collection', 'curation', 'admin'];
/** Какие категории есть у человека — по его ролям (у администратора — все). */
function categoriesFor(roles = []) {
  const has = (r) => roles.includes(r) || roles.includes('admin');
  return CATS.filter((c) => (c === 'works' ? has('artist') : c === 'collection' ? has('facilitator') : c === 'curation' ? has('curator') : c === 'admin' ? roles.includes('admin') : true));
}
/** Вид события колокольчика → категория push. */
const KIND_CAT = { exchange_round: 'exchanges', exchange_answered: 'exchanges', eagle_answered: 'exchanges', story_proposed: 'exchanges', story_agreed: 'exchanges', group: 'exchanges',
  registration: 'meetings', registrations: 'meetings', meeting_new: 'meetings', application: 'applications',
  work_published: 'works', work_returned: 'works', work_rejected: 'works', collection_removed: 'collection', collection_updated: 'collection',
  curator_queue: 'curation', curator_stories: 'curation', curator_story_complaints: 'curation', author_text_offer: 'works', story_warning: 'direct', curator_discuss: 'curation', curator_outcome: 'curation', admin_application: 'admin', admin_recommendation: 'admin', meeting_admin: 'admin',
  direct: 'direct', direct_admin: 'direct',
  review_request: 'curation', review_result: 'works', appeal_result: 'works', review_admin: 'admin', appeal_new: 'admin' };
const prefsOf = (userId) => {
  const p = db.prepare('SELECT * FROM notify_prefs WHERE user_id = ?').get(userId);
  const out = { enabled: p ? !!p.enabled : true };
  for (const c of CATS) out[c] = p ? p[c] !== 0 : true;
  return out;
};
function setPrefs(userId, patch = {}) {
  const cur = prefsOf(userId);
  const v = { ...cur };
  for (const k of ['enabled', ...CATS]) if (typeof patch[k] === 'boolean') v[k] = patch[k];
  // выбрана хотя бы одна категория — общий признак включён (старые записи с enabled = 0 не глушат выбранное)
  if (CATS.some((c) => typeof patch[c] === 'boolean' && patch[c])) v.enabled = true;
  const cols = ['enabled', ...CATS];
  db.prepare(`INSERT INTO notify_prefs (user_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})
    ON CONFLICT(user_id) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`).run(userId, ...cols.map((c) => (v[c] ? 1 : 0)));
  return prefsOf(userId);
}
const roomMode = (userId, room) => (db.prepare('SELECT mode FROM chat_notify WHERE user_id = ? AND room = ?').get(userId, room) || {}).mode || 'mentions';
function setRoomMode(userId, room, mode) {
  if (!MODES.includes(mode)) return { error: 'bad_mode' };
  db.prepare(`INSERT INTO chat_notify (user_id, room, mode) VALUES (?, ?, ?) ON CONFLICT(user_id, room) DO UPDATE SET mode = excluded.mode`).run(userId, room, mode);
  return { ok: true, mode };
}

// Подписки принимаются только от служб push браузеров (Google, Mozilla, Apple, Microsoft): сервер отправляет уведомления
// лишь на их адреса (тот же список, что у сайта: avadhut-archive mirror/push.mjs, PUSH_HOSTS).
const PUSH_HOST_RE = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+(\.[a-z0-9-]+)*\.push\.apple\.com|[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com|[a-z0-9-]+(\.[a-z0-9-]+)*\.wns\.windows\.com)$/;
function pushEndpointOk(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return false;
  let u; try { u = new URL(endpoint); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && PUSH_HOST_RE.test(u.hostname);
}
function subscribe(user, sub, ua = '') {
  if (user.is_demo) return { error: 'push_demo' }; // демо-аккаунты общие — уведомления пришли бы чужим людям
  const s = sub || {};
  const endpoint = String(s.endpoint || '');
  const k = s.keys || {};
  if (!pushEndpointOk(endpoint) || !k.p256dh || !k.auth) return { error: 'bad_subscription' };
  // Уже известный адрес переходит к другому человеку только вместе с ключом этой подписки (тот же браузер).
  const r = db.prepare(`INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, ua, app_url) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua, app_url = excluded.app_url, last_error = NULL
    WHERE push_subscriptions.user_id = excluded.user_id OR push_subscriptions.auth = excluded.auth`)
    .run(user.id, endpoint, String(k.p256dh).slice(0, 200), String(k.auth).slice(0, 100), String(ua).slice(0, 200), site.appUrl());
  if (!r.changes) return { error: 'bad_subscription' };
  return { ok: true };
}
function unsubscribe(user, endpoint) {
  db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(user.id, String(endpoint || ''));
  return { ok: true };
}
function status(user) {
  const roles = db.prepare('SELECT role FROM user_roles WHERE user_id = ?').all(user.id).map((r) => r.role);
  const subs = db.prepare('SELECT endpoint, created_at, last_ok_at, last_error FROM push_subscriptions WHERE user_id = ?').all(user.id);
  return { publicKey: vapid().publicKey, devices: subs.length, subscriptions: subs.map((s) => ({ endpoint: s.endpoint, lastOkAt: s.last_ok_at, lastError: s.last_error ? (/^(HTTP \d{3}|send_failed)$/.test(s.last_error) ? s.last_error : 'send_failed') : null })), categories: categoriesFor(roles), prefs: prefsOf(user.id) };
}

async function deliver(userId, payload) {
  vapid();
  const subs = db.prepare('SELECT * FROM push_subscriptions WHERE user_id = ?').all(userId);
  let sent = 0;
  for (const s of subs) {
    // ссылка — от корня приложения («/team/…»); полный адрес — того входа, где оформлена подписка (dialogue.cards или портал).
    // Подписки до 21.11.2026 — с портала (harekrishna.info/dialogue-cards/).
    const rel = payload && typeof payload.url === 'string' && payload.url.startsWith('/') && !payload.url.startsWith('//');
    const app = s.app_url || (config.siteUrl ? config.siteUrl + config.siteBasePath : (config.publicUrl ? config.publicUrl + config.basePath : config.basePath));
    const body = rel ? { ...payload, url: app + payload.url } : payload;
    try {
      await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(body), { TTL: 86400, urgency: 'normal' });
      db.prepare("UPDATE push_subscriptions SET last_ok_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = NULL WHERE id = ?").run(s.id);
      sent++;
    } catch (e) {
      const code = e && e.statusCode;
      if (code === 404 || code === 410) db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id); // подписка больше не действует
      else db.prepare('UPDATE push_subscriptions SET last_error = ? WHERE id = ?').run(Number.isInteger(code) ? `HTTP ${code}` : 'send_failed', s.id); // только код ответа, без текста службы
    }
  }
  return sent;
}

/** Кому и почему отправить уведомление о новом сообщении. → Map(userId → 'reply' | 'mention' | 'reply_mention' | 'all') */
function recipients(messageId) {
  const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(messageId);
  if (!m || m.deleted_at) return new Map();
  const out = new Map();
  const add = (uid, why) => {
    if (!uid || uid === m.user_id) return;
    const prev = out.get(uid);
    if (!prev) out.set(uid, why);
    else if ((prev === 'reply' && why === 'mention') || (prev === 'mention' && why === 'reply')) out.set(uid, 'reply_mention');
  };
  const owner = community.dmOwner(m.room);
  if (owner) { // личная переписка: участнику — от администрации, администраторам — от участника
    const to = m.user_id === owner ? db.prepare("SELECT DISTINCT u.id FROM users u JOIN user_roles r ON r.user_id = u.id WHERE r.role = 'admin' AND u.is_demo = ?").all(m.is_demo ? 1 : 0).map((x) => x.id) : [owner];
    for (const uid of to) if (uid !== m.user_id) out.set(uid, 'direct');
    for (const [uid] of [...out]) { const u = db.prepare('SELECT is_demo FROM users WHERE id = ?').get(uid); const p = prefsOf(uid); if (!u || u.is_demo || !p.enabled || p.direct === false) out.delete(uid); }
    return out;
  }
  if (m.reply_to) { const o = db.prepare('SELECT user_id FROM chat_messages WHERE id = ?').get(m.reply_to); if (o) add(o.user_id, 'reply'); }
  let ment = []; try { ment = JSON.parse(m.mentions || '[]'); } catch { /* */ }
  for (const id of ment) add(Number(id), 'mention');
  for (const r of db.prepare("SELECT user_id FROM chat_notify WHERE room = ? AND mode = 'all'").all(m.room)) if (!out.has(r.user_id)) add(r.user_id, 'all');
  // фильтры: доступ к комнате, демо, общий переключатель, режим комнаты, категории
  for (const [uid, why] of [...out]) {
    const u = db.prepare('SELECT id, is_demo FROM users WHERE id = ?').get(uid);
    const p = prefsOf(uid); const mode = roomMode(uid, m.room);
    const catOk = why === 'all' ? true : why === 'reply' ? p.replies : why === 'mention' ? p.mentions : (p.replies || p.mentions);
    const ok = u && !u.is_demo && !(m.is_demo && !u.is_demo) && community.userCanRoom(m.room, uid) && p.enabled && mode !== 'none'
      && (mode === 'all' || (why !== 'all' && catOk));
    if (!ok) out.delete(uid);
  }
  return out;
}

/** После сохранения сообщения: уведомления в фоне. Повторно об одном сообщении не уведомляем (push_log). */
function onMessage(messageId) {
  const m = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(messageId);
  if (!m) return Promise.resolve([]);
  const author = (db.prepare('SELECT COALESCE(NULLIF(public_name, \'\'), name) AS n FROM users WHERE id = ?').get(m.user_id) || {}).n || '';
  const jobs = [];
  for (const [uid, why] of recipients(messageId)) {
    const fresh = db.prepare('INSERT OR IGNORE INTO push_log (user_id, message_id, reason) VALUES (?, ?, ?)').run(uid, messageId, why).changes;
    if (!fresh) continue;
    if (why === 'direct') { // текст сообщения на экран блокировки не выводим — только приглашение открыть
      const owner = community.dmOwner(m.room); const toOwner = uid === owner;
      const en = (db.prepare('SELECT lang FROM users WHERE id = ?').get(uid) || {}).lang === 'en';
      const title = toOwner ? (en ? 'Message from the Dialogue Cards team' : 'Сообщение от администрации') : `${author} · ${en ? 'message to the team' : 'сообщение администрации'}`;
      jobs.push(deliver(uid, { title, body: en ? 'Open to read' : 'Откройте, чтобы прочитать', url: toOwner ? '/me/messages' : `/admin/messages/${owner}`, tag: `dc-dm${owner}` }).then((n) => ({ uid, why, sent: n })));
      continue;
    }
    const lead = why === 'all' ? '' : why === 'mention' ? 'Упомянул(а) вас: ' : 'Ответ: ';
    const body = lead + (community.excerpt(m.text, 120) || 'Изображение');
    jobs.push(deliver(uid, { title: `${author} · ${ROOM_TITLE[m.room] || 'Чат'}`, body, url: `/team/${m.room}?m=${m.id}`, tag: `dc-m${m.id}` }).then((n) => ({ uid, why, sent: n })));
  }
  return Promise.all(jobs);
}
/**
 * Автору — об изменении статуса работы: фактическая публикация (решение администратора), возврат на доработку, отклонение.
 * Одно уведомление на решение (push_work_log); рекомендация кураторов и обсуждение автору не приходят. Нажатие открывает работу.
 */
const WORK_TEXT = { approve: 'Работа опубликована в галерее', return: 'Работу вернули на доработку — причина в кабинете', reject: 'Работа отклонена — причина в кабинете' };
function onWorkDecision(decisionId) {
  const d = db.prepare('SELECT * FROM decisions WHERE id = ?').get(decisionId);
  if (!d || !WORK_TEXT[d.action]) return Promise.resolve(0);
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(d.work_id);
  const u = w && db.prepare('SELECT id, is_demo FROM users WHERE id = ?').get(w.artist_id);
  if (!u || u.is_demo || w.is_demo) return Promise.resolve(0);
  const p = prefsOf(u.id); if (!p.enabled || !p.works) return Promise.resolve(0);
  if (!db.prepare('INSERT OR IGNORE INTO push_work_log (decision_id, user_id) VALUES (?, ?)').run(d.id, u.id).changes) return Promise.resolve(0);
  return deliver(u.id, { title: 'Dialogue Cards · Кабинет автора', body: WORK_TEXT[d.action], url: `/artist/works/${w.id}`, tag: `dc-w${w.id}-${d.id}` });
}
/** Проверочное уведомление — по нажатию самого человека. */
function test(user) {
  return deliver(user.id, { title: 'Dialogue Cards', body: 'Уведомления включены. Так будут приходить ответы и упоминания.', url: '/me/notifications', tag: 'dc-test' });
}

// Колокольчик приглашает вернуться push-уведомлением (нейтральный текст) — по общим настройкам человека.
require('./bell').onPush((uid, payload, kind) => {
  const u = db.prepare('SELECT is_demo FROM users WHERE id = ?').get(uid); if (!u || u.is_demo) return;
  const p = prefsOf(uid); if (!p.enabled) return;
  if (/^work_/.test(kind)) return; // о решениях по работам — onWorkDecision (своя настройка «Решения по моим работам»)
  const cat = KIND_CAT[kind]; if (cat && p[cat] === false) return; // категория выключена — только запись в колокольчике
  // ссылки колокольчика — от корня приложения («/x/…»); полный адрес подставляет deliver (по адресу подписки)
  deliver(uid, payload).catch(() => {});
});

module.exports = { CATS, KIND_CAT, categoriesFor, vapid, pushEndpointOk, subscribe, unsubscribe, status, prefsOf, setPrefs, roomMode, setRoomMode, recipients, onMessage, onWorkDecision, test, setSender, MODES };
