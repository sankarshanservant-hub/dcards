// Прямая публикация иллюстрации администратором (13.12.2026): «Карты» → «Добавить иллюстрацию». Без заявки, очереди и решения
// куратора — карта сразу в галерее. Те же правила, что у авторской подачи (JPEG/PNG по содержимому, до 10 МБ, кадр 7 : 12 —
// server/author-image.js), та же обработка изображения и та же вставка карты, что при публикации работы администратором
// (cards.processImage → cards.insertCard → collection.added): код, подпись, разрешение на печать, миниатюры, «Изменения в
// коллекции» у фасилитаторов. Записи в works не создаётся — карта не попадает ни в одну очередь.
// Повтор (двойное нажатие, обрыв связи после записи) — по ключу операции от клиента: та же карта, второй не будет.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');
const cards = require('./cards');
const authorImage = require('./author-image');

db.exec(`CREATE TABLE IF NOT EXISTS admin_publish_ops (
  op_key TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL,
  card_code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);

const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const PRINT = ['not_set', 'allowed', 'denied'];
const inflight = new Map();
const removeFiles = (img) => { for (const [d, f] of [['full', img.full], ['thumb', img.thumb], ['originals', img.original]]) { try { fs.unlinkSync(path.join(config.mediaDir, d, f)); } catch { /* уже нет */ } } };
const opByKey = (key) => db.prepare('SELECT card_code FROM admin_publish_ops WHERE op_key = ?').get(key);

/** Авторы для выбора в форме: аккаунты с ролью автора (имя для подписи — как при публикации работы). */
function artists() {
  return db.prepare(`SELECT u.id, COALESCE(NULLIF(u.public_name, ''), u.name) AS name FROM users u
    JOIN user_roles r ON r.user_id = u.id AND r.role = 'artist' WHERE u.is_demo = 0 ORDER BY name COLLATE NOCASE LIMIT 500`).all()
    .filter((a) => String(a.name || '').trim());
}

function parse(body) {
  const key = String((body && body.clientKey) || '');
  if (!KEY_RE.test(key)) return { error: 'bad_request' };
  const rawArtist = String((body && body.artistId) || '');
  let artistId = null; let author = String((body && body.author) || '').trim().slice(0, 200);
  if (rawArtist) {
    if (!/^[1-9]\d{0,15}$/.test(rawArtist)) return { error: 'bad_request' };
    const a = db.prepare(`SELECT u.id, COALESCE(NULLIF(u.public_name, ''), u.name) AS name FROM users u
      JOIN user_roles r ON r.user_id = u.id AND r.role = 'artist' WHERE u.id = ? AND u.is_demo = 0`).get(Number(rawArtist));
    if (!a) return { error: 'artist_not_found' };
    artistId = a.id; author = String(a.name || '').trim().slice(0, 200); // подпись — имя аккаунта автора, как при публикации работы
  }
  if (!author) return { error: 'author_required' };
  const print = String((body && body.printPermission) || 'not_set');
  if (!PRINT.includes(print)) return { error: 'bad_request' };
  return { key, artistId, author, print };
}

async function run(admin, file, v) {
  const done = opByKey(v.key); if (done) return { ok: true, cardCode: done.card_code, repeated: true };
  const c = await authorImage.check(file && file.buffer);
  if (c.error) return { error: c.error, width: c.width, height: c.height };
  let img;
  try { img = await cards.processImage(file.buffer, file.originalname); } catch { return { error: 'image_type' }; }
  let added = null;
  const res = db.transaction(() => {
    const again = opByKey(v.key); if (again) return { ok: true, cardCode: again.card_code, repeated: true, dup: true };
    const card = cards.insertCard({ author: v.author, image_full: img.full, image_thumb: img.thumb, image_original: img.original,
      width: img.width, height: img.height, artist_id: v.artistId, is_demo: 0, source: 'upload' });
    if (v.print !== 'not_set') db.prepare('UPDATE cards SET print_permission = ? WHERE id = ?').run(v.print, card.id);
    db.prepare('INSERT INTO admin_publish_ops (op_key, admin_id, card_code) VALUES (?, ?, ?)').run(v.key, admin.id, card.code);
    added = card;
    return { ok: true, cardCode: card.code };
  })();
  if (res.dup) { removeFiles(img); delete res.dup; }
  if (added) { try { require('./collection').added(db.prepare('SELECT * FROM cards WHERE id = ?').get(added.id)); } catch (e) { console.error('collection:', e.message); } }
  return res;
}

/** → { ok, cardCode, repeated? } или { error }. Только администратор (проверяет маршрут /api/admin). */
async function publish(admin, file, body) {
  const v = parse(body); if (v.error) return v;
  if (!file) return { error: 'no_images' };
  const id = v.key;
  if (inflight.has(id)) { const r = await inflight.get(id); return r.error ? r : { ...r, repeated: true }; }
  const p = run(admin, file, v);
  inflight.set(id, p);
  try { return await p; } finally { inflight.delete(id); }
}

module.exports = { publish, artists, KEY_RE };
