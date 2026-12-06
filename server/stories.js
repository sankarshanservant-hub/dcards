// «Карты с историями» (05.12.2026): истории, воспоминания и размышления у карты. Отдельная сущность — не обсуждения карт
// (comments) и не сообщения; связь с картой по card_id, изображения не копируются.
// Публикация сразу + общая проверка кураторами. Три независимых состояния:
//   опубликована/удалена автором (deleted_at), скрыта модератором (hidden), проверена (checked).
// Скрытая не видна никому, кроме кураторов и администрации, независимо от отметки проверки. Правка содержательного текста
// (не только пробелы) сбрасывает проверку — история снова в «Новых»; правка скрытой её не открывает.
// Текст «От автора» (is_creation; до 06.12.2026 — «История создания») — только от автора карты (cards.artist_id), один на
// карту; показывается во вкладке «От автора» у карты, а не в общей ленте историй участников. Обычные истории автора карты
// остаются историями участников (отметка «Автор карты») — тип определяется сущностью, а не тем, кто написал.
// История создания, поданная вместе с работой, хранится у работы (work_stories) и публикуется один раз при публикации карты.
const db = require('./db');
const bell = require('./bell');
const pc = (row) => require('./cards').publicCard(row); // адреса изображений — от текущего входа

db.exec(`CREATE TABLE IF NOT EXISTS stories (
  id INTEGER PRIMARY KEY,
  card_id INTEGER NOT NULL REFERENCES cards(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  is_creation INTEGER NOT NULL DEFAULT 0,     -- история создания от автора изображения
  by_card_author INTEGER NOT NULL DEFAULT 0,  -- текст написал автор этой карты (отметка у обычной истории)
  hidden INTEGER NOT NULL DEFAULT 0, hidden_reason TEXT, hidden_by INTEGER, hidden_at TEXT,
  checked INTEGER NOT NULL DEFAULT 0, checked_by INTEGER, checked_at TEXT,
  rev INTEGER NOT NULL DEFAULT 1,             -- версия записи: устаревший экран куратора не затирает новое состояние
  client_id TEXT, source_work_id INTEGER,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  edited_at TEXT, deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_stories_card ON stories(card_id);
CREATE UNIQUE INDEX IF NOT EXISTS stories_client ON stories(user_id, client_id) WHERE client_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS stories_creation ON stories(card_id) WHERE is_creation = 1 AND deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS stories_from_work ON stories(source_work_id) WHERE source_work_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS story_mod_log (
  id INTEGER PRIMARY KEY, story_id INTEGER NOT NULL REFERENCES stories(id),
  action TEXT NOT NULL,                       -- check | hide | restore | warn | complaints_closed
  by_user INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', action_key TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_story_log ON story_mod_log(story_id);
CREATE UNIQUE INDEX IF NOT EXISTS story_log_key ON story_mod_log(story_id, action, action_key) WHERE action_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS story_complaints (
  id INTEGER PRIMARY KEY, story_id INTEGER NOT NULL REFERENCES stories(id),
  reporter TEXT NOT NULL,                     -- u<id> или браузер гостя
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',        -- open | closed
  resolution TEXT, closed_by INTEGER, closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS story_complaint_open ON story_complaints(story_id, reporter) WHERE status = 'open';
CREATE TABLE IF NOT EXISTS work_stories (    -- история создания у работы до публикации карты
  work_id INTEGER PRIMARY KEY REFERENCES works(id),
  text TEXT NOT NULL, story_id INTEGER,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);`);

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const MAX = 6000;
const clean = (t) => String(t || '').replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, MAX);
const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim(); // правка одних пробелов не считается изменением текста
const userName = (id) => { const u = db.prepare('SELECT name, public_name FROM users WHERE id = ?').get(id); return u ? (u.public_name || u.name) : ''; };
const cardBy = (code) => db.prepare("SELECT * FROM cards WHERE code = ? AND status = 'published'").get(String(code || ''));
const demoOk = (row, showDemo) => showDemo || !row.is_demo;
// Публичная история: не удалена, не скрыта, карта опубликована (и не демо на боевых страницах).
const PUBLIC = "s.deleted_at IS NULL AND s.hidden = 0 AND c.status = 'published'";

function storyOut(s, viewer) {
  const mine = !!viewer && viewer.id === s.user_id;
  return { id: s.id, text: s.text, author: userName(s.user_id), createdAt: s.created_at, editedAt: s.edited_at,
    creation: !!s.is_creation, byCardAuthor: !!s.by_card_author, mine };
}

// ---------- чтение ----------
/** Карты, у которых есть хотя бы одна публичная история; у каждой — число историй по типам. Карта — ровно один раз.
 *  kind: '' — все, 'author' — только с текстом «От автора», 'participants' — только с историями участников. */
function listCards(showDemo, kind = '') {
  const rows = db.prepare(`SELECT c.*, COUNT(s.id) AS n, SUM(s.is_creation) AS na, MAX(s.created_at) AS last
      FROM stories s JOIN cards c ON c.id = s.card_id
      WHERE ${PUBLIC} AND (? = 1 OR (s.is_demo = 0 AND c.is_demo = 0))
      GROUP BY c.id ORDER BY last DESC`).all(showDemo ? 1 : 0)
    .map((r) => ({ ...pc(r), count: r.n, authorCount: r.na || 0, participantCount: r.n - (r.na || 0) }));
  return kind === 'author' ? rows.filter((r) => r.authorCount) : kind === 'participants' ? rows.filter((r) => r.participantCount) : rows;
}
/** Лента материалов одного типа для фильтра раздела: тип, рассказчик, карта, начало текста. */
function feed(showDemo, kind) {
  const rows = db.prepare(`SELECT s.*, c.code AS card_code FROM stories s JOIN cards c ON c.id = s.card_id
      WHERE ${PUBLIC} AND s.is_creation = ? AND (? = 1 OR (s.is_demo = 0 AND c.is_demo = 0))
      ORDER BY s.created_at DESC, s.id DESC LIMIT 200`).all(kind === 'author' ? 1 : 0, showDemo ? 1 : 0);
  return rows.map((s) => {
    const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(s.card_id);
    const t = String(s.text).replace(/\s+/g, ' ').trim();
    return { id: s.id, code: s.card_code, thumb: pc(card).thumb, author: userName(s.user_id), createdAt: s.created_at,
      creation: !!s.is_creation, byCardAuthor: !!s.by_card_author, excerpt: t.length > 220 ? t.slice(0, 219) + '…' : t };
  });
}
/** Страница карты: истории участников (общая лента) и отдельно текст «От автора» (не теряется среди новых историй). */
function cardStories(code, showDemo, viewer) {
  const c = cardBy(code);
  if (!c || !demoOk(c, showDemo)) return { error: 'not_found' };
  const rows = db.prepare(`SELECT s.* FROM stories s JOIN cards c ON c.id = s.card_id WHERE s.card_id = ? AND ${PUBLIC} AND (? = 1 OR s.is_demo = 0)
      ORDER BY s.created_at ASC, s.id ASC`).all(c.id, showDemo ? 1 : 0);
  // свои скрытые — автору видны с пометкой (он понимает, что их скрыли); посторонним — нет
  const ownHidden = viewer ? db.prepare(`SELECT * FROM stories WHERE card_id = ? AND user_id = ? AND hidden = 1 AND deleted_at IS NULL ORDER BY id`).all(c.id, viewer.id) : [];
  const isCardAuthor = !!viewer && c.artist_id === viewer.id;
  const authorRow = rows.find((s) => s.is_creation);
  const authorHidden = ownHidden.find((s) => s.is_creation);
  return { card: { ...pc(c), author: c.author },
    stories: rows.filter((s) => !s.is_creation).map((s) => storyOut(s, viewer)),
    authorStory: authorRow ? storyOut(authorRow, viewer) : null,
    ownHidden: ownHidden.filter((s) => !s.is_creation).map((s) => ({ ...storyOut(s, viewer), hidden: true })),
    authorHidden: authorHidden ? { ...storyOut(authorHidden, viewer), hidden: true } : null,
    isCardAuthor,
    canCreation: isCardAuthor && !db.prepare('SELECT 1 FROM stories WHERE card_id = ? AND is_creation = 1 AND deleted_at IS NULL').get(c.id) };
}

// ---------- уведомления кураторам: агрегированно ----------
// Одна запись в колокольчике у каждого куратора, пока очередь не пуста; следующие истории её не повторяют.
// Когда очередь разобрана — запись помечается решённой, и следующая история снова создаст одно уведомление.
function newCount(showDemo = false) {
  return db.prepare(`SELECT COUNT(*) AS n FROM stories s JOIN cards c ON c.id = s.card_id WHERE ${PUBLIC} AND s.checked = 0 AND (? = 1 OR s.is_demo = 0)`).get(showDemo ? 1 : 0).n;
}
function complaintCount(showDemo = false) {
  return db.prepare(`SELECT COUNT(DISTINCT k.story_id) AS n FROM story_complaints k JOIN stories s ON s.id = k.story_id WHERE k.status = 'open' AND s.deleted_at IS NULL AND (? = 1 OR s.is_demo = 0)`).get(showDemo ? 1 : 0).n;
}
const curators = (demo) => bell.usersWithRole('curator', demo);
function notifyQueue(kind, demo) {
  const group = kind === 'new' ? `stories:new:${demo ? 1 : 0}` : `stories:complaints:${demo ? 1 : 0}`;
  for (const uid of curators(demo)) {
    const open = db.prepare('SELECT 1 FROM notifications WHERE user_id = ? AND grp = ? AND resolved = 0').get(uid, group);
    if (open) continue; // очередь уже не пуста — уведомление есть, повторно не беспокоим
    bell.add({ userId: uid }, { kind: kind === 'new' ? 'curator_stories' : 'curator_story_complaints',
      title: kind === 'new' ? 'Новые истории ждут проверки' : 'Жалобы на истории', body: '', url: kind === 'new' ? '/curator/stories' : '/curator/stories?tab=complaints',
      group, isDemo: demo });
  }
}
function settleQueues() {
  for (const demo of [false, true]) {
    if (!db.prepare(`SELECT 1 FROM stories s JOIN cards c ON c.id = s.card_id WHERE ${PUBLIC} AND s.checked = 0 AND s.is_demo = ?`).get(demo ? 1 : 0))
      bell.resolve(`stories:new:${demo ? 1 : 0}`, 'Новые истории проверены', '');
    if (!db.prepare(`SELECT 1 FROM story_complaints k JOIN stories s ON s.id = k.story_id WHERE k.status = 'open' AND s.deleted_at IS NULL AND s.is_demo = ?`).get(demo ? 1 : 0))
      bell.resolve(`stories:complaints:${demo ? 1 : 0}`, 'Жалобы на истории рассмотрены', '');
  }
}

// ---------- публикация, правка, удаление автором ----------
/** Новая история. creation — история создания (только автор карты, одна на карту). clientId — повтор не создаёт дубль. */
function create(user, { code, text, clientId, creation = false }) {
  const c = cardBy(code);
  if (!c) return { error: 'not_found' };
  if (user.is_demo !== c.is_demo && c.is_demo) return { error: 'not_found' };
  const t = clean(text);
  if (!t) return { error: 'story_empty' };
  const cid = String(clientId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || null;
  if (cid) { const dup = db.prepare('SELECT id FROM stories WHERE user_id = ? AND client_id = ?').get(user.id, cid); if (dup) return { ok: true, id: dup.id, duplicate: true }; }
  const isAuthor = c.artist_id === user.id;
  if (creation && !isAuthor) return { error: 'forbidden' };
  if (creation && db.prepare('SELECT 1 FROM stories WHERE card_id = ? AND is_creation = 1 AND deleted_at IS NULL').get(c.id)) return { error: 'creation_exists' };
  let info;
  try {
    info = db.prepare('INSERT INTO stories (card_id, user_id, text, is_creation, by_card_author, client_id, is_demo) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(c.id, user.id, t, creation ? 1 : 0, isAuthor ? 1 : 0, cid, user.is_demo ? 1 : 0);
  } catch (e) {
    // одновременный повтор того же запроса или вторая история создания — уникальный индекс
    if (cid) { const dup = db.prepare('SELECT id FROM stories WHERE user_id = ? AND client_id = ?').get(user.id, cid); if (dup) return { ok: true, id: dup.id, duplicate: true }; }
    if (creation) return { error: 'creation_exists' };
    throw e;
  }
  notifyQueue('new', !!user.is_demo);
  return { ok: true, id: Number(info.lastInsertRowid), code: c.code };
}
function own(user, id) {
  const s = db.prepare('SELECT * FROM stories WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(Number(id), user.id);
  return s || null;
}
/** Правка своей истории. Изменился смысловой текст — проверка сбрасывается (снова в «Новых»); скрытая остаётся скрытой. */
function edit(user, id, text) {
  const s = own(user, id); if (!s) return { error: 'not_found' };
  const t = clean(text); if (!t) return { error: 'story_empty' };
  const changed = norm(t) !== norm(s.text);
  if (t === s.text) return { ok: true, unchanged: true };
  const f = changed ? 1 : 0;
  db.prepare(`UPDATE stories SET text = ?, edited_at = CASE WHEN ? THEN ${NOW} ELSE edited_at END, checked = CASE WHEN ? THEN 0 ELSE checked END,
      checked_by = CASE WHEN ? THEN NULL ELSE checked_by END, checked_at = CASE WHEN ? THEN NULL ELSE checked_at END, rev = rev + 1 WHERE id = ?`)
    .run(t, f, f, f, f, s.id);
  if (changed && !s.hidden) notifyQueue('new', !!s.is_demo);
  return { ok: true, recheck: changed && !!s.checked };
}
/** Удаление автором — запись остаётся (журнал модерации и жалобы не теряются), публично не видна. */
function remove(user, id) {
  const s = own(user, id); if (!s) return { error: 'not_found' };
  db.prepare(`UPDATE stories SET deleted_at = ${NOW}, rev = rev + 1 WHERE id = ?`).run(s.id);
  settleQueues();
  return { ok: true };
}
/** Свои истории (для кабинета) — включая скрытые, с пометкой. */
function mine(user) {
  return db.prepare(`SELECT s.*, c.code FROM stories s JOIN cards c ON c.id = s.card_id WHERE s.user_id = ? AND s.deleted_at IS NULL ORDER BY s.id DESC`).all(user.id)
    .map((s) => ({ ...storyOut(s, user), code: s.code, hidden: !!s.hidden }));
}

// ---------- история создания у работы (до и после публикации карты) ----------
function workOwned(user, workId) { return db.prepare('SELECT * FROM works WHERE id = ? AND artist_id = ?').get(Number(workId), user.id); }
function workStory(user, workId) {
  const w = workOwned(user, workId); if (!w) return { error: 'not_found' };
  const card = w.card_id ? db.prepare("SELECT * FROM cards WHERE id = ? AND status = 'published'").get(w.card_id) : null;
  if (card) {
    const s = db.prepare('SELECT * FROM stories WHERE card_id = ? AND is_creation = 1 AND deleted_at IS NULL').get(card.id);
    return { published: true, code: card.code, story: s && s.user_id === user.id ? { id: s.id, text: s.text, hidden: !!s.hidden } : null, otherAuthor: !!(s && s.user_id !== user.id) };
  }
  const p = db.prepare('SELECT text FROM work_stories WHERE work_id = ? AND story_id IS NULL').get(w.id);
  return { published: false, pending: p ? p.text : '' };
}
/** Сохранить историю создания у работы. Карта уже опубликована — сразу публикуется (или правится существующая). */
function saveWorkStory(user, workId, text) {
  const w = workOwned(user, workId); if (!w) return { error: 'not_found' };
  const t = clean(text);
  const card = w.card_id ? db.prepare("SELECT * FROM cards WHERE id = ? AND status = 'published'").get(w.card_id) : null;
  if (card) {
    if (card.artist_id !== user.id) return { error: 'not_found' };
    const s = db.prepare('SELECT * FROM stories WHERE card_id = ? AND is_creation = 1 AND deleted_at IS NULL').get(card.id);
    if (!t) return s ? remove(user, s.id) : { ok: true };
    if (s) return s.user_id === user.id ? edit(user, s.id, t) : { error: 'creation_exists' };
    return create(user, { code: card.code, text: t, clientId: `work-${w.id}-${Date.now()}`, creation: true });
  }
  if (!t) { db.prepare('DELETE FROM work_stories WHERE work_id = ? AND story_id IS NULL').run(w.id); return { ok: true, pending: '' }; }
  db.prepare(`INSERT INTO work_stories (work_id, text) VALUES (?, ?) ON CONFLICT(work_id) DO UPDATE SET text = excluded.text, updated_at = ${NOW} WHERE work_stories.story_id IS NULL`).run(w.id, t);
  return { ok: true, pending: t };
}
/** Публикация карты по работе: сохранённая история создания становится публичной ровно один раз. */
function publishFromWork(workId, cardId) {
  const p = db.prepare('SELECT * FROM work_stories WHERE work_id = ?').get(workId);
  if (!p) { offerAuthorText(workId, cardId); return null; }
  if (p.story_id) return null;
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(workId);
  const c = db.prepare("SELECT * FROM cards WHERE id = ? AND status = 'published'").get(cardId);
  if (!w || !c || c.artist_id !== w.artist_id) return null;
  return db.transaction(() => {
    const ex = db.prepare('SELECT id FROM stories WHERE source_work_id = ? OR (card_id = ? AND is_creation = 1 AND deleted_at IS NULL)').get(w.id, c.id);
    if (ex) { db.prepare('UPDATE work_stories SET story_id = ? WHERE work_id = ?').run(ex.id, w.id); return ex.id; }
    const info = db.prepare(`INSERT INTO stories (card_id, user_id, text, is_creation, by_card_author, source_work_id, is_demo, created_at) VALUES (?, ?, ?, 1, 1, ?, ?, ${NOW})`)
      .run(c.id, w.artist_id, p.text, w.id, w.is_demo ? 1 : 0);
    const id = Number(info.lastInsertRowid);
    db.prepare('UPDATE work_stories SET story_id = ? WHERE work_id = ?').run(id, w.id);
    return id;
  })() && (notifyQueue('new', !!w.is_demo), true);
}
/**
 * Карта принята, а текста «От автора» нет — одно ненавязчивое предложение автору в колокольчике (без push и email).
 * Повторная публикация той же карты (новая версия) не повторяет его: dedupe по карте.
 */
function offerAuthorText(workId, cardId) {
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(workId);
  const c = db.prepare("SELECT * FROM cards WHERE id = ? AND status = 'published'").get(cardId);
  if (!w || !c || c.artist_id !== w.artist_id) return;
  if (db.prepare('SELECT 1 FROM stories WHERE card_id = ? AND is_creation = 1 AND deleted_at IS NULL').get(c.id)) return;
  bell.add({ userId: w.artist_id }, { kind: 'author_text_offer', title: `Поделитесь рассказом о карте №${String(c.code).replace(/^DC-0*/, '')}`,
    body: 'Чем вам хочется поделиться об этой карте? Это может быть вдохновение, личная история, размышление или рассказ о том, как появился образ.',
    url: `/artist/works/${w.id}`, dedupe: `author-offer:${c.id}`, isDemo: !!w.is_demo, push: false });
}
/** Истории создания из подачи: по индексу файла (только непустые, у своей работы). */
function attachToWorks(user, ids, texts) {
  ids.forEach((id, i) => { const t = clean(texts[i]); if (t) saveWorkStory(user, id, t); });
}

// ---------- жалобы ----------
function complain(reporter, id, reason, showDemo) {
  const s = db.prepare(`SELECT s.* FROM stories s JOIN cards c ON c.id = s.card_id WHERE s.id = ? AND ${PUBLIC}`).get(Number(id));
  if (!s || !demoOk(s, showDemo)) return { error: 'not_found' };
  const r = String(reason || '').trim().slice(0, 1000);
  const info = db.prepare('INSERT OR IGNORE INTO story_complaints (story_id, reporter, reason) VALUES (?, ?, ?)').run(s.id, reporter, r);
  if (info.changes) notifyQueue('complaints', !!s.is_demo);
  return { ok: true, repeated: !info.changes };
}

// ---------- кураторы: общая очередь и независимые действия ----------
function staffOut(s) {
  const row = db.prepare('SELECT * FROM cards WHERE id = ?').get(s.card_id); const c = row ? { code: row.code, image_thumb: pc(row).thumb } : {};
  const complaints = db.prepare(`SELECT id, reason, created_at FROM story_complaints WHERE story_id = ? AND status = 'open' ORDER BY id`).all(s.id);
  return { id: s.id, rev: s.rev, text: s.text, author: userName(s.user_id), userId: s.user_id, code: c.code, thumb: c.image_thumb,
    createdAt: s.created_at, editedAt: s.edited_at, creation: !!s.is_creation, byCardAuthor: !!s.by_card_author, deleted: !!s.deleted_at,
    hidden: !!s.hidden, hiddenReason: s.hidden ? s.hidden_reason : null, hiddenBy: s.hidden ? userName(s.hidden_by) : null, hiddenAt: s.hidden_at,
    checked: !!s.checked, checkedBy: s.checked ? userName(s.checked_by) : null, checkedAt: s.checked_at, isDemo: !!s.is_demo,
    complaints: complaints.map((k) => ({ id: k.id, reason: k.reason, createdAt: k.created_at })) };
}
function staffList(tab, showDemo, filter = '') {
  const d = showDemo ? 1 : 0;
  let rows;
  if (tab === 'complaints') rows = db.prepare(`SELECT s.* FROM stories s WHERE s.deleted_at IS NULL AND (? = 1 OR s.is_demo = 0)
      AND EXISTS (SELECT 1 FROM story_complaints k WHERE k.story_id = s.id AND k.status = 'open') ORDER BY s.id DESC LIMIT 200`).all(d);
  else if (tab === 'checked') rows = filter === 'hidden'
    ? db.prepare(`SELECT s.* FROM stories s WHERE s.hidden = 1 AND (? = 1 OR s.is_demo = 0) ORDER BY s.hidden_at DESC LIMIT 200`).all(d)
    : db.prepare(`SELECT s.* FROM stories s WHERE s.checked = 1 AND s.hidden = 0 AND s.deleted_at IS NULL AND (? = 1 OR s.is_demo = 0) ORDER BY s.checked_at DESC LIMIT 200`).all(d);
  else rows = db.prepare(`SELECT s.* FROM stories s JOIN cards c ON c.id = s.card_id WHERE ${PUBLIC} AND s.checked = 0 AND (? = 1 OR s.is_demo = 0) ORDER BY s.id ASC LIMIT 200`).all(d);
  return { tab, items: rows.map(staffOut), counts: { new: newCount(showDemo), complaints: complaintCount(showDemo) } };
}
function logOf(id) {
  return db.prepare('SELECT * FROM story_mod_log WHERE story_id = ? ORDER BY id').all(Number(id))
    .map((l) => ({ action: l.action, by: userName(l.by_user), reason: l.reason, at: l.created_at }));
}
const KEY = (k) => String(k || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || null;
/** Действие модерации. Уже сделанное другим куратором не повторяется — ответ { already, by, at } и актуальное состояние. */
function moderate(staff, id, action, { reason = '', key = '', rev = null } = {}) {
  const s = db.prepare('SELECT * FROM stories WHERE id = ?').get(Number(id));
  if (!s) return { error: 'not_found' };
  if (staff.is_demo && !s.is_demo) return { error: 'demo_readonly' };
  const r = String(reason || '').trim().slice(0, 1000);
  const k = KEY(key);
  const log = (act, why) => db.prepare('INSERT OR IGNORE INTO story_mod_log (story_id, action, by_user, reason, action_key) VALUES (?, ?, ?, ?, ?)').run(s.id, act, staff.id, why, k).changes;
  const res = db.transaction(() => {
    if (action === 'check') {
      // устаревший экран: история изменилась (правка автора) после того, как её открыли, — не отмечаем непрочитанный текст
      if (rev != null && Number(rev) !== s.rev && !s.checked) return { error: 'stale', story: staffOut(s) };
      const ch = db.prepare(`UPDATE stories SET checked = 1, checked_by = ?, checked_at = ${NOW}, rev = rev + 1 WHERE id = ? AND checked = 0`).run(staff.id, s.id).changes;
      if (!ch) return { ok: true, already: true, by: userName(s.checked_by), at: s.checked_at };
      log('check', ''); return { ok: true };
    }
    if (action === 'hide') {
      if (!r) return { error: 'reason_required' };
      const ch = db.prepare(`UPDATE stories SET hidden = 1, hidden_reason = ?, hidden_by = ?, hidden_at = ${NOW}, rev = rev + 1 WHERE id = ? AND hidden = 0`).run(r, staff.id, s.id).changes;
      if (!ch) return { ok: true, already: true, by: userName(s.hidden_by), at: s.hidden_at };
      log('hide', r);
      // скрытие решает жалобы на этот текст
      const cl = db.prepare(`UPDATE story_complaints SET status = 'closed', resolution = 'hidden', closed_by = ?, closed_at = ${NOW} WHERE story_id = ? AND status = 'open'`).run(staff.id, s.id).changes;
      if (cl) log('complaints_closed', 'hidden');
      return { ok: true };
    }
    if (action === 'restore') {
      const ch = db.prepare(`UPDATE stories SET hidden = 0, hidden_reason = NULL, hidden_by = NULL, hidden_at = NULL, rev = rev + 1 WHERE id = ? AND hidden = 1`).run(s.id).changes;
      if (!ch) return { ok: true, already: true };
      log('restore', r); return { ok: true };
    }
    if (action === 'warn') {
      if (!r) return { error: 'reason_required' };
      if (k && db.prepare('SELECT 1 FROM story_mod_log WHERE story_id = ? AND action = ? AND action_key = ?').get(s.id, 'warn', k)) return { ok: true, already: true };
      log('warn', r);
      const lid = db.prepare('SELECT id FROM story_mod_log WHERE story_id = ? AND action = ? ORDER BY id DESC LIMIT 1').get(s.id, 'warn').id;
      return { ok: true, warnId: lid };
    }
    if (action === 'close_complaints') {
      const ch = db.prepare(`UPDATE story_complaints SET status = 'closed', resolution = 'no_violation', closed_by = ?, closed_at = ${NOW} WHERE story_id = ? AND status = 'open'`).run(staff.id, s.id).changes;
      if (!ch) return { ok: true, already: true };
      log('complaints_closed', r || 'no_violation'); return { ok: true };
    }
    return { error: 'bad_action' };
  })();
  if (res.ok && res.warnId) {
    // предупреждение — участнику в колокольчик, один раз на действие; к какой истории и что исправить
    const c = db.prepare('SELECT code FROM cards WHERE id = ?').get(s.card_id) || {};
    bell.add({ userId: s.user_id }, { kind: 'story_warning', title: `Предупреждение по вашей истории к карте №${String(c.code || '').replace(/^DC-/, '')}`,
      body: r, url: `/stories/${c.code}#s-${s.id}`, dedupe: `sw:${res.warnId}`, isDemo: !!s.is_demo });
    delete res.warnId;
  }
  if (res.ok && !res.already) settleQueues();
  if (res.ok) res.story = staffOut(db.prepare('SELECT * FROM stories WHERE id = ?').get(s.id));
  return res;
}
const counts = (showDemo) => ({ new: newCount(showDemo), complaints: complaintCount(showDemo) });

module.exports = { feed, offerAuthorText, listCards, cardStories, create, edit, remove, mine, workStory, saveWorkStory, publishFromWork, attachToWorks,
  complain, staffList, moderate, logOf, counts, settleQueues, clean, norm };
