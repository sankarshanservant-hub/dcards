// Предварительные заявки на печатные колоды (26.11.2026). Печатных колод пока нет, сроки не определены: собираем спрос,
// не оформляем покупку — без оплаты, цен и сроков. 13.12.2026: заявку оставляет любой — и гость (с email для связи), и
// участник любой роли; общая страница /print-request. Видят заявки администратор и назначенный ответственный (роль print).
// У вошедшего — одна действующая заявка: пока она «новая», повторная отправка её исправляет. У гостя — так же в пределах
// браузера; повтор той же отправки (ключ операции от клиента) возвращает ту же запись.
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
// Гостевые заявки: user_id может быть пустым. Старые базы — пересобрать таблицу без NOT NULL, все строки переносятся как есть.
{
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'print_requests'").get();
  if (row && /user_id\s+INTEGER\s+NOT NULL/i.test(row.sql)) {
    const names = db.prepare('PRAGMA table_info(print_requests)').all().map((c) => c.name).join(', ');
    db.exec(`PRAGMA foreign_keys = OFF; BEGIN;
      CREATE TABLE print_requests_new (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done')), is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), count INTEGER, country TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', updated_at TEXT, contact_email TEXT, visitor TEXT, op_key TEXT);
      INSERT INTO print_requests_new (${names}) SELECT ${names} FROM print_requests;
      DROP TABLE print_requests; ALTER TABLE print_requests_new RENAME TO print_requests; COMMIT; PRAGMA foreign_keys = ON;`);
  }
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS print_requests_op_key ON print_requests(op_key) WHERE op_key IS NOT NULL');

const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const out = (p) => p && { id: p.id, count: p.count, country: p.country, city: p.city, comment: p.comment || p.note || '', status: p.status, createdAt: p.created_at, updatedAt: p.updated_at || p.created_at };
/** Последняя заявка человека (новая — в приоритете). */
function mine(userId) {
  return out(db.prepare("SELECT * FROM print_requests WHERE user_id = ? ORDER BY (status = 'new') DESC, id DESC LIMIT 1").get(userId)) || null;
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
/** Новая заявка или исправление своей «новой». Повторная отправка не создаёт вторую заявку. */
function save(user, body) {
  const v = validate(body); if (v.error) return v;
  const key = KEY_RE.test(String(body.key || '')) ? String(body.key) : null;
  const again = key && byKey(key);
  if (again) return again.user_id === user.id ? { ok: true, created: false, request: out(again) } : { error: 'bad_key' };
  const cur = db.prepare("SELECT * FROM print_requests WHERE user_id = ? AND status = 'new' ORDER BY id DESC LIMIT 1").get(user.id);
  if (cur) {
    db.prepare("UPDATE print_requests SET count = ?, country = ?, city = ?, comment = ?, op_key = COALESCE(?, op_key), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(v.count, v.country, v.city, v.comment, key, cur.id);
    return { ok: true, updated: true, request: mine(user.id) };
  }
  db.prepare('INSERT INTO print_requests (user_id, note, count, country, city, comment, is_demo, op_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(user.id, '', v.count, v.country, v.city, v.comment, user.is_demo ? 1 : 0, key);
  return { ok: true, created: true, request: mine(user.id) };
}
const outGuest = (p) => p && { ...out(p), email: p.contact_email };
/** Последняя заявка гостя из этого браузера. */
function mineGuest(visitor) {
  if (!visitor) return null;
  return outGuest(db.prepare("SELECT * FROM print_requests WHERE user_id IS NULL AND visitor = ? ORDER BY (status = 'new') DESC, id DESC LIMIT 1").get(visitor)) || null;
}
/** Заявка гостя: email обязателен; ключ операции обязателен (повтор — та же запись); в пределах браузера — одна «новая». */
function saveGuest(body, visitor) {
  const v = validate(body); if (v.error) return v;
  const email = String((body && body.email) || '').trim().toLowerCase();
  if (!email) return { error: 'email_required' };
  if (email.length > 200 || !EMAIL_RE.test(email)) return { error: 'bad_email' };
  const key = String((body && body.key) || '');
  if (!KEY_RE.test(key)) return { error: 'bad_request' };
  const again = byKey(key);
  if (again) return again.user_id == null && (again.visitor || null) === (visitor || null) ? { ok: true, created: false, request: outGuest(again) } : { error: 'bad_key' };
  const cur = visitor && db.prepare("SELECT * FROM print_requests WHERE user_id IS NULL AND visitor = ? AND status = 'new' ORDER BY id DESC LIMIT 1").get(visitor);
  if (cur) {
    db.prepare("UPDATE print_requests SET count = ?, country = ?, city = ?, comment = ?, contact_email = ?, op_key = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(v.count, v.country, v.city, v.comment, email, key, cur.id);
    return { ok: true, updated: true, request: mineGuest(visitor) };
  }
  const r = db.prepare('INSERT INTO print_requests (user_id, note, count, country, city, comment, contact_email, visitor, op_key) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run('', v.count, v.country, v.city, v.comment, email, visitor || null, key);
  return { ok: true, created: true, request: outGuest(db.prepare('SELECT * FROM print_requests WHERE id = ?').get(Number(r.lastInsertRowid))) };
}
/** Для администратора и ответственного за печать: число колод, география, кто и как связаться. Старые заявки (из кабинета
 *  фасилитатора) и новые (с общей страницы, в том числе гостевые) — одна таблица. */
const staffRow = (p) => ({ ...out(p), userId: p.user_id || null, guest: p.user_id == null, name: p.name || '', email: p.user_id == null ? p.contact_email || '' : p.email || '', note: p.note, isDemo: !!p.is_demo });
const STAFF_SQL = `SELECT p.*, COALESCE(NULLIF(u.public_name,''), u.name) AS name, u.email FROM print_requests p LEFT JOIN users u ON u.id = p.user_id`;
function list(showDemo) { // showDemo — область демо-данных (demoScope): false / true / 'only'
  return db.prepare(`${STAFF_SQL} WHERE ${demoWhere(showDemo, 'p.is_demo')} ORDER BY (p.status = 'new') DESC, p.id DESC LIMIT 300`).all().map(staffRow);
}
/** Одна заявка; нет такой (или вне области демо) — null. */
function one(id, showDemo) {
  const p = db.prepare(`${STAFF_SQL} WHERE p.id = ? AND ${demoWhere(showDemo, 'p.is_demo')}`).get(id);
  return p ? staffRow(p) : null;
}
/**
 * Когда появится реальная возможность заказа: уведомление в приложении каждому заявителю (одно на человека и событие).
 * Сейчас нигде не вызывается — колод нет, сообщать о них нельзя.
 */
function notifyAll(eventKey, title, body) {
  let n = 0;
  for (const r of db.prepare("SELECT DISTINCT user_id, is_demo FROM print_requests WHERE status = 'new'").all()) {
    if (bell.add({ userId: r.user_id }, { kind: 'print_decks', title, body, url: '/print-request', dedupe: `print:${eventKey}`, isDemo: !!r.is_demo })) n++;
  }
  return n;
}
/**
 * Сколько колод в предварительных заявках текущего тиража (13.12.2026, страница заявки): сумма «количества» по необработанным
 * заявкам, без демо. Только число — без людей, городов и комментариев; показывается всем, и гостю.
 */
function total() {
  const r = db.prepare("SELECT COALESCE(SUM(count), 0) AS n, COUNT(*) AS requests FROM print_requests WHERE status = 'new' AND is_demo = 0").get();
  return { decks: Number(r.n) || 0, requests: Number(r.requests) || 0 };
}
module.exports = { total, mine, save, mineGuest, saveGuest, list, one, notifyAll, validate, KEY_RE };
