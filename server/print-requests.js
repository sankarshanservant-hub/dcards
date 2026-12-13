// Предварительные заявки на печатные колоды (26.11.2026; общая страница /print-request — 13.12.2026). Сроки печати не определены:
// собираем спрос. 15.12.2026: заявку оставляет только вошедший (гость видит тираж и цены и входит по коду); одна действующая
// заявка на человека. Когда тираж готов к запуску, администратор считает заказ (цена за колоду + доставка), публикует расчёт —
// заявитель получает уведомление и подтверждает заказ в приложении (new → quoted → confirmed; done — «обработана», как было).
// Видят заявки администратор и назначенные ответственные (роль print, только чтение). Старые гостевые заявки остаются в списке.
const db = require('./db');
const bell = require('./bell');
const { demoWhere } = require('./demo-scope');
const { EMAIL_RE } = require('./auth');

const cols = db.prepare('PRAGMA table_info(print_requests)').all().map((c) => c.name);
if (!cols.includes('count')) db.exec('ALTER TABLE print_requests ADD COLUMN count INTEGER');
if (!cols.includes('country')) db.exec("ALTER TABLE print_requests ADD COLUMN country TEXT NOT NULL DEFAULT ''");
if (!cols.includes('city')) db.exec("ALTER TABLE print_requests ADD COLUMN city TEXT NOT NULL DEFAULT ''");
if (!cols.includes('comment')) db.exec("ALTER TABLE print_requests ADD COLUMN comment TEXT NOT NULL DEFAULT ''");
if (!cols.includes('updated_at')) db.exec('ALTER TABLE print_requests ADD COLUMN updated_at TEXT');
if (!cols.includes('contact_email')) db.exec('ALTER TABLE print_requests ADD COLUMN contact_email TEXT'); // email гостя для ответа
if (!cols.includes('visitor')) db.exec('ALTER TABLE print_requests ADD COLUMN visitor TEXT');             // браузер гостя (X-DC-Visitor)
if (!cols.includes('op_key')) db.exec('ALTER TABLE print_requests ADD COLUMN op_key TEXT');               // ключ операции: повтор — та же запись
// Расчёт и подтверждение заказа (15.12.2026). Суммы — в целых рублях. Черновик расчёта (цена за колоду, доставка, итог) видит
// только команда; заявитель видит опубликованный расчёт (pub_*), версия расчёта — для уведомления и подтверждения.
for (const [c, t] of [['price_per_deck', 'INTEGER'], ['delivery_price', 'INTEGER'], ['total', 'INTEGER'], ['quote_version', 'INTEGER NOT NULL DEFAULT 0'],
  ['pub_price', 'INTEGER'], ['pub_delivery', 'INTEGER'], ['pub_total', 'INTEGER'], ['quote_published_at', 'TEXT'], ['confirmed_at', 'TEXT'], ['confirmed_total', 'INTEGER']]) {
  if (!cols.includes(c)) db.exec(`ALTER TABLE print_requests ADD COLUMN ${c} ${t}`);
}
// Старые базы: user_id без NOT NULL (гостевые заявки 13.12.2026) и статусы new → quoted → confirmed (done — как было).
// Таблица пересобирается, все строки переносятся как есть.
{
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'print_requests'").get();
  if (row && (/user_id\s+INTEGER\s+NOT NULL/i.test(row.sql) || !/'confirmed'/.test(row.sql))) {
    const names = db.prepare('PRAGMA table_info(print_requests)').all().map((c) => c.name).join(', ');
    db.exec(`PRAGMA foreign_keys = OFF; BEGIN;
      CREATE TABLE print_requests_new (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','quoted','confirmed','done')), is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), count INTEGER, country TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', updated_at TEXT, contact_email TEXT, visitor TEXT, op_key TEXT,
        price_per_deck INTEGER, delivery_price INTEGER, total INTEGER, quote_version INTEGER NOT NULL DEFAULT 0,
        pub_price INTEGER, pub_delivery INTEGER, pub_total INTEGER, quote_published_at TEXT, confirmed_at TEXT, confirmed_total INTEGER);
      INSERT INTO print_requests_new (${names}) SELECT ${names} FROM print_requests;
      DROP TABLE print_requests; ALTER TABLE print_requests_new RENAME TO print_requests; COMMIT; PRAGMA foreign_keys = ON;`);
  }
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS print_requests_op_key ON print_requests(op_key) WHERE op_key IS NOT NULL');

const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ACTIVE = "status IN ('new','quoted','confirmed')";
const num = (v) => (v == null ? null : Number(v));
/** Опубликованный расчёт и подтверждение — то, что видит сам заявитель (черновик команды сюда не попадает). */
const quoteOut = (p) => (p.status === 'quoted' || p.status === 'confirmed' || (p.status === 'done' && p.quote_version > 0)) && p.pub_total != null
  ? { pricePerDeck: num(p.pub_price), delivery: num(p.pub_delivery), total: num(p.pub_total), version: p.quote_version, publishedAt: p.quote_published_at }
  : null;
const out = (p) => p && {
  id: p.id, count: p.count, country: p.country, city: p.city, comment: p.comment || p.note || '', status: p.status, createdAt: p.created_at, updatedAt: p.updated_at || p.created_at,
  quote: quoteOut(p), confirmedTotal: num(p.confirmed_total), confirmedAt: p.confirmed_at || null,
};
/** Заявка человека: действующая (новая, с расчётом, подтверждённая) — в приоритете, иначе последняя. */
function mine(userId) {
  return out(db.prepare(`SELECT * FROM print_requests WHERE user_id = ? ORDER BY (${ACTIVE}) DESC, id DESC LIMIT 1`).get(userId)) || null;
}
function validate(b) {
  const raw = b && b.count;
  const count = typeof raw === 'number' ? raw : /^\s*\d+\s*$/.test(String(raw ?? '')) ? Number(raw) : NaN;
  if (!Number.isInteger(count) || count < 1 || count > 10000) return { error: 'count_invalid' };
  const country = String((b && b.country) || '').trim().slice(0, 100);
  const city = String((b && b.city) || '').trim().slice(0, 100);
  if (!country) return { error: 'country_required' };
  if (!city) return { error: 'city_required' };
  return { count, country, city, comment: String((b && b.comment) || '').trim().slice(0, 2000) };
}
const byKey = (key) => (KEY_RE.test(String(key || '')) ? db.prepare('SELECT * FROM print_requests WHERE op_key = ?').get(String(key)) : null);
/**
 * Новая заявка или исправление своей «новой» — только вошедшему (15.12.2026: гостевой отправки больше нет), заявка привязана
 * к аккаунту на сервере. Повтор той же отправки (ключ операции) — та же запись. Пока по заявке готовится или подтверждён
 * заказ, новую не создаём: одна действующая заявка на человека.
 */
const save = db.transaction((user, body) => {
  const v = validate(body); if (v.error) return v;
  const key = KEY_RE.test(String(body.key || '')) ? String(body.key) : null;
  const again = key && byKey(key);
  if (again) return again.user_id === user.id ? { ok: true, created: false, request: out(again) } : { error: 'bad_key' };
  const cur = db.prepare(`SELECT * FROM print_requests WHERE user_id = ? AND ${ACTIVE} ORDER BY id DESC LIMIT 1`).get(user.id);
  if (cur && cur.status !== 'new') return { error: 'print_request_locked' };
  if (cur) {
    db.prepare("UPDATE print_requests SET count = ?, country = ?, city = ?, comment = ?, op_key = COALESCE(?, op_key), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(v.count, v.country, v.city, v.comment, key, cur.id);
    return { ok: true, updated: true, request: mine(user.id) };
  }
  db.prepare('INSERT INTO print_requests (user_id, note, count, country, city, comment, is_demo, op_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(user.id, '', v.count, v.country, v.city, v.comment, user.is_demo ? 1 : 0, key);
  return { ok: true, created: true, request: mine(user.id) };
});
/**
 * Подтверждение заказа заявителем (15.12.2026): только своя заявка с опубликованным расчётом; одна транзакция — проверка и запись
 * без перерыва. Повтор (двойное нажатие, вторая вкладка) отвечает тем же подтверждением и ничего не меняет. version — версия
 * расчёта, которую человек видел: если команда успела опубликовать другой, подтверждение не проходит.
 */
const confirm = db.transaction((user, id, version) => {
  const p = db.prepare('SELECT * FROM print_requests WHERE id = ? AND user_id = ?').get(id, user.id);
  if (!p) return { error: 'not_found' };
  if (p.status === 'confirmed' || (p.status === 'done' && p.confirmed_at)) return { ok: true, confirmed: false, request: out(p) };
  if (p.status !== 'quoted') return { error: 'print_not_quoted' };
  if (version != null && Number(version) !== p.quote_version) return { error: 'print_quote_changed', request: out(p) };
  db.prepare("UPDATE print_requests SET status = 'confirmed', confirmed_total = pub_total, confirmed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND status = 'quoted'").run(id);
  return { ok: true, confirmed: true, request: out(db.prepare('SELECT * FROM print_requests WHERE id = ?').get(id)) };
});
const RUB_MAX = 100000000; // сто миллионов рублей — заведомо больше любой суммы заказа
const rub = (v) => {
  const s = typeof v === 'number' ? String(v) : String(v ?? '').replace(/\s+/g, '');
  return /^\d{1,9}$/.test(s) && Number(s) <= RUB_MAX ? Number(s) : null;
};
/** Черновик расчёта (администратор): цена за колоду и доставка в целых рублях; после подтверждения заказа — нельзя. */
const saveQuote = db.transaction((id, body) => {
  const p = db.prepare('SELECT * FROM print_requests WHERE id = ?').get(id);
  if (!p) return { error: 'not_found' };
  if (p.status === 'confirmed' || p.status === 'done') return { error: 'print_quote_locked' };
  const price = rub(body && body.pricePerDeck); const delivery = rub(body && body.delivery);
  if (price == null || price < 1) return { error: 'print_price_invalid' };
  if (delivery == null) return { error: 'print_delivery_invalid' };
  const total = (Number(p.count) || 0) * price + delivery;
  db.prepare('UPDATE print_requests SET price_per_deck = ?, delivery_price = ?, total = ? WHERE id = ?').run(price, delivery, total, id);
  return { ok: true, request: staffRow(db.prepare(`${STAFF_SQL} WHERE p.id = ?`).get(id)) };
});
/**
 * «Опубликовать расчёт»: сохранённые суммы становятся видны заявителю, статус — «расчёт отправлен», одно личное уведомление
 * в колокольчике. Тот же расчёт ещё раз — ничего не меняет и второго уведомления не шлёт (версия расчёта не растёт).
 */
const publishQuote = db.transaction((id) => {
  const p = db.prepare('SELECT * FROM print_requests WHERE id = ?').get(id);
  if (!p) return { error: 'not_found' };
  if (p.status === 'confirmed' || p.status === 'done') return { error: 'print_quote_locked' };
  if (p.price_per_deck == null || p.delivery_price == null) return { error: 'print_quote_unsaved' };
  const total = (Number(p.count) || 0) * p.price_per_deck + p.delivery_price;
  const same = p.status === 'quoted' && p.pub_price === p.price_per_deck && p.pub_delivery === p.delivery_price && p.pub_total === total;
  if (!same) {
    db.prepare("UPDATE print_requests SET status = 'quoted', total = ?, pub_price = price_per_deck, pub_delivery = delivery_price, pub_total = ?, quote_version = quote_version + 1, quote_published_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .run(total, total, id);
  }
  const q = db.prepare('SELECT * FROM print_requests WHERE id = ?').get(id);
  let notified = false;
  if (q.user_id) {
    notified = !!bell.add({ userId: q.user_id }, { kind: 'print_decks', title: 'Колоды готовы к печати. Подтвердите ваш заказ', body: '',
      url: '/print-request?from=bell#order', dedupe: `print:quote:${q.id}:${q.quote_version}`, isDemo: !!q.is_demo });
  }
  return { ok: true, published: !same, notified, request: staffRow(db.prepare(`${STAFF_SQL} WHERE p.id = ?`).get(id)) };
});
/** Отметить обработанной (как было): статус «done», суммы и подтверждение остаются. */
function markDone(id) {
  const r = db.prepare("UPDATE print_requests SET status = 'done' WHERE id = ?").run(id);
  return r.changes ? { ok: true } : { error: 'not_found' };
}
/** Для администратора и ответственного за печать: число колод, география, кто и как связаться, расчёт и подтверждение.
 *  Старые заявки (из кабинета фасилитатора и гостевые до 15.12.2026) и новые — одна таблица. */
const staffRow = (p) => ({
  ...out(p), userId: p.user_id || null, guest: p.user_id == null, name: p.name || '', email: p.user_id == null ? p.contact_email || '' : p.email || '', note: p.note, isDemo: !!p.is_demo,
  draft: { pricePerDeck: num(p.price_per_deck), delivery: num(p.delivery_price), total: num(p.total) },
});
const STAFF_SQL = `SELECT p.*, COALESCE(NULLIF(u.public_name,''), u.name) AS name, u.email FROM print_requests p LEFT JOIN users u ON u.id = p.user_id`;
const STAFF_ORDER = "CASE p.status WHEN 'new' THEN 0 WHEN 'quoted' THEN 1 WHEN 'confirmed' THEN 2 ELSE 3 END";
function list(showDemo) { // showDemo — область демо-данных (demoScope): false / true / 'only'
  return db.prepare(`${STAFF_SQL} WHERE ${demoWhere(showDemo, 'p.is_demo')} ORDER BY ${STAFF_ORDER}, p.id DESC LIMIT 300`).all().map(staffRow);
}
/** Одна заявка; нет такой (или вне области демо) — null. */
function one(id, showDemo) {
  const p = db.prepare(`${STAFF_SQL} WHERE p.id = ? AND ${demoWhere(showDemo, 'p.is_demo')}`).get(id);
  return p ? staffRow(p) : null;
}
/**
 * Сколько колод в предварительных заявках текущего тиража (13.12.2026, страница заявки): сумма «количества» по действующим
 * заявкам (новые, с расчётом, подтверждённые), без демо. Только число — без людей, городов и комментариев; показывается всем.
 * Только чтение: ничего не отправляет и суммы расчётов не меняет.
 */
function total() {
  const r = db.prepare(`SELECT COALESCE(SUM(count), 0) AS n, COUNT(*) AS requests FROM print_requests WHERE ${ACTIVE} AND is_demo = 0`).get();
  return { decks: Number(r.n) || 0, requests: Number(r.requests) || 0 };
}

// Ответственные за печатные колоды (роль print): список и назначение по email — только подтверждённому аккаунту.
function staffPeople() {
  return db.prepare(`SELECT u.id, COALESCE(NULLIF(u.public_name,''), u.name) AS name, u.email FROM user_roles r JOIN users u ON u.id = r.user_id
    WHERE r.role = 'print' AND u.is_demo = 0 ORDER BY r.granted_at, u.id`).all().map((x) => ({ id: x.id, name: x.name || '', email: x.email || '' }));
}
/** Подтверждённый аккаунт: есть email, хотя бы раз вошёл, не демо. */
const confirmedUser = (email) => {
  const e = String(email || '').trim().toLowerCase();
  if (!e || e.length > 200 || !EMAIL_RE.test(e)) return null;
  const t = db.prepare('SELECT id, email, last_login_at, is_demo FROM users WHERE email = ?').get(e);
  return t && t.email && t.last_login_at && !t.is_demo ? t : null;
};
module.exports = { total, mine, save, confirm, saveQuote, publishQuote, markDone, list, one, validate, staffPeople, confirmedUser, KEY_RE };
