// «Статистика» кабинета администратора (12.12.2026). Только чтение, кроме журнала stat_events.
// Период — целые дни [from; to] в часовом поясе из запроса (своего пояса для отчётов у приложения нет); граница дня
// считается по этому поясу, 23:30 местного времени — тот же день. Демо-данные — по тем же правилам, что в других отчётах
// кабинета (demoScope): обычный администратор видит только боевые записи.
//
// Источники дат (инвентаризация): у большинства действий есть надёжная дата в своей таблице — они считаются и за прошлое.
// Чего на сервере не было (одиночные игры, начало и завершение игр компанией), записывается с даты выкладки в журнал
// stat_events; дата начала учёта — в settings ('stats_since'), отчёт отдаёт её как since. Раньше неё — «нет данных» (null),
// а не 0.
const db = require('./db');
const { validTz, zonedToUtc } = require('./meetings');

db.exec(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stat_events (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, user_id INTEGER, visitor TEXT, ref TEXT NOT NULL, is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS stat_events_once ON stat_events(kind, ref, COALESCE(user_id, 0), COALESCE(visitor, ''));`);
db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run('stats_since', new Date().toISOString());
const since = () => db.prepare('SELECT value FROM settings WHERE key = ?').get('stats_since').value;

/** Действие, у которого нет своей даты на сервере. Повтор того же действия (kind + ref + кто) ничего не добавляет. */
function event(kind, { userId = null, visitor = null, ref, demo = false }) {
  db.prepare('INSERT OR IGNORE INTO stat_events (kind, user_id, visitor, ref, is_demo) VALUES (?, ?, ?, ?, ?)')
    .run(kind, userId, userId ? null : visitor, String(ref), demo ? 1 : 0);
}
const SOLO = ['story', 'connect', 'eagle', 'imagine'];
/** Одиночная игра открыта (один раз на игру во вкладке: play — случайный id из браузера). */
function soloStarted(user, visitor, body) {
  const game = String((body || {}).game || ''); const play = String((body || {}).play || '');
  if (!SOLO.includes(game) || !/^[A-Za-z0-9-]{8,64}$/.test(play)) return { error: 'bad_request' };
  if (!user && !visitor) return { error: 'bad_visitor' };
  event('solo_start', { userId: user ? user.id : null, visitor, ref: `${game}:${play}`, demo: !!(user && user.is_demo) });
  return { ok: true };
}

// Каждый запрос возвращает t (секунды UTC) и u (аккаунт или null); k — разбивка, c — подборка.
// @a/@b — границы периода (секунды, b не входит), @all/@demo — учёт демо (как demoWhere).
const SQL = {
  usersNew: `SELECT unixepoch(created_at) AS t, id AS u FROM users WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  worksAction: `SELECT unixepoch(d.created_at) AS t, d.actor_id AS u, d.action AS k FROM decisions d JOIN works w ON w.id = d.work_id
    WHERE d.action IN ('submitted', 'resubmitted', 'return', 'reject') AND unixepoch(d.created_at) >= @a AND unixepoch(d.created_at) < @b AND (@all = 1 OR w.is_demo = @demo)`,
  // Публикация — по published_at самой карты: одобрение куратора и правка карты его не меняют, стартовая колода (seed) не в счёт.
  cardsPublished: `SELECT unixepoch(published_at) AS t, artist_id AS u FROM cards WHERE source <> 'seed' AND published_at IS NOT NULL
    AND unixepoch(published_at) >= @a AND unixepoch(published_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  meetings: `SELECT unixepoch(created_at) AS t, facilitator_id AS u, COALESCE(mode, 'live') AS k FROM meetings WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  launches: `SELECT unixepoch(created_at) AS t, facilitator_id AS u, collection_id AS c FROM live_sessions WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  launchesFormat: `SELECT unixepoch(created_at) AS t, format AS k FROM live_sessions WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  launchesMethod: `SELECT unixepoch(created_at) AS t, launch_via AS k FROM live_sessions WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  joined: `SELECT unixepoch(m.joined_at) AS t, m.user_id AS u FROM live_members m JOIN live_sessions s ON s.id = m.session_id
    WHERE m.is_facilitator = 0 AND unixepoch(m.joined_at) >= @a AND unixepoch(m.joined_at) < @b AND (@all = 1 OR s.is_demo = @demo)`,
  chat: `SELECT unixepoch(created_at) AS t, user_id AS u, CASE WHEN room LIKE 'dm-%' THEN 'dm' ELSE 'chat' END AS k FROM chat_messages
    WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  comments: `SELECT unixepoch(created_at) AS t, user_id AS u FROM comments WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  stories: `SELECT unixepoch(created_at) AS t, user_id AS u FROM stories WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  events: `SELECT unixepoch(created_at) AS t, user_id AS u, kind AS k FROM stat_events WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  // «Отправлено» — отправитель воспользовался отправкой или копированием (отменённое меню не записывается).
  xSent: `SELECT unixepoch(e.created_at) AS t, x.a_user_id AS u FROM x_events e JOIN exchanges x ON x.id = e.exchange_id
    WHERE e.kind = 'sent' AND unixepoch(e.created_at) >= @a AND unixepoch(e.created_at) < @b AND (@all = 1 OR x.is_demo = @demo)`,
  xAnswered: `SELECT unixepoch(b_answered_at) AS t, b_user_id AS u FROM exchanges WHERE b_answered_at IS NOT NULL
    AND unixepoch(b_answered_at) >= @a AND unixepoch(b_answered_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  xgAnswered: `SELECT unixepoch(m.answered_at) AS t, m.user_id AS u FROM x_group_members m JOIN x_groups g ON g.id = m.group_id
    WHERE unixepoch(m.answered_at) >= @a AND unixepoch(m.answered_at) < @b AND (@all = 1 OR g.is_demo = @demo)`,
  collPersonal: `SELECT unixepoch(c.created_at) AS t, c.user_id AS u FROM user_collections c JOIN users us ON us.id = c.user_id
    WHERE c.is_favorites = 0 AND unixepoch(c.created_at) >= @a AND unixepoch(c.created_at) < @b AND (@all = 1 OR us.is_demo = @demo)`,
  collMeeting: `SELECT unixepoch(created_at) AS t, owner_id AS u FROM collections WHERE owner_id IS NOT NULL AND is_test = 0
    AND unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  workshops: `SELECT unixepoch(created_at) AS t, user_id AS u FROM workshop_requests WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  print: `SELECT unixepoch(created_at) AS t, user_id AS u FROM print_requests WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  feedback: `SELECT unixepoch(created_at) AS t, user_id AS u, kind AS k FROM site_feedback WHERE unixepoch(created_at) >= @a AND unixepoch(created_at) < @b AND (@all = 1 OR is_demo = @demo)`,
  usersTotal: 'SELECT COUNT(*) AS n FROM users WHERE (@all = 1 OR is_demo = @demo)',
};
// Что входит в «Активные участники»: аккаунты, сделавшие хотя бы одно из этих действий за период.
const ACTIVE = [
  ['messages', 'написал сообщение в чате, личной переписке с администрацией или обсуждении карты', 'wrote a chat, admin conversation or card discussion message'],
  ['stories', 'написал историю к карте', 'wrote a card story'],
  ['works', 'подал или повторно подал иллюстрацию', 'submitted or resubmitted an illustration'],
  ['meetings', 'опубликовал встречу или запустил её', 'published or launched a meeting'],
  ['joined', 'вошёл в запущенную встречу со своим аккаунтом', 'joined a launched meeting with their account'],
  ['exchanges', 'отправил вопрос другу или ответил на него (личный и групповой обмен)', 'sent a question to a friend or answered one (personal and group)'],
  ['collections', 'создал подборку', 'created a collection'],
  ['games', 'начал одиночную игру, войдя в аккаунт', 'started a solo game while signed in'],
  ['requests', 'оставил заявку на занятие, печатную колоду или отзыв', 'left a workshop, printed deck or feedback request'],
];

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const addDay = (d, n = 1) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const isDay = (d) => DAY_RE.test(d) && addDay(d, 0) === d;

/** Отчёт. scope — demoScope(req): false | 'only' | true. adminId — для непрочитанных сообщений администратору. */
function report({ from, to, tz }, scope, adminId) {
  tz = String(tz || 'UTC');
  if (tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz) || !validTz(tz)) return { error: 'bad_tz' };
  from = String(from || ''); to = String(to || '');
  if (!isDay(from) || !isDay(to) || to < from) return { error: 'bad_period' };
  const days = []; for (let d = from; d <= to; d = addDay(d)) { days.push(d); if (days.length > 366) return { error: 'bad_period' }; }
  const edges = [...days, addDay(to)].map((d) => Date.parse(zonedToUtc(d + 'T00:00', tz)) / 1000); // начало каждого дня + конец периода
  const base = { a: edges[0], b: edges[edges.length - 1], all: scope === true ? 1 : 0, demo: scope === 'only' ? 1 : 0 };
  const rows = (key) => { const sql = SQL[key]; const p = {}; for (const k of Object.keys(base)) if (sql.includes('@' + k)) p[k] = base[k]; return db.prepare(sql).all(p); };
  const dayOf = (t) => { let lo = 0; let hi = days.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (edges[m] <= t) lo = m; else hi = m - 1; } return lo; };
  const series = (list) => { const by = days.map(() => 0); for (const r of list) by[dayOf(r.t)] += 1; return { total: list.length, byDay: by }; };
  const uniq = (list) => new Set(list.filter((r) => r.u != null).map((r) => r.u)).size;
  const of = (list, k) => list.filter((r) => r.k === k);

  // журнал с даты выкладки: до неё — нет данных
  const sinceAt = since(); const sinceSec = Date.parse(sinceAt) / 1000;
  const tracked = (list) => (base.b <= sinceSec ? { total: null, byDay: null, since: sinceAt } : { ...series(list), since: sinceAt, partial: base.a < sinceSec });
  const cols = new Set(db.prepare('PRAGMA table_info(live_sessions)').all().map((c) => c.name));

  const users = rows('usersNew'); const works = rows('worksAction'); const cardsP = rows('cardsPublished');
  const meet = rows('meetings'); const launches = rows('launches'); const joined = rows('joined');
  const chat = rows('chat'); const comments = rows('comments'); const stories = rows('stories'); const ev = rows('events');
  const xSent = rows('xSent'); const xAns = rows('xAnswered'); const xgAns = rows('xgAnswered');
  const collP = rows('collPersonal'); const collM = rows('collMeeting');
  const ws = rows('workshops'); const pr = rows('print'); const fb = rows('feedback');
  const messages = [...chat, ...comments];
  const submitted = of(works, 'submitted');

  const split = (col, key, values) => {
    if (!cols.has(col)) return { total: null, byKind: null, note: `нет столбца live_sessions.${col}` };
    const list = rows(key); const byKind = {}; for (const v of values) byKind[v] = list.filter((r) => r.k === v).length;
    byKind.unknown = list.filter((r) => !values.includes(r.k)).length; return { total: list.length, byKind };
  };
  const activeSets = {
    messages, stories, works: [...submitted, ...of(works, 'resubmitted')], meetings: [...meet, ...launches], joined,
    exchanges: [...xSent, ...xAns, ...xgAns], collections: [...collP, ...collM], games: of(ev, 'solo_start'), requests: [...ws, ...pr, ...fb],
  };
  const active = new Set(); for (const list of Object.values(activeSets)) for (const r of list) if (r.u != null) active.add(r.u);

  return {
    from, to, tz, days, since: sinceAt,
    headline: {
      newUsers: series(users), active: { total: active.size }, messages: series(messages),
      worksSubmitted: series(submitted), cardsPublished: series(cardsP), launches: series(launches),
    },
    activeIncludes: ACTIVE.map(([key, ru, en]) => ({ key, ru, en })),
    sections: {
      people: { newUsers: users.length, active: active.size, total: db.prepare(SQL.usersTotal).get({ all: base.all, demo: base.demo }).n },
      works: { submitted: submitted.length, resubmitted: of(works, 'resubmitted').length, returned: of(works, 'return').length, rejected: of(works, 'reject').length, published: cardsP.length },
      meetings: {
        published: meet.length, publishedLive: of(meet, 'live').length, publishedOnline: of(meet, 'online').length,
        launches: launches.length, launchFormat: split('format', 'launchesFormat', ['live', 'online']),
        launchMethod: split('launch_via', 'launchesMethod', ['from_meeting', 'from_collection']), joined: joined.length,
      },
      talk: {
        messages: messages.length, senders: uniq(messages),
        chat: of(chat, 'chat').length, chatSenders: uniq(of(chat, 'chat')),
        comments: comments.length, commentSenders: uniq(comments),
        dm: of(chat, 'dm').length, dmSenders: uniq(of(chat, 'dm')),
      },
      stories: { stories: stories.length, authors: uniq(stories) },
      games: {
        soloStarted: tracked(of(ev, 'solo_start')).total, groupStarted: tracked(of(ev, 'group_start')).total, groupFinished: tracked(of(ev, 'group_end')).total,
        soloFinished: null, soloFinishedNote: 'у одиночных игр нет завершения — игрок сам решает, когда закончить',
        since: sinceAt, partial: base.a < sinceSec,
        questionsSent: xSent.length, exchangesAnswered: xAns.length, groupAnswers: xgAns.length,
      },
      collections: { personal: collP.length, meeting: collM.length, usedInLaunches: new Set(launches.map((r) => r.c)).size },
      requests: { workshops: ws.length, print: pr.length, feedbackProject: of(fb, 'project').length, feedbackMeeting: of(fb, 'meeting').length },
    },
    attention: attention(scope, adminId),
  };
}

/** «Требует внимания сейчас» — текущие очереди, без периода. */
function attention(scope, adminId) {
  const p = { all: scope === true ? 1 : 0, demo: scope === 'only' ? 1 : 0 };
  const n = (sql) => db.prepare(sql).get(p).n;
  return {
    worksReview: n("SELECT COUNT(*) AS n FROM works WHERE status IN ('submitted','discussion') AND recommended_at IS NULL AND (@all = 1 OR is_demo = @demo)"),
    worksToPublish: n("SELECT COUNT(*) AS n FROM works WHERE status IN ('submitted','discussion','recommended') AND recommended_at IS NOT NULL AND (@all = 1 OR is_demo = @demo)"),
    roleApplications: n("SELECT COUNT(*) AS n FROM fac_applications WHERE status = 'submitted' AND (@all = 1 OR is_demo = @demo)")
      + n("SELECT COUNT(*) AS n FROM curator_applications WHERE status = 'submitted' AND (@all = 1 OR is_demo = @demo)"),
    workshops: n("SELECT COUNT(*) AS n FROM workshop_requests WHERE status = 'new' AND (@all = 1 OR is_demo = @demo)"),
    print: n("SELECT COUNT(*) AS n FROM print_requests WHERE status = 'new' AND (@all = 1 OR is_demo = @demo)"),
    feedbackUnseen: null, feedbackNote: 'у отзывов нет отметки «просмотрено»',
    messages: require('./community').dmUnreadAdmin(adminId, scope !== false),
  };
}

module.exports = { report, event, soloStarted, attention, SOLO };
