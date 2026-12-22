// «Удалить тестовый аккаунт» (кабинет администратора → «Люди и роли», 12.12.2026).
// Сначала предпросмотр: что у записи есть и что мешает удалению. Удаление — одной транзакцией:
// личное (роли, сессии, настройки, заметки, свои сообщения и истории, неопубликованные работы с версиями) — удаляется;
// общее с другими людьми (обмены, группы, выборы карт в подборках, отзывы) — остаётся, ссылка на человека обнуляется;
// то, что нельзя ни удалить, ни обнулить без потери чужих данных (опубликованные карты, встречи, решения куратора по чужим
// работам…), — блокирует удаление с причиной. Любая ссылка на users(id), которой нет в плане (новая таблица), тоже блокирует.
// Предпросмотр — это тот же план, выполненный внутри транзакции и откаченный: цифры и блокировки совпадают с удалением.
const db = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS admin_user_deletions (
  id INTEGER PRIMARY KEY,
  deleted_user_id INTEGER NOT NULL,          -- id удалённой записи (без связи: записи больше нет)
  name TEXT NOT NULL DEFAULT '',
  had_email INTEGER NOT NULL DEFAULT 0,      -- сам адрес не храним
  had_portal INTEGER NOT NULL DEFAULT 0,
  by_user INTEGER NOT NULL,
  summary TEXT NOT NULL DEFAULT '{}',        -- что удалено и обнулено (числа)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);

const count = (sql, ...a) => db.prepare(sql).get(...a).n;

// Что показать до удаления: числа «как есть», без изменений.
function facts(u) {
  const id = u.id;
  const works = db.prepare('SELECT status, COUNT(*) AS n FROM works WHERE artist_id = ? GROUP BY status').all(id);
  return {
    roles: db.prepare('SELECT role FROM user_roles WHERE user_id = ? ORDER BY role').all(id).map((r) => r.role),
    sessions: count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?', id, Date.now()),
    works: Object.fromEntries(works.map((w) => [w.status, w.n])),
    publishedCards: count("SELECT COUNT(*) AS n FROM cards WHERE artist_id = ? AND status = 'published'", id),
    stories: count('SELECT COUNT(*) AS n FROM stories WHERE user_id = ?', id),
    messages: count('SELECT COUNT(*) AS n FROM chat_messages WHERE user_id = ?', id),
    exchanges: count('SELECT COUNT(*) AS n FROM exchanges WHERE a_user_id = ? OR b_user_id = ?', id, id),
    collections: count('SELECT COUNT(*) AS n FROM collections WHERE owner_id = ?', id),
    meetings: count('SELECT COUNT(*) AS n FROM meetings WHERE facilitator_id = ?', id),
    portal: !!u.site_uid,
    email: !!u.email,
    isOwner: u.demo_key === 'owner',
  };
}

// Причины «нельзя» до выполнения плана.
function rules(u, actor) {
  const id = u.id; const out = [];
  if (id === actor.id) out.push({ code: 'self', text: 'Это ваша текущая запись — себя удалить нельзя.' });
  if (u.demo_key === 'owner') {
    out.push({ code: 'owner_account', text: 'Это запись входа по паролю владельца: она создаётся заново (с ролью администратора) при каждом входе по паролю. '
      + 'Удалять её бессмысленно. Сначала убедитесь, что рабочий аккаунт с email или аккаунтом портала имеет роль администратора и в него можно войти.' });
  }
  if (u.is_demo) out.push({ code: 'demo_account', text: 'Это демо-запись — её убирает «Очистить демо-данные».' });
  const isAdmin = !!db.prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role = 'admin'").get(id);
  if (isAdmin && !count("SELECT COUNT(*) AS n FROM user_roles r JOIN users x ON x.id = r.user_id WHERE r.role = 'admin' AND x.is_demo = 0 AND x.id <> ?", id)) {
    out.push({ code: 'last_admin', text: 'Это последний администратор — сначала выдайте роль администратора другой записи.' });
  }
  const pc = count("SELECT COUNT(*) AS n FROM cards WHERE artist_id = ? AND status = 'published'", id);
  if (pc) out.push({ code: 'published_cards', text: `Автор опубликованных карт: ${pc}. Сначала передайте карты другому аккаунту автора.` });
  const pw = count("SELECT COUNT(*) AS n FROM works WHERE artist_id = ? AND (status = 'published' OR card_id IS NOT NULL)", id);
  if (pw) out.push({ code: 'published_works', text: `Работ с решением о публикации: ${pw}. Такие работы не удаляются.` });
  const mt = count('SELECT COUNT(*) AS n FROM meetings WHERE facilitator_id = ?', id);
  if (mt) out.push({ code: 'meetings', text: `Фасилитатор встреч: ${mt}. Встречи и записи на них принадлежат и участникам — удаление недоступно.` });
  return out;
}

// План: [что, SQL]. Порядок важен (дочерние строки — раньше родительских). Все запросы — с одним параметром id (или двумя).
const DM = (id) => 'dm-' + id;
const PLAN = [
  // неопубликованные работы и отправки — вместе с версиями, решениями, голосами, файлами, пересмотрами (каскадом)
  ['workMessagesUnlinked', 'UPDATE chat_messages SET work_id = NULL WHERE work_id IN (SELECT id FROM works WHERE artist_id = ?)'],
  ['workStories', 'DELETE FROM work_stories WHERE work_id IN (SELECT id FROM works WHERE artist_id = ?)'],
  ['appeals', 'DELETE FROM appeals WHERE work_id IN (SELECT id FROM works WHERE artist_id = ?)'],
  ['reviews', 'DELETE FROM reviews WHERE work_id IN (SELECT id FROM works WHERE artist_id = ?)'],
  ['works', 'DELETE FROM works WHERE artist_id = ?'],
  ['submissions', 'DELETE FROM submissions WHERE artist_id = ?'],
  // свои сообщения (и вся личная переписка с администрацией) — с вложениями и журналом модерации
  ['chatAttachments', "DELETE FROM chat_attachments WHERE message_id IN (SELECT id FROM chat_messages WHERE user_id = ? OR room = ?)", 'dm'],
  ['chatModLog', "DELETE FROM chat_mod_log WHERE message_id IN (SELECT id FROM chat_messages WHERE user_id = ? OR room = ?)", 'dm'],
  ['messages', 'DELETE FROM chat_messages WHERE user_id = ? OR room = ?', 'dm'],
  ['chatReads', 'DELETE FROM chat_reads WHERE user_id = ?'],
  ['chatNotify', 'DELETE FROM chat_notify WHERE user_id = ?'],
  // свои истории у карт — с журналом и жалобами
  ['storyLog', 'DELETE FROM story_mod_log WHERE story_id IN (SELECT id FROM stories WHERE user_id = ?)'],
  ['storyComplaints', 'DELETE FROM story_complaints WHERE story_id IN (SELECT id FROM stories WHERE user_id = ?)'],
  ['stories', 'DELETE FROM stories WHERE user_id = ?'],
  ['ownComplaints', "DELETE FROM story_complaints WHERE reporter = 'u' || ?"],
  ['comments', 'DELETE FROM comments WHERE user_id = ?'],
  // личное
  ['userCollections', 'DELETE FROM user_collections WHERE user_id = ?'],
  ['userNotes', 'DELETE FROM user_notes WHERE user_id = ?'],
  ['userImages', 'DELETE FROM user_images WHERE user_id = ?'],
  ['userStoryDrafts', 'DELETE FROM user_story_drafts WHERE user_id = ?'],
  ['userPostcards', 'DELETE FROM user_postcards WHERE user_id = ?'],
  ['hidden', 'DELETE FROM x_hidden WHERE user_id = ?'],
  ['notifications', 'DELETE FROM notifications WHERE user_id = ?'],
  ['notifyPrefs', 'DELETE FROM notify_prefs WHERE user_id = ?'],
  ['push', 'DELETE FROM push_subscriptions WHERE user_id = ?'],
  ['pushLog', 'DELETE FROM push_log WHERE user_id = ?'],
  ['pushWorkLog', 'DELETE FROM push_work_log WHERE user_id = ?'],
  ['terms', 'DELETE FROM terms_consents WHERE user_id = ?'],
  ['printRequests', 'DELETE FROM print_requests WHERE user_id = ?'],
  ['facApplication', 'DELETE FROM fac_applications WHERE user_id = ?'],
  ['curatorApplication', 'DELETE FROM curator_applications WHERE user_id = ?'],
  ['facMail', 'DELETE FROM fac_mail WHERE user_id = ?'],
  ['collectionSeen', 'DELETE FROM collection_seen WHERE user_id = ?'],
  ['registrationRequests', 'DELETE FROM registration_requests WHERE user_id = ?'],
  // общее с другими людьми — остаётся, без ссылки на человека
  ['cardsUnlinked', "UPDATE cards SET artist_id = NULL WHERE artist_id = ? AND status <> 'published'"],
  ['collectionsUnlinked', 'UPDATE collections SET owner_id = NULL WHERE owner_id = ?'],
  ['selectionsUnlinked', 'UPDATE selections SET user_id = NULL WHERE user_id = ?'],
  ['libraryUnlinked', 'UPDATE library_choices SET user_id = NULL WHERE user_id = ?'],
  ['talkUnlinked', 'UPDATE talk_choices SET user_id = NULL WHERE user_id = ?'],
  ['exchangesAUnlinked', 'UPDATE exchanges SET a_user_id = NULL WHERE a_user_id = ?'],
  ['exchangesBUnlinked', 'UPDATE exchanges SET b_user_id = NULL WHERE b_user_id = ?'],
  ['exchangesTargetUnlinked', 'UPDATE exchanges SET target_user_id = NULL WHERE target_user_id = ?'],
  ['groupsUnlinked', 'UPDATE x_groups SET a_user_id = NULL WHERE a_user_id = ?'],
  ['groupMembersUnlinked', 'UPDATE x_group_members SET user_id = NULL WHERE user_id = ?'],
  ['eagleUnlinked', 'UPDATE eagle_x SET from_user = NULL WHERE from_user = ?'],
  ['eagleRepliesUnlinked', 'UPDATE eagle_replies SET user_id = NULL WHERE user_id = ?'],
  ['liveMembersUnlinked', 'UPDATE live_members SET user_id = NULL WHERE user_id = ?'],
  ['registrationsUnlinked', 'UPDATE registrations SET user_id = NULL WHERE user_id = ?'],
  ['sharedPostcardsUnlinked', 'UPDATE shared_postcards SET user_id = NULL WHERE user_id = ?'],
  ['workshopUnlinked', 'UPDATE workshop_requests SET user_id = NULL WHERE user_id = ?'],
  ['feedbackUnlinked', 'UPDATE site_feedback SET user_id = NULL WHERE user_id = ?'],
  ['feedbackPublisherUnlinked', 'UPDATE site_feedback SET published_by = NULL WHERE published_by = ?'],
  ['worksRecommenderUnlinked', 'UPDATE works SET recommended_by = NULL WHERE recommended_by = ?'],
  ['worksAssigneeUnlinked', 'UPDATE works SET assigned_to = NULL WHERE assigned_to = ?'],
  ['decisionsToUnlinked', 'UPDATE decisions SET to_user_id = NULL WHERE to_user_id = ?'],
];

// Понятные причины для ссылок, которые план сознательно не трогает (чужие работы, модерация…).
const LEFT = {
  'decisions.actor_id': 'решения по работам других авторов',
  'votes.curator_id': 'голоса куратора по работам других авторов',
  'review_votes.curator_id': 'голоса в пересмотре решений',
  'work_files.uploader_id': 'файлы, приложенные к работам других авторов',
  'chat_mod_log.by_user': 'действия модерации чата',
  'meetings.facilitator_id': 'встречи',
  'live_sessions.facilitator_id': 'проведённые встречи в живом режиме',
};

// Все столбцы, которые ссылаются на users(id) (по схеме базы, не по списку в коде) + ссылки без связи, где тоже лежит id человека.
function userRefs() {
  const out = [];
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) {
    for (const f of db.prepare(`PRAGMA foreign_key_list("${name}")`).all()) if (f.table === 'users' && f.from) out.push([name, f.from]);
  }
  return out.concat([['review_notes', 'user_id']]);
}

function run(id) {
  const summary = {};
  for (const [k, sql, extra] of PLAN) {
    const r = extra === 'dm' ? db.prepare(sql).run(id, DM(id)) : db.prepare(sql).run(id);
    if (r.changes) summary[k] = Number(r.changes);
  }
  const left = [];
  for (const [t, c] of userRefs()) {
    if (t === 'users' || t === 'user_roles' || t === 'sessions' || t === 'author_criteria_reads' || t === 'meeting_subs') continue; // ON DELETE CASCADE — личное
    const n = count(`SELECT COUNT(*) AS n FROM "${t}" WHERE "${c}" = ?`, id);
    if (n) left.push({ code: 'refs', ref: `${t}.${c}`, n, text: `Остались связи: ${LEFT[`${t}.${c}`] || `${t}.${c}`} — ${n}. Удаление их стёрло бы чужие данные.` });
  }
  return { summary, left };
}

// Ссылки, о которых уже сказала понятная причина из rules(): второй строкой не повторяем.
const COVERED = { 'cards.artist_id': 'published_cards', 'works.artist_id': 'published_works', 'submissions.artist_id': 'published_works', 'meetings.facilitator_id': 'meetings' };
const merge = (blockers, left) => blockers.concat(left.filter((l) => !blockers.some((b) => b.code === COVERED[l.ref])));

class Rollback extends Error {}

function load(id) {
  return Number.isSafeInteger(id) && id > 0 ? db.prepare('SELECT * FROM users WHERE id = ?').get(id) : null;
}

// Предпросмотр: факты, блокировки и что будет сделано (план выполняется и откатывается).
function preview(id, actor) {
  const u = load(id); if (!u || (actor.is_demo && !u.is_demo)) return { error: 'not_found' };
  const blockers = rules(u, actor);
  let plan = { summary: {}, left: [] };
  try {
    db.transaction(() => { plan = run(u.id); throw new Rollback(); })();
  } catch (e) { if (!(e instanceof Rollback)) throw e; }
  return { user: { id: u.id, name: u.public_name || u.name }, facts: facts(u), blockers: merge(blockers, plan.left), willChange: plan.summary };
}

function remove(id, actor, confirmName) {
  if (actor.is_demo) return { error: 'demo_readonly' };
  const u = load(id); if (!u) return { error: 'not_found' };
  const name = u.public_name || u.name;
  if (String(confirmName == null ? '' : confirmName) !== name) return { error: 'confirm_name' };
  const blockers = rules(u, actor);
  if (blockers.length) return { error: 'blocked', blockers };
  let res;
  try {
    db.transaction(() => {
      const plan = run(u.id);
      if (plan.left.length) { res = { error: 'blocked', blockers: plan.left }; throw new Rollback(); }
      // журнал — до удаления записи, в той же транзакции
      db.prepare('INSERT INTO admin_user_deletions (deleted_user_id, name, had_email, had_portal, by_user, summary) VALUES (?, ?, ?, ?, ?, ?)')
        .run(u.id, name, u.email ? 1 : 0, u.site_uid ? 1 : 0, actor.id, JSON.stringify(plan.summary));
      db.prepare('DELETE FROM users WHERE id = ?').run(u.id); // роли, сессии и др. — ON DELETE CASCADE
      res = { ok: true, removed: plan.summary };
    })();
  } catch (e) { if (!(e instanceof Rollback)) throw e; }
  return res;
}

function journal(limit = 50) {
  return db.prepare(`SELECT d.id, d.deleted_user_id AS userId, d.name, d.had_email AS hadEmail, d.had_portal AS hadPortal, d.created_at AS createdAt,
      COALESCE(NULLIF(b.public_name, ''), b.name, '') AS byName
    FROM admin_user_deletions d LEFT JOIN users b ON b.id = d.by_user ORDER BY d.id DESC LIMIT ?`).all(limit)
    .map((r) => ({ ...r, hadEmail: !!r.hadEmail, hadPortal: !!r.hadPortal }));
}

module.exports = { preview, remove, journal };
