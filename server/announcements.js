// Объявления проекта (13.12.2026). Публикует администратор: заголовок (обязательно) и текст (по желанию). Одна публикация —
// одна запись в ленте «Объявления» общего чата и одно уведомление в колокольчике каждого зарегистрированного участника на момент
// публикации. Прочитано или нет — это отметка того самого уведомления: открыл запись из колокольчика или из чата — отметка одна.
// Кто зарегистрировался позже, уведомления не получал — для него запись не «новая», но в ленте видна.
// Повтор публикации с тем же ключом операции (двойное нажатие, сбой сети) возвращает ту же запись и ничего не рассылает.
const db = require('./db');
const bell = require('./bell');

db.exec(`CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  recipients INTEGER NOT NULL DEFAULT 0,
  op_key TEXT UNIQUE,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);`);

const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ID_RE = /^[1-9]\d{0,15}$/;
const url = (id) => `/team/general/announcements/${id}`;
const dedupe = (id) => `ann:${id}`;
const out = (a, read) => ({ id: a.id, title: a.title, body: a.body, createdAt: a.created_at, url: url(a.id), ...(read === undefined ? {} : { read }) });

const create = db.transaction((user, title, body, key) => {
  const isDemo = user.is_demo ? 1 : 0;
  if (key) {
    const ex = db.prepare('SELECT * FROM announcements WHERE op_key = ?').get(key);
    if (ex) return { ok: true, repeated: true, announcement: { ...out(ex), recipients: ex.recipients } };
  }
  const id = Number(db.prepare('INSERT INTO announcements (title, body, created_by, op_key, is_demo) VALUES (?, ?, ?, ?, ?)')
    .run(title, body, user.id, key || null, isDemo).lastInsertRowid);
  // получатели — все зарегистрированные участники этой области (настоящие или демо) на момент публикации
  let n = 0;
  for (const r of db.prepare('SELECT id FROM users WHERE is_demo = ?').all(isDemo)) {
    if (bell.add({ userId: r.id }, { kind: 'announcement', title, body: 'Объявление проекта', url: url(id), dedupe: dedupe(id), isDemo: !!isDemo, push: false })) n++;
  }
  db.prepare('UPDATE announcements SET recipients = ? WHERE id = ?').run(n, id);
  const a = db.prepare('SELECT * FROM announcements WHERE id = ?').get(id);
  return { ok: true, created: true, announcement: { ...out(a), recipients: n } };
});

/** Публикация (только администратор — проверяет маршрут). */
function publish(user, b) {
  const title = String((b && b.title) || '').trim();
  const body = String((b && b.body) || '').replace(/\r\n?/g, '\n').trim();
  const key = b && b.key != null ? String(b.key) : '';
  if (!title) return { error: 'title_required' };
  if (title.length > 200) return { error: 'title_too_long' };
  if (body.length > 10000) return { error: 'body_too_long' };
  if (key && !KEY_RE.test(key)) return { error: 'bad_key' };
  return create(user, title, body, key);
}

// «Не прочитано» — у этого человека есть непрочитанное уведомление о записи (dedupe 'ann:<id>').
/** Лента для вошедшего: от новых к старым, с отметкой «прочитано». Открытие ленты ничего не отмечает. */
function list(user, showDemo) {
  const rows = db.prepare(`SELECT a.*, EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = ? AND n.dedupe = 'ann:' || a.id AND n.read_at IS NULL) AS unread FROM announcements a WHERE (? = 1 OR a.is_demo = 0) ORDER BY a.id DESC LIMIT 200`)
    .all(user.id, showDemo ? 1 : 0);
  const items = rows.map((a) => out(a, !a.unread));
  return { items, unread: rows.filter((a) => a.unread).length };
}
function one(user, rawId, showDemo) {
  if (!ID_RE.test(String(rawId))) return { error: 'not_found' };
  const a = db.prepare(`SELECT a.*, EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = ? AND n.dedupe = 'ann:' || a.id AND n.read_at IS NULL) AS unread FROM announcements a WHERE a.id = ? AND (? = 1 OR a.is_demo = 0)`)
    .get(user.id, Number(rawId), showDemo ? 1 : 0);
  if (!a) return { error: 'not_found' };
  return { announcement: out(a, !a.unread) };
}
/** Открыл запись — отметка того же уведомления колокольчика. */
function markRead(user, rawId, showDemo) {
  const r = one(user, rawId, showDemo); if (r.error) return r;
  db.prepare("UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id = ? AND dedupe = ? AND read_at IS NULL")
    .run(user.id, dedupe(r.announcement.id));
  return { ok: true };
}
/** Для администратора: опубликованные с числом получателей. */
function adminList(showDemo) {
  return db.prepare('SELECT * FROM announcements WHERE (? = 1 OR is_demo = 0) ORDER BY id DESC LIMIT 200').all(showDemo ? 1 : 0)
    .map((a) => ({ ...out(a), recipients: a.recipients }));
}

module.exports = { publish, list, one, markRead, adminList, url };
