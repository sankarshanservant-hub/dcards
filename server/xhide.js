// «Мои обмены»: удалить обмен из своего списка (11.12.2026). Удаление — только для того, кто удалил: запись остаётся,
// у второго участника (и у остальных в общем обмене) обмен виден как прежде. Отметка привязана к аккаунту и к браузеру.
const db = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS x_hidden (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, item_id INTEGER NOT NULL, user_id INTEGER REFERENCES users(id), visitor TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS x_hidden_item ON x_hidden(kind, item_id);`);

const KINDS = ['x', 'g'];
function hide(kind, itemId, user, visitor) {
  if (!KINDS.includes(kind) || (!user && !visitor)) return { error: 'not_found' };
  if (!isHidden(kind, itemId, user, visitor)) db.prepare('INSERT INTO x_hidden (kind, item_id, user_id, visitor) VALUES (?, ?, ?, ?)').run(kind, itemId, user ? user.id : null, visitor || null);
  return { ok: true };
}
function isHidden(kind, itemId, user, visitor) {
  return !!db.prepare('SELECT 1 FROM x_hidden WHERE kind = ? AND item_id = ? AND ((user_id IS NOT NULL AND user_id = ?) OR (visitor IS NOT NULL AND visitor = ?)) LIMIT 1')
    .get(kind, itemId, user ? user.id : -1, visitor || '');
}
/** Вход гостя: удалённые в этом браузере обмены остаются удалёнными и на других устройствах аккаунта. */
function claim(visitor, userId) {
  if (!visitor) return 0;
  return db.prepare('UPDATE x_hidden SET user_id = ? WHERE visitor = ? AND user_id IS NULL').run(userId, visitor).changes;
}
module.exports = { hide, isHidden, claim };
