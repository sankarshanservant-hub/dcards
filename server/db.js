const fs = require('fs');
const path = require('path');
// Встроенная в Node.js 22 база SQLite (node:sqlite): не нужна сборка нативных модулей на сервере.
// Предупреждение «SQLite is an experimental feature» не выводим — остальные предупреждения Node остаются.
const emitWarning = process.emitWarning;
process.emitWarning = (w, ...rest) => (String(w && w.message || w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...rest));
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, 'dcards.sqlite'));
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

// db.transaction(fn) — как в better-sqlite3: всё внутри fn выполняется атомарно; вложенные вызовы — через SAVEPOINT.
let depth = 0;
db.transaction = (fn) => (...args) => {
  const sp = `sp${depth}`;
  db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
  depth += 1;
  try {
    const result = fn(...args);
    depth -= 1;
    db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
    return result;
  } catch (e) {
    depth -= 1;
    db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw e;
  }
};

const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

db.exec(`
-- ---------- люди и роли ----------
CREATE TABLE IF NOT EXISTS users (
  id           INTEGER PRIMARY KEY,
  email        TEXT UNIQUE,                    -- может быть пустым у заведённых вручную (например, автор первой колоды)
  name         TEXT NOT NULL,
  public_name  TEXT NOT NULL DEFAULT '',       -- публичное имя или псевдоним
  is_demo      INTEGER NOT NULL DEFAULT 0,
  demo_key     TEXT UNIQUE,                    -- для демо-пользователей: artist, curator, …
  created_at   TEXT NOT NULL DEFAULT ${NOW},
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS user_roles (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('artist','curator','facilitator','admin','print')),
  granted_by INTEGER,
  granted_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (user_id, role)
);
CREATE TABLE IF NOT EXISTS login_codes (
  id         INTEGER PRIMARY KEY,
  email      TEXT NOT NULL,
  code_hash  TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  used_at    TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS outbox (           -- все письма сайта: отправленные или показанные в демо-режиме
  id         INTEGER PRIMARY KEY,
  to_email   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  status     TEXT NOT NULL,                    -- sent | demo | failed
  error      TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);

-- ---------- карты ----------
CREATE TABLE IF NOT EXISTS cards (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  number        INTEGER NOT NULL UNIQUE,
  author        TEXT NOT NULL DEFAULT '',
  image_full    TEXT NOT NULL,
  image_thumb   TEXT NOT NULL,
  image_original TEXT,
  width         INTEGER NOT NULL,
  height        INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','removed')),
  source        TEXT NOT NULL DEFAULT 'upload',
  created_at    TEXT NOT NULL DEFAULT ${NOW},
  published_at  TEXT NOT NULL DEFAULT ${NOW},
  removed_at    TEXT
);
CREATE TABLE IF NOT EXISTS card_versions (    -- прежние изображения карты после одобренного «исправления»
  id          INTEGER PRIMARY KEY,
  card_id     INTEGER NOT NULL REFERENCES cards(id),
  image_full  TEXT NOT NULL,
  image_thumb TEXT NOT NULL,
  width       INTEGER NOT NULL,
  height      INTEGER NOT NULL,
  work_id     INTEGER,
  replaced_at TEXT NOT NULL DEFAULT ${NOW}
);

-- ---------- подборки и выбор ----------
CREATE TABLE IF NOT EXISTS collections (
  id          INTEGER PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  title       TEXT NOT NULL,
  is_test     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT ${NOW},
  updated_at  TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS collection_cards (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  card_id       INTEGER NOT NULL REFERENCES cards(id),
  position      INTEGER NOT NULL,
  added_at      TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (collection_id, card_id)
);
CREATE TABLE IF NOT EXISTS selections (
  id            INTEGER PRIMARY KEY,
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  card_id       INTEGER NOT NULL REFERENCES cards(id),
  visitor_id    TEXT NOT NULL,
  round         INTEGER NOT NULL DEFAULT 1,
  is_test       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT ${NOW},
  cancelled_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_sel_card ON selections(card_id) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sel_visitor ON selections(collection_id, visitor_id);
CREATE TABLE IF NOT EXISTS card_offers (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  card_id       INTEGER NOT NULL REFERENCES cards(id),
  visitor_id    TEXT NOT NULL,
  is_test       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (collection_id, card_id, visitor_id)
);

-- ---------- работы авторов и кураторская проверка ----------
CREATE TABLE IF NOT EXISTS submissions (       -- одна отправка (может содержать несколько работ)
  id                INTEGER PRIMARY KEY,
  artist_id         INTEGER NOT NULL REFERENCES users(id),
  terms_version     TEXT NOT NULL,
  terms_accepted_at TEXT NOT NULL,
  is_demo           INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS works (
  id             INTEGER PRIMARY KEY,
  submission_id  INTEGER NOT NULL REFERENCES submissions(id),
  artist_id      INTEGER NOT NULL REFERENCES users(id),
  kind           TEXT NOT NULL DEFAULT 'new' CHECK (kind IN ('new','replacement')),
  target_card_id INTEGER REFERENCES cards(id),   -- для новой версии опубликованной карты
  status         TEXT NOT NULL DEFAULT 'submitted'
                 CHECK (status IN ('submitted','discussion','needs_changes','rejected','published','withdrawn')),
  assigned_to    INTEGER REFERENCES users(id),
  card_id        INTEGER REFERENCES cards(id),   -- карта, созданная или обновлённая этой работой
  is_demo        INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT ${NOW},
  updated_at     TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS work_versions (
  id             INTEGER PRIMARY KEY,
  work_id        INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  n              INTEGER NOT NULL,
  image_full     TEXT NOT NULL,
  image_thumb    TEXT NOT NULL,
  image_original TEXT,
  width          INTEGER NOT NULL,
  height         INTEGER NOT NULL,
  note           TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (work_id, n)
);
CREATE TABLE IF NOT EXISTS decisions (         -- история работы: каждое действие куратора и автора
  id               INTEGER PRIMARY KEY,
  work_id          INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  version_n        INTEGER NOT NULL,
  actor_id         INTEGER NOT NULL REFERENCES users(id),
  action           TEXT NOT NULL,              -- submitted, resubmitted, approve, return, reject, assign, discuss, vote, withdraw
  criteria         TEXT NOT NULL DEFAULT '[]', -- номера критериев (JSON)
  comment          TEXT NOT NULL DEFAULT '',
  replacement_type TEXT,                       -- fix | new (для новой версии карты)
  to_user_id       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS votes (
  work_id    INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  curator_id INTEGER NOT NULL REFERENCES users(id),
  vote       TEXT NOT NULL CHECK (vote IN ('approve','return','reject')),
  comment    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (work_id, curator_id)
);
CREATE TABLE IF NOT EXISTS criteria (
  id             INTEGER PRIMARY KEY,
  number         INTEGER NOT NULL UNIQUE,
  text           TEXT NOT NULL,
  is_placeholder INTEGER NOT NULL DEFAULT 0     -- 1 = временная формулировка, ждёт текста из PDF владельца
);

-- ---------- обсуждения и чаты ----------
CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY,
  card_id    INTEGER NOT NULL REFERENCES cards(id),
  user_id    INTEGER NOT NULL REFERENCES users(id),
  text       TEXT NOT NULL,
  is_demo    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  deleted_at TEXT,
  deleted_by INTEGER
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id         INTEGER PRIMARY KEY,
  room       TEXT NOT NULL,                        -- general | curators | facilitators (права — в community.ROOMS)
  user_id    INTEGER NOT NULL REFERENCES users(id),
  text       TEXT NOT NULL,
  is_demo    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);

-- ---------- фасилитаторы и встречи ----------
CREATE TABLE IF NOT EXISTS fac_applications (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL UNIQUE REFERENCES users(id),
  status        TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','submitted','approved','rejected')),
  course_done   TEXT NOT NULL DEFAULT '[]',      -- пройденные главы (JSON)
  answers       TEXT NOT NULL DEFAULT '{}',
  about         TEXT NOT NULL DEFAULT '',
  city          TEXT NOT NULL DEFAULT '',
  decision_note TEXT NOT NULL DEFAULT '',
  decided_by    INTEGER,
  decided_at    TEXT,
  is_demo       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT ${NOW},
  updated_at    TEXT NOT NULL DEFAULT ${NOW}
);
-- заявки на роль куратора: имя, контакт, короткий ответ «почему хочу участвовать»; решает администратор
CREATE TABLE IF NOT EXISTS curator_applications (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL UNIQUE REFERENCES users(id),
  name          TEXT NOT NULL DEFAULT '',
  contact       TEXT NOT NULL DEFAULT '',
  motivation    TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected')),
  decision_note TEXT NOT NULL DEFAULT '',
  decided_by    INTEGER,
  decided_at    TEXT,
  is_demo       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT ${NOW},
  updated_at    TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS meetings (
  id             INTEGER PRIMARY KEY,
  facilitator_id INTEGER NOT NULL REFERENCES users(id),
  title          TEXT NOT NULL,
  description    TEXT NOT NULL DEFAULT '',
  country        TEXT NOT NULL,
  city           TEXT NOT NULL,
  venue          TEXT NOT NULL DEFAULT '',
  language       TEXT NOT NULL,                  -- ru, en, …
  timezone       TEXT NOT NULL,                  -- IANA, например Europe/Moscow
  price_type     TEXT NOT NULL DEFAULT 'free' CHECK (price_type IN ('free','paid')),
  price_note     TEXT NOT NULL DEFAULT '',
  capacity       INTEGER NOT NULL,
  ask_contact    INTEGER NOT NULL DEFAULT 0,     -- показать необязательное поле телефона/мессенджера
  status         TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','unpublished','removed')),
  removed_reason TEXT NOT NULL DEFAULT '',
  removed_by     INTEGER,
  is_demo        INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS meeting_dates (
  id         INTEGER PRIMARY KEY,
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  starts_at  TEXT NOT NULL,                      -- UTC
  local_time TEXT NOT NULL,                      -- как ввёл фасилитатор: YYYY-MM-DDTHH:MM в поясе встречи
  capacity   INTEGER NOT NULL,                   -- места на эту дату
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled'))
);
CREATE TABLE IF NOT EXISTS registrations (
  id           INTEGER PRIMARY KEY,
  date_id      INTEGER NOT NULL REFERENCES meeting_dates(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  email        TEXT NOT NULL,
  contact      TEXT NOT NULL DEFAULT '',
  token        TEXT NOT NULL UNIQUE,             -- ссылка для отмены без аккаунта
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','cancelled')),
  is_demo      INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT ${NOW},
  cancelled_at TEXT
);
`);

// Миграции для баз, созданных первой версией прототипа.
function addColumn(table, column, def) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
}
addColumn('cards', 'artist_id', 'INTEGER REFERENCES users(id)');
addColumn('cards', 'is_demo', 'INTEGER NOT NULL DEFAULT 0');
addColumn('cards', 'removed_by', "TEXT NOT NULL DEFAULT ''");          // owner | artist | admin
addColumn('cards', 'print_permission', "TEXT NOT NULL DEFAULT 'not_set'"); // not_set | allowed | denied
addColumn('users', 'site_uid', 'TEXT');
// проверка знаний фасилитатора: число попыток, итог последней, запрос ручной проверки (17.11.2026)
addColumn('fac_applications', 'quiz_attempts', 'INTEGER NOT NULL DEFAULT 0');
addColumn('fac_applications', 'quiz_wrong', "TEXT NOT NULL DEFAULT '[]'");
addColumn('fac_applications', 'quiz_passed', 'INTEGER NOT NULL DEFAULT 0');
addColumn('fac_applications', 'manual_review', 'INTEGER NOT NULL DEFAULT 0');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_site_uid ON users(site_uid) WHERE site_uid IS NOT NULL');
addColumn('collections', 'owner_id', 'INTEGER REFERENCES users(id)');
addColumn('collections', 'is_demo', 'INTEGER NOT NULL DEFAULT 0');
// Единый счётчик «Выбрали для обсуждения»: выбор в подборке не идёт в счёт, если карту выбрал её автор или демо-роль.
addColumn('meetings', 'lat', 'REAL');                   // точка места на карте (подтверждена фасилитатором)
addColumn('meetings', 'lng', 'REAL');
addColumn('meetings', 'duration_min', 'INTEGER');
addColumn('meetings', 'df_format', "TEXT NOT NULL DEFAULT 'standalone'"); // 'standalone' — встреча Dialogue Flow; 'part' — Dialogue Flow в программе другого события       // продолжительность (мин); у старых встреч — пусто, не выдумываем
addColumn('meetings', 'price_amount', 'REAL');          // стоимость участия с человека (платная встреча)
addColumn('meetings', 'currency', "TEXT NOT NULL DEFAULT ''"); // ISO 4217, например THB
// Запросы фасилитаторов на готовую печатную колоду — для команды проекта.
db.exec(`CREATE TABLE IF NOT EXISTS print_requests (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id),           -- пусто у гостевой заявки (13.12.2026)
  note       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done')),
  is_demo    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);
// Роль «Ответственный за печатные колоды» (13.12.2026): старые базы — пересобрать user_roles с новым списком ролей.
{
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'user_roles'").get();
  if (row && !/'print'/.test(row.sql)) {
    db.exec(`PRAGMA foreign_keys = OFF; BEGIN;
      CREATE TABLE user_roles_new (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('artist','curator','facilitator','admin','print')), granted_by INTEGER,
        granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), PRIMARY KEY (user_id, role));
      INSERT INTO user_roles_new (user_id, role, granted_by, granted_at) SELECT user_id, role, granted_by, granted_at FROM user_roles;
      DROP TABLE user_roles; ALTER TABLE user_roles_new RENAME TO user_roles; COMMIT; PRAGMA foreign_keys = ON;`);
  }
}
addColumn('chat_messages', 'work_id', 'INTEGER REFERENCES works(id)'); // вопрос куратора со ссылкой на работу
// Старые базы: снять ограничение room IN ('curators','facilitators'), чтобы добавить общий чат (данные переносятся как есть).
{
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'chat_messages'").get();
  if (row && /CHECK \(room IN/.test(row.sql)) {
    const cols = db.prepare('PRAGMA table_info(chat_messages)').all().map((c) => c.name).join(', ');
    db.exec(`PRAGMA foreign_keys = OFF; BEGIN;
      CREATE TABLE chat_messages_new (id INTEGER PRIMARY KEY, room TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), text TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), work_id INTEGER REFERENCES works(id));
      INSERT INTO chat_messages_new (${cols}) SELECT ${cols} FROM chat_messages;
      DROP TABLE chat_messages; ALTER TABLE chat_messages_new RENAME TO chat_messages; COMMIT; PRAGMA foreign_keys = ON;`);
  }
}
addColumn('chat_messages', 'deleted_at', 'TEXT');      // удалено автором или модератором: текст и изображения скрываются, автор и время остаются
addColumn('chat_messages', 'deleted_by', 'INTEGER');
addColumn('chat_messages', 'client_id', 'TEXT');       // защита от дубля при повторной отправке
db.exec(`CREATE TABLE IF NOT EXISTS chat_attachments (
  id         INTEGER PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES chat_messages(id),
  room       TEXT NOT NULL,
  file       TEXT NOT NULL,                          -- имя в media/chat/{full,thumb}
  width      INTEGER, height INTEGER,
  category   TEXT NOT NULL DEFAULT '',               -- '' | meetings | illustrations | inspiration
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_chat_att_room ON chat_attachments(room, id);
CREATE INDEX IF NOT EXISTS idx_chat_msg_room ON chat_messages(room, id);`);
addColumn('selections', 'counted', 'INTEGER NOT NULL DEFAULT 1');
addColumn('selections', 'user_id', 'INTEGER REFERENCES users(id)');
// Выбор для обсуждения в общей библиотеке (сценарии «Вдвоём» и «В группе»). Один активный выбор карты на браузер и на аккаунт.
db.exec(`CREATE TABLE IF NOT EXISTS library_choices (
  id           INTEGER PRIMARY KEY,
  card_id      INTEGER NOT NULL REFERENCES cards(id),
  visitor_id   TEXT NOT NULL,
  user_id      INTEGER REFERENCES users(id),
  counted      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_lib_card ON library_choices(card_id) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_lib_visitor ON library_choices(visitor_id, card_id) WHERE cancelled_at IS NULL;`);

// ---------- общение: ответы, упоминания, прочитанное, модерация, push (15.11.2026) ----------
addColumn('chat_messages', 'reply_to', 'INTEGER');        // ответ на сообщение той же комнаты
addColumn('chat_messages', 'mentions', 'TEXT');           // JSON: id упомянутых участников (проверены на доступ к комнате)
addColumn('chat_messages', 'moderated', 'INTEGER NOT NULL DEFAULT 0'); // 1 — скрыто модератором (можно восстановить)
db.exec(`
CREATE TABLE IF NOT EXISTS chat_reads (
  user_id INTEGER NOT NULL REFERENCES users(id), room TEXT NOT NULL, last_id INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, room)
);
CREATE TABLE IF NOT EXISTS chat_mod_log (
  id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL REFERENCES chat_messages(id), room TEXT NOT NULL,
  action TEXT NOT NULL,                                -- hide | restore
  by_user INTEGER NOT NULL REFERENCES users(id), reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, ua TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), last_ok_at TEXT, last_error TEXT
);
CREATE TABLE IF NOT EXISTS notify_prefs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  enabled INTEGER NOT NULL DEFAULT 1, replies INTEGER NOT NULL DEFAULT 1, mentions INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS chat_notify (
  user_id INTEGER NOT NULL REFERENCES users(id), room TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'mentions',               -- all | mentions (ответы и упоминания) | none
  PRIMARY KEY (user_id, room)
);
CREATE TABLE IF NOT EXISTS push_log (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, message_id INTEGER NOT NULL, reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), UNIQUE (user_id, message_id)
);
CREATE TABLE IF NOT EXISTS push_work_log (            -- уведомления автору о решении по работе: одно на решение
  decision_id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);`);
// рекомендация кураторов к публикации (17.11.2026): работа ждёт решения администратора, в галерее её ещё нет
addColumn('works', 'recommended_at', 'TEXT');
addColumn('works', 'recommended_by', 'INTEGER REFERENCES users(id)');
addColumn('works', 'recommended_type', 'TEXT');
addColumn('notify_prefs', 'works', 'INTEGER NOT NULL DEFAULT 1');
// категории уведомлений (26.11.2026): сообщения администрации, обмены, встречи, заявки, коллекция, кураторам, администратору
for (const c of ['direct', 'exchanges', 'meetings', 'applications', 'collection', 'curation', 'admin']) addColumn('notify_prefs', c, 'INTEGER NOT NULL DEFAULT 1');
addColumn('chat_messages', 'forward_of', 'INTEGER');
addColumn('registrations', 'user_id', 'INTEGER REFERENCES users(id)');
addColumn('registrations', 'visitor_id', 'TEXT'); // пересланное из общего чата: ссылка на оригинал
// ключ отправки с устройства: повтор после обрыва связи не создаёт вторую подачу
addColumn('submissions', 'client_key', 'TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS submissions_client_key ON submissions (artist_id, client_key) WHERE client_key IS NOT NULL');
// номер файла в подаче при отправке по одному (11.12.2026): повтор части не создаёт вторую работу
addColumn('works', 'client_part', 'INTEGER');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS works_client_part ON works (submission_id, client_part) WHERE client_part IS NOT NULL');

// язык интерфейса человека (21.11.2026): нейтральные push-уведомления приходят на нём
addColumn('users', 'lang', 'TEXT');
// адрес приложения, с которого оформлена подписка push (dialogue.cards или портал) — туда ведут уведомления (21.11.2026)
addColumn('push_subscriptions', 'app_url', 'TEXT');

module.exports = db;
