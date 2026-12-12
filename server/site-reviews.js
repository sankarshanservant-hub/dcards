// Отзывы о проекте и о прошедших встречах Dialogue Flow (12.12.2026). Без регистрации: текст и, по желанию, имя.
// Закрытые: отзыв о встрече видят её фасилитатор и администратор, отзыв о проекте — администратор. Публикации пока нет.
// (Не путать с server/feedback.js — кнопка «?» для портала — и с отзывами участников живой встречи в server/live.js.)
const db = require('./db');
const bell = require('./bell');

db.exec(`CREATE TABLE IF NOT EXISTS site_feedback (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                                   -- project | meeting
  date_id INTEGER REFERENCES meeting_dates(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '', text TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id), visitor_id TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS site_feedback_date ON site_feedback(date_id);
CREATE INDEX IF NOT EXISTS site_feedback_kind ON site_feedback(kind, id);`);

const MAX_TEXT = 4000;
const MAX_NAME = 80;
// Отзыв о встрече принимаем с её начала (фасилитатор показывает QR в конце) и 60 дней после.
const WINDOW_MS = 60 * 24 * 3600 * 1000;

const nowIso = () => new Date().toISOString();
const clean = (s, max) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);

/** Дата встречи, о которой можно оставить отзыв: есть, уже началась, не отменена, встреча не снята; демо — только в демо. */
function openDate(dateId, showDemo) {
  if (!Number.isInteger(dateId) || dateId <= 0) return null;
  const d = db.prepare(`SELECT d.id, d.starts_at, d.status, m.id AS mid, m.title, m.status AS mstatus, m.is_demo, m.facilitator_id, m.timezone
    FROM meeting_dates d JOIN meetings m ON m.id = d.meeting_id WHERE d.id = ?`).get(dateId);
  if (!d || d.status !== 'active' || d.mstatus === 'removed') return null;
  if (d.is_demo && !showDemo) return null;
  const t = Date.parse(d.starts_at); const now = Date.now();
  if (!(t <= now) || now - t > WINDOW_MS) return null;
  return d;
}

/** Для шапки формы: название и время встречи. */
function meetingInfo(dateId, showDemo) {
  const d = openDate(dateId, showDemo);
  if (!d) return { error: 'not_found' };
  return { dateId: d.id, title: d.title, startsAt: d.starts_at, timezone: d.timezone };
}

/** Новый отзыв. dateId — null для отзыва о проекте. */
function submit({ user, visitor, showDemo }, { dateId, name, text }) {
  const t = clean(text, MAX_TEXT + 1);
  if (!t) return { error: 'site_feedback_empty' };
  if (t.length > MAX_TEXT) return { error: 'site_feedback_long' };
  const n = clean(name, MAX_NAME).replace(/\n/g, ' ');
  let date = null;
  if (dateId != null) {
    date = openDate(dateId, showDemo);
    if (!date) return { error: 'not_found' };
  }
  const demo = date ? !!date.is_demo : !!(user && user.is_demo);
  const info = db.prepare(`INSERT INTO site_feedback (kind, date_id, name, text, user_id, visitor_id, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(date ? 'meeting' : 'project', date ? date.id : null, n, t, user ? user.id : null, user ? null : (visitor || null), demo ? 1 : 0);
  const id = Number(info.lastInsertRowid);
  if (date) {
    const count = db.prepare('SELECT COUNT(*) AS n FROM site_feedback WHERE date_id = ?').get(date.id).n;
    bell.add({ userId: date.facilitator_id }, { kind: 'meeting_feedback', title: `Отзывы о встрече «${date.title}»: ${count}`, body: '', url: `/m/${date.id}`, group: `sf:d${date.id}`, count, isDemo: demo });
  } else {
    const count = db.prepare(`SELECT COUNT(*) AS n FROM site_feedback WHERE kind = 'project' AND is_demo = ? AND created_at >= ?`).get(demo ? 1 : 0, new Date(Date.now() - 7 * 864e5).toISOString()).n;
    for (const uid of bell.usersWithRole('admin', demo)) bell.add({ userId: uid }, { kind: 'admin_site_feedback', title: `Отзывы о проекте за неделю: ${count}`, body: '', url: '/admin/feedback', group: 'sf:project', count, isDemo: demo });
  }
  return { ok: true, id };
}

const rowOut = (r) => ({ id: r.id, kind: r.kind, dateId: r.date_id, name: r.name, text: r.text, createdAt: r.created_at, isDemo: !!r.is_demo,
  ...(r.title !== undefined ? { meetingTitle: r.title, startsAt: r.starts_at, meetingId: r.mid } : {}) });

/** Отзывы о дате встречи — права проверяет вызывающий (фасилитатор встречи или администратор). */
function forDate(dateId) {
  return db.prepare('SELECT * FROM site_feedback WHERE date_id = ? ORDER BY id DESC LIMIT 500').all(dateId).map(rowOut);
}
/** Для администратора: kind = project | meeting. */
function adminList(kind, showDemo) {
  const k = kind === 'meeting' ? 'meeting' : 'project';
  const dw = (sd) => (sd ? '1=1' : 'f.is_demo = 0');
  const rows = k === 'meeting'
    ? db.prepare(`SELECT f.*, m.title, d.starts_at, m.id AS mid FROM site_feedback f JOIN meeting_dates d ON d.id = f.date_id JOIN meetings m ON m.id = d.meeting_id
        WHERE f.kind = 'meeting' AND ${dw(showDemo)} ORDER BY f.id DESC LIMIT 500`).all()
    : db.prepare(`SELECT f.* FROM site_feedback f WHERE f.kind = 'project' AND ${dw(showDemo)} ORDER BY f.id DESC LIMIT 500`).all();
  const count = (kk) => db.prepare(`SELECT COUNT(*) AS n FROM site_feedback f WHERE f.kind = ? AND ${dw(showDemo)}`).get(kk).n;
  return { kind: k, items: rows.map(rowOut), counts: { project: count('project'), meeting: count('meeting') } };
}

module.exports = { MAX_TEXT, MAX_NAME, openDate, meetingInfo, submit, forDate, adminList };
