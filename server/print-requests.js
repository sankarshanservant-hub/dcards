// Печатные колоды: тиражи, заявки, подтверждение и запуск (16.12.2026; до того — предварительные заявки 26.11, страница 13.12,
// расчёт по каждой заявке 15.12).
//
// Порядок (задание владельца 14.12.2026):
//  1. Тираж собирает предварительные заявки (count, страна, город, комментарий) — только от вошедших; одна действующая заявка
//     человека в тираже. Общий итог — сумма колод во всех действующих заявках текущего тиража, каждая один раз.
//  2. «Запросить подтверждение»: администратор публикует цену за колоду (по умолчанию 1 400 ₽ — минимальный тираж 30) и
//     уведомляет подавших заявку на этот тираж. Участник подтверждает: сохраняется цена, на которую он согласился (максимум).
//     Новый участник видит цену сразу и подтверждает одной кнопкой (заявка + подтверждение).
//  3. Цена по подтверждённому тиражу: 30–49 — 1 400 ₽, 50–99 — 1 200 ₽, от 100 — 1 000 ₽. Снижение — для всех подтверждённых без
//     нового согласия; повышение — только с новым согласием (до него колоды не считаются подтверждёнными по повышенной цене).
//  4. «Колоды готовы к печати»: сервер перепроверяет состав и цену, фиксирует тираж и закрывает приём; одно уведомление каждому
//     вошедшему в тираж. Неподтверждённые остаются в истории вне тиража. «Открыть сбор на новый тираж» — новый тираж с нуля.
//
// Старые заявки (до 16.12.2026) переносятся в тираж №1 один раз: «обработана» (done) — не отмена: такая заявка остаётся
// действующей; опубликованные расчёты 15.12 (pub_*) и подтверждения сохраняются. Повторный запуск переноса ничего не копирует.
// Видят заявки администратор и назначенные ответственные (роль print, только чтение).
const crypto = require('crypto');
const db = require('./db');
const bell = require('./bell');
const { demoWhere } = require('./demo-scope');
const { EMAIL_RE } = require('./auth');

const cols = db.prepare('PRAGMA table_info(print_requests)').all().map((c) => c.name);
for (const [c, t] of [['count', 'INTEGER'], ['country', "TEXT NOT NULL DEFAULT ''"], ['city', "TEXT NOT NULL DEFAULT ''"], ['comment', "TEXT NOT NULL DEFAULT ''"],
  ['updated_at', 'TEXT'], ['contact_email', 'TEXT'], ['visitor', 'TEXT'], ['op_key', 'TEXT'],
  // расчёт по заявке 15.12.2026 — хранится как история
  ['price_per_deck', 'INTEGER'], ['delivery_price', 'INTEGER'], ['total', 'INTEGER'], ['quote_version', 'INTEGER NOT NULL DEFAULT 0'],
  ['pub_price', 'INTEGER'], ['pub_delivery', 'INTEGER'], ['pub_total', 'INTEGER'], ['quote_published_at', 'TEXT'], ['confirmed_at', 'TEXT'], ['confirmed_total', 'INTEGER'],
  // тиражи 16.12.2026
  ['run_id', 'INTEGER'], ['agreed_price', 'INTEGER'], ['agreed_version', 'INTEGER'], ['final_price', 'INTEGER'], ['legacy_status', 'TEXT']]) {
  if (!cols.includes(c)) db.exec(`ALTER TABLE print_requests ADD COLUMN ${c} ${t}`);
}
// Старые базы: user_id без NOT NULL (гостевые заявки 13.12.2026) и список статусов (16.12.2026: new / confirmed / lapsed;
// прежние quoted и done остаются допустимыми только для переноса). Таблица пересобирается, все строки переносятся как есть.
{
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'print_requests'").get();
  if (row && (/user_id\s+INTEGER\s+NOT NULL/i.test(row.sql) || !/'lapsed'/.test(row.sql))) {
    const names = db.prepare('PRAGMA table_info(print_requests)').all().map((c) => c.name).join(', ');
    db.exec(`PRAGMA foreign_keys = OFF; BEGIN;
      CREATE TABLE print_requests_new (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','quoted','confirmed','done','lapsed')), is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), count INTEGER, country TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', updated_at TEXT, contact_email TEXT, visitor TEXT, op_key TEXT,
        price_per_deck INTEGER, delivery_price INTEGER, total INTEGER, quote_version INTEGER NOT NULL DEFAULT 0,
        pub_price INTEGER, pub_delivery INTEGER, pub_total INTEGER, quote_published_at TEXT, confirmed_at TEXT, confirmed_total INTEGER,
        run_id INTEGER, agreed_price INTEGER, agreed_version INTEGER, final_price INTEGER, legacy_status TEXT);
      INSERT INTO print_requests_new (${names}) SELECT ${names} FROM print_requests;
      DROP TABLE print_requests; ALTER TABLE print_requests_new RENAME TO print_requests; COMMIT; PRAGMA foreign_keys = ON;`);
  }
}
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS print_requests_op_key ON print_requests(op_key) WHERE op_key IS NOT NULL;
  CREATE TABLE IF NOT EXISTS print_runs (
    id            INTEGER PRIMARY KEY,
    status        TEXT NOT NULL DEFAULT 'collecting' CHECK (status IN ('collecting','confirming','closed')),
    price         INTEGER,                 -- опубликованная цена за колоду (максимум, с которым соглашаются)
    price_version INTEGER NOT NULL DEFAULT 0,
    asked_at      TEXT,
    final_price   INTEGER,                 -- зафиксировано при «Колоды готовы к печати»
    final_decks   INTEGER,
    closed_at     TEXT,
    created_by    INTEGER,
    closed_by     INTEGER,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
  CREATE INDEX IF NOT EXISTS print_requests_run ON print_requests(run_id, status);`);
// Перенос старых заявок в тираж (один раз; повтор ничего не меняет): тираж №1, если тиражей нет; «обработана» — действующая
// заявка (подтверждённая, если человек подтверждал расчёт 15.12), расчёт без подтверждения — заявка; согласованная цена
// подтверждённых — опубликованная тогда цена за колоду. Исходный статус — в legacy_status. Без уведомлений.
db.transaction(() => {
  if (!db.prepare('SELECT 1 FROM print_runs LIMIT 1').get()) db.prepare("INSERT INTO print_runs (status) VALUES ('collecting')").run();
  db.prepare("UPDATE print_requests SET legacy_status = status WHERE status IN ('quoted','done') AND legacy_status IS NULL").run();
  db.prepare("UPDATE print_requests SET status = CASE WHEN confirmed_at IS NOT NULL THEN 'confirmed' ELSE 'new' END WHERE status IN ('quoted','done')").run();
  db.prepare("UPDATE print_requests SET agreed_price = COALESCE(pub_price, price_per_deck) WHERE status = 'confirmed' AND agreed_price IS NULL").run();
  const cur = db.prepare('SELECT id FROM print_runs ORDER BY id DESC LIMIT 1').get();
  db.prepare('UPDATE print_requests SET run_id = ? WHERE run_id IS NULL').run(cur.id);
})();

const KEY_RE = /^[A-Za-z0-9_-]{8,64}$/;
const ACTIVE = "status IN ('new','confirmed')";
const REAL = 'is_demo = 0';
/** Цена за колоду по подтверждённому тиражу и минимальный тираж для цены. */
const TIERS = [[100, 1000], [50, 1200], [30, 1400]];
const PRICES = [1400, 1200, 1000];
const REQUIRED = { 1400: 30, 1200: 50, 1000: 100 };
const tierPrice = (n) => { for (const [min, p] of TIERS) if (n >= min) return p; return null; };
const num = (v) => (v == null ? null : Number(v));
const fmtRub = (n) => `${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ₽`;
const runUrl = (runId) => `/print-request?run=${runId}&from=bell#order`;

const currentRun = () => db.prepare('SELECT * FROM print_runs ORDER BY id DESC LIMIT 1').get();
const runById = (id) => (Number.isInteger(id) && id > 0 ? db.prepare('SELECT * FROM print_runs WHERE id = ?').get(id) : null) || null;
const runOut = (r) => r && { id: r.id, status: r.status, price: num(r.price), priceVersion: r.price_version, askedAt: r.asked_at || null,
  finalPrice: num(r.final_price), finalDecks: num(r.final_decks), closedAt: r.closed_at || null, createdAt: r.created_at, current: r.id === currentRun().id };

/**
 * Достижимость запуска: самая низкая цена, при которой колод тех, кто согласился на неё или дороже, хватает для её тиража.
 * Ранние согласия по 1 400 ₽ идут и в тираж по 1 200 ₽ (снижение — без нового согласия); согласие по 1 200 ₽ в тираж по
 * 1 400 ₽ не идёт (повышение — только с новым согласием).
 */
function feasibility(rows) {
  for (const p of [1000, 1200, 1400]) {
    const ok = rows.filter((r) => r.agreed_price != null && r.agreed_price >= p);
    const decks = ok.reduce((n, r) => n + (Number(r.count) || 0), 0);
    if (decks >= REQUIRED[p]) return { price: p, decks, rows: ok };
  }
  return null;
}
const confirmedRows = (runId, where = REAL) => db.prepare(`SELECT id, user_id, count, agreed_price FROM print_requests WHERE run_id = ? AND status = 'confirmed' AND ${where} ORDER BY id`).all(runId);
/** Сводка тиража: заявители, колоды в действующих заявках (каждая один раз, вместе с подтверждёнными), подтверждённые колоды. */
function summary(run, where = REAL) {
  const a = db.prepare(`SELECT COUNT(*) AS requests, COUNT(DISTINCT COALESCE('u' || user_id, 'r' || id)) AS applicants, COALESCE(SUM(count), 0) AS decks,
      COALESCE(SUM(CASE WHEN status = 'confirmed' THEN count ELSE 0 END), 0) AS confirmed
    FROM print_requests WHERE run_id = ? AND ${ACTIVE} AND ${where}`).get(run.id);
  const lapsed = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(count), 0) AS decks FROM print_requests WHERE run_id = ? AND status = 'lapsed' AND ${where}`).get(run.id);
  const f = run.status === 'closed' ? null : feasibility(confirmedRows(run.id, where));
  const atPrice = run.price ? confirmedRows(run.id, where).filter((r) => r.agreed_price >= run.price).reduce((n, r) => n + (Number(r.count) || 0), 0) : 0;
  return {
    requests: Number(a.requests) || 0, applicants: Number(a.applicants) || 0, decks: Number(a.decks) || 0, confirmedDecks: Number(a.confirmed) || 0,
    lapsedRequests: Number(lapsed.n) || 0, lapsedDecks: Number(lapsed.decks) || 0,
    launch: f ? { price: f.price, decks: f.decks } : null,
    // сколько подтверждённых колод не хватает до тиража по опубликованной цене
    need: run.price && run.status !== 'closed' ? Math.max(0, (REQUIRED[run.price] || 30) - atPrice) : null,
  };
}

/** Общий итог текущего тиража — всем одинаково (гость, участник, администратор); только числа, без людей. Только чтение. */
function total() {
  const run = currentRun(); const s = summary(run);
  return { run: { id: run.id, status: run.status, price: run.status === 'confirming' ? num(run.price) : null, finalPrice: num(run.final_price) },
    decks: s.decks, requests: s.requests, confirmedDecks: s.confirmedDecks };
}

/** Личная заявка — то, что видит сам заявитель. Сумма за колоды: согласованный максимум и фактическая (по достижимому тиражу). */
function out(p, run) {
  if (!p) return null;
  const r = run || runById(p.run_id) || currentRun();
  const count = Number(p.count) || 0;
  let currentPrice = null;
  if (p.status === 'confirmed' && p.agreed_price != null) {
    if (p.final_price != null) currentPrice = p.final_price;
    else {
      const f = r.status === 'closed' ? null : feasibility(confirmedRows(r.id, p.is_demo ? 'is_demo = 1' : REAL));
      currentPrice = f && f.price <= p.agreed_price ? f.price : p.agreed_price;
    }
  }
  return {
    id: p.id, runId: r.id, count, country: p.country, city: p.city, comment: p.comment || p.note || '', status: p.status,
    createdAt: p.created_at, updatedAt: p.updated_at || p.created_at, confirmedAt: p.confirmed_at || null,
    agreedPrice: num(p.agreed_price), agreedTotal: p.agreed_price != null ? count * p.agreed_price : null,
    currentPrice, currentTotal: currentPrice != null ? count * currentPrice : null,
    finalPrice: num(p.final_price), finalTotal: p.final_price != null ? count * p.final_price : null,
    // согласие ниже опубликованной цены: нужно новое согласие
    needsConsent: p.status === 'confirmed' && r.status === 'confirming' && p.agreed_price != null && r.price != null && p.agreed_price < r.price,
  };
}
const ownInRun = (userId, runId) => db.prepare(`SELECT * FROM print_requests WHERE user_id = ? AND run_id = ? ORDER BY (${ACTIVE}) DESC, id DESC LIMIT 1`).get(userId, runId);
/** Заявка человека в тираже (по умолчанию — в текущем) и сведения о тираже. */
function mine(userId, runId) {
  const run = (runId && runById(runId)) || currentRun();
  return { request: userId ? out(ownInRun(userId, run.id), run) : null, run: runOut(run) };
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
const priceArg = (v) => (Number.isInteger(v) ? v : /^\d{1,6}$/.test(String(v ?? '')) ? Number(v) : null);
const byKey = (key) => (KEY_RE.test(String(key || '')) ? db.prepare('SELECT * FROM print_requests WHERE op_key = ?').get(String(key)) : null);
const confirmRow = (id, run) => db.prepare("UPDATE print_requests SET status = 'confirmed', agreed_price = ?, agreed_version = ?, confirmed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
  .run(run.price, run.price_version, id);
/**
 * Заявка в текущий тираж — только вошедшему. Повтор той же отправки (ключ операции) — та же запись. Своя неподтверждённая
 * заявка исправляется. confirm + price (идёт подтверждение, человек видел эту цену) — заявка сразу с подтверждением.
 */
const save = db.transaction((user, body) => {
  const v = validate(body); if (v.error) return v;
  const run = currentRun();
  const key = KEY_RE.test(String(body.key || '')) ? String(body.key) : null;
  const again = key && byKey(key);
  if (again) return again.user_id === user.id ? { ok: true, created: false, request: out(again), run: runOut(runById(again.run_id)) } : { error: 'bad_key' };
  if (run.status === 'closed') return { error: 'print_run_closed', run: runOut(run) };
  const wantConfirm = !!body.confirm;
  if (wantConfirm) {
    if (run.status !== 'confirming') return { error: 'print_not_quoted', run: runOut(run) };
    if (priceArg(body.price) !== run.price) return { error: 'print_price_changed', run: runOut(run) };
  }
  const cur = db.prepare(`SELECT * FROM print_requests WHERE user_id = ? AND run_id = ? AND ${ACTIVE} ORDER BY id DESC LIMIT 1`).get(user.id, run.id);
  if (cur && cur.status === 'confirmed') return { error: 'print_request_locked', request: out(cur, run), run: runOut(run) };
  let id;
  if (cur) {
    db.prepare("UPDATE print_requests SET count = ?, country = ?, city = ?, comment = ?, op_key = COALESCE(?, op_key), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(v.count, v.country, v.city, v.comment, key, cur.id);
    id = cur.id;
  } else {
    id = Number(db.prepare('INSERT INTO print_requests (user_id, note, count, country, city, comment, is_demo, op_key, run_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(user.id, '', v.count, v.country, v.city, v.comment, user.is_demo ? 1 : 0, key, run.id).lastInsertRowid);
  }
  if (wantConfirm) confirmRow(id, run);
  return { ok: true, created: !cur, updated: !!cur, confirmed: wantConfirm, request: out(db.prepare('SELECT * FROM print_requests WHERE id = ?').get(id), run), run: runOut(run) };
});
/**
 * «Подтвердить заказ»: только своя заявка текущего тиража, пока идёт подтверждение; price — цена, которую человек видел.
 * Проверка и запись — одна транзакция. Повтор отвечает тем же подтверждением; новое согласие нужно, только если
 * опубликованная цена выше прежнего согласия.
 */
const confirm = db.transaction((user, id, price) => {
  const p = db.prepare('SELECT * FROM print_requests WHERE id = ? AND user_id = ?').get(id, user.id);
  if (!p) return { error: 'not_found' };
  const run = runById(p.run_id);
  if (p.status === 'confirmed' && (run.status !== 'confirming' || p.agreed_price >= run.price)) return { ok: true, confirmed: false, request: out(p, run), run: runOut(run) };
  if (run.status === 'closed' || p.status === 'lapsed') return { error: 'print_run_closed', request: out(p, run), run: runOut(run) };
  if (run.status !== 'confirming') return { error: 'print_not_quoted', request: out(p, run), run: runOut(run) };
  if (price !== run.price) return { error: 'print_price_changed', request: out(p, run), run: runOut(run) };
  confirmRow(id, run);
  return { ok: true, confirmed: true, request: out(db.prepare('SELECT * FROM print_requests WHERE id = ?').get(id), run), run: runOut(run) };
});

// ---------- администратор: запрос подтверждения, сообщение подтвердившим, запуск, новый тираж ----------
const openRunById = (id) => { const r = runById(id); return r && r.id === currentRun().id ? r : null; };
/** Получатели запроса подтверждения: подавшие заявку на тираж без подтверждения и подтвердившие по более низкой цене. */
const askRecipients = (run, price) => db.prepare(`SELECT DISTINCT user_id FROM print_requests WHERE run_id = ? AND ${REAL} AND user_id IS NOT NULL
    AND (status = 'new' OR (status = 'confirmed' AND (agreed_price IS NULL OR agreed_price < ?))) ORDER BY user_id`).all(run.id, price).map((x) => x.user_id);
function askPreview(runId, priceIn) {
  const run = openRunById(runId); if (!run) return { error: 'not_found' };
  if (run.status === 'closed') return { error: 'print_run_closed' };
  const price = priceArg(priceIn) ?? 1400;
  if (!PRICES.includes(price)) return { error: 'print_price_invalid' };
  const s = summary(run); const rec = askRecipients(run, price);
  const reconsent = db.prepare(`SELECT COUNT(DISTINCT user_id) AS n FROM print_requests WHERE run_id = ? AND ${REAL} AND status = 'confirmed' AND agreed_price < ?`).get(run.id, price).n;
  return { ok: true, price, requiredDecks: REQUIRED[price], decks: s.decks, confirmedDecks: s.confirmedDecks, recipients: rec.length, reconsent: Number(reconsent) || 0,
    same: run.status === 'confirming' && run.price === price, run: runOut(run) };
}
/** Отправка запроса подтверждения после предпросмотра. Уведомления — после записи, по одному на человека (dedupe по версии цены). */
function ask(runId, priceIn) {
  const r = db.transaction(() => {
    const pv = askPreview(runId, priceIn); if (pv.error) return pv;
    const run = openRunById(runId);
    if (!(run.status === 'confirming' && run.price === pv.price)) {
      db.prepare("UPDATE print_runs SET status = 'confirming', price = ?, price_version = price_version + 1, asked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(pv.price, run.id);
    }
    return { ok: true, run: runById(run.id) };
  })();
  if (r.error) return r;
  const sent = deliverAsk(r.run);
  return { ok: true, sent, run: runOut(r.run), summary: summary(r.run) };
}
function deliverAsk(run) {
  let sent = 0;
  for (const uid of askRecipients(run, run.price)) {
    if (bell.add({ userId: uid }, { kind: 'print_decks', title: `Цена за колоду — ${fmtRub(run.price)}. Подтвердите ваш заказ`, body: '',
      url: runUrl(run.id), dedupe: `print:ask:${run.id}:${run.price_version}` })) sent += 1;
  }
  return sent;
}
const confirmedUsers = (run) => db.prepare(`SELECT DISTINCT user_id FROM print_requests WHERE run_id = ? AND ${REAL} AND status = 'confirmed' AND user_id IS NOT NULL ORDER BY user_id`).all(run.id).map((x) => x.user_id);
function messagePreview(runId) {
  const run = runById(runId); if (!run) return { error: 'not_found' };
  return { ok: true, recipients: confirmedUsers(run).length, run: runOut(run) };
}
/** «Написать подтвердившим»: свой текст — только подтвердившим в этом тираже; ключ операции — повтор не дублирует. */
function message(runId, body) {
  const run = runById(runId); if (!run) return { error: 'not_found' };
  const text = String((body && body.text) || '').trim();
  if (!text) return { error: 'print_message_empty' };
  if (text.length > 1000) return { error: 'print_message_long' };
  const key = String((body && body.key) || '');
  if (!KEY_RE.test(key)) return { error: 'bad_key' };
  const users = confirmedUsers(run); let sent = 0;
  for (const uid of users) {
    if (bell.add({ userId: uid }, { kind: 'print_decks', title: 'Печатные колоды', body: text, url: runUrl(run.id), dedupe: `print:msg:${run.id}:${key}` })) sent += 1;
  }
  return { ok: true, recipients: users.length, sent };
}
/** Отпечаток состава и цены: если он изменился после предпросмотра, запуск просит проверить обновлённый итог. */
const launchToken = (run, f) => crypto.createHash('sha256').update(`${run.id}|${f ? f.price : '-'}|${f ? f.rows.map((r) => `${r.id}:${r.count}:${r.agreed_price}`).join(',') : ''}`).digest('hex').slice(0, 32);
function launchPreview(runId) {
  const run = openRunById(runId); if (!run) return { error: 'not_found' };
  if (run.status === 'closed') return { ok: true, closed: true, run: runOut(run) };
  const f = feasibility(confirmedRows(run.id));
  return { ok: true, available: !!f, price: f ? f.price : null, decks: f ? f.decks : 0, recipients: f ? new Set(f.rows.map((r) => r.user_id)).size : 0,
    confirmedDecks: summary(run).confirmedDecks, token: launchToken(run, f), run: runOut(run) };
}
/**
 * «Колоды готовы к печати»: в одной транзакции — перепроверка (состав и цена как в предпросмотре), фиксация цены и состава,
 * закрытие приёма; неподтверждённые и согласившиеся на меньшую цену — вне тиража (lapsed). Уведомления — после записи;
 * повтор (двойное нажатие, обрыв связи) ничего не меняет и досылает недошедшие.
 */
function launch(runId, token, adminId) {
  const r = db.transaction(() => {
    const run = openRunById(runId); if (!run) return { error: 'not_found' };
    if (run.status === 'closed') return { ok: true, already: true, run };
    const pv = launchPreview(runId);
    if (!pv.available) return { error: 'print_launch_unavailable', preview: pv };
    if (String(token || '') !== pv.token) return { error: 'print_launch_changed', preview: pv };
    const f = feasibility(confirmedRows(run.id));
    const ids = f.rows.map((x) => x.id);
    db.prepare(`UPDATE print_requests SET final_price = ? WHERE id IN (${ids.map(() => '?').join(',')})`).run(f.price, ...ids);
    db.prepare(`UPDATE print_requests SET status = 'lapsed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE run_id = ? AND ${REAL} AND ${ACTIVE} AND final_price IS NULL`).run(run.id);
    db.prepare("UPDATE print_runs SET status = 'closed', final_price = ?, final_decks = ?, closed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), closed_by = ? WHERE id = ?").run(f.price, f.decks, adminId || null, run.id);
    return { ok: true, run: runById(run.id) };
  })();
  if (r.error) return r;
  const sent = deliverLaunch(r.run);
  return { ok: true, already: !!r.already, sent, run: runOut(r.run), summary: summary(r.run) };
}
function deliverLaunch(run) {
  let sent = 0;
  const rows = db.prepare(`SELECT user_id, MAX(agreed_price) AS agreed FROM print_requests WHERE run_id = ? AND ${REAL} AND status = 'confirmed' AND final_price IS NOT NULL AND user_id IS NOT NULL GROUP BY user_id`).all(run.id);
  for (const x of rows) {
    const title = x.agreed > run.final_price ? `Колоды готовы к печати. Цена снизилась до ${fmtRub(run.final_price)} за колоду` : `Колоды готовы к печати. Цена — ${fmtRub(run.final_price)} за колоду`;
    if (bell.add({ userId: x.user_id }, { kind: 'print_decks', title, body: '', url: runUrl(run.id), dedupe: `print:launch:${run.id}` })) sent += 1;
  }
  return sent;
}
/** «Открыть сбор на новый тираж»: только после запуска текущего; повтор — тот же новый тираж. Людей не переносим. */
const openNew = db.transaction((adminId) => {
  const cur = currentRun();
  if (cur.status !== 'closed') return { ok: true, created: false, run: runOut(cur) };
  const id = Number(db.prepare("INSERT INTO print_runs (status, created_by) VALUES ('collecting', ?)").run(adminId || null).lastInsertRowid);
  return { ok: true, created: true, run: runOut(runById(id)) };
});

// ---------- список для администратора и ответственного ----------
const STATE = (p) => (p.status === 'confirmed' ? (p.final_price != null ? 'in_run' : 'confirmed') : p.status === 'lapsed' ? 'lapsed' : 'new');
const staffRow = (p) => ({
  ...out(p), state: STATE(p), userId: p.user_id || null, guest: p.user_id == null, name: p.name || '', email: p.user_id == null ? p.contact_email || '' : p.email || '',
  note: p.note, isDemo: !!p.is_demo, legacyStatus: p.legacy_status || null,
});
const STAFF_SQL = 'SELECT p.*, COALESCE(NULLIF(u.public_name,\'\'), u.name) AS name, u.email FROM print_requests p LEFT JOIN users u ON u.id = p.user_id';
const STAFF_ORDER = "CASE p.status WHEN 'confirmed' THEN 0 WHEN 'new' THEN 1 ELSE 2 END";
/** Тираж для экрана команды: заявки, сводка, список тиражей. showDemo — область демо-данных (demoScope). */
function list(showDemo, runId) {
  const run = (runId && runById(runId)) || currentRun();
  const where = demoWhere(showDemo, 'is_demo');
  const requests = db.prepare(`${STAFF_SQL} WHERE p.run_id = ? AND ${demoWhere(showDemo, 'p.is_demo')} ORDER BY ${STAFF_ORDER}, p.id DESC LIMIT 500`).all(run.id).map(staffRow);
  const runs = db.prepare('SELECT * FROM print_runs ORDER BY id DESC LIMIT 50').all().map(runOut);
  return { run: runOut(run), summary: summary(run, where), requests, runs };
}
/** Одна заявка; нет такой (или вне области демо) — null. */
function one(id, showDemo) {
  const p = db.prepare(`${STAFF_SQL} WHERE p.id = ? AND ${demoWhere(showDemo, 'p.is_demo')}`).get(id);
  return p ? staffRow(p) : null;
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
module.exports = { total, mine, save, confirm, askPreview, ask, messagePreview, message, launchPreview, launch, openNew, list, one, validate,
  staffPeople, confirmedUser, tierPrice, feasibility, priceArg, KEY_RE, PRICES, REQUIRED };
