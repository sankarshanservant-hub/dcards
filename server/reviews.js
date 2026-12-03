// Повторная проверка решений по работам (03.12.2026).
// Автор после отказа или повторного возврата на доработку просит пересмотреть решение → работа в общей очереди кураторов
// с пометкой «На повторной проверке» → голосуют другие кураторы (не исходный и не автор работы) → итог → при несогласии —
// обращение к администратору, его решение окончательное. Публикация в галерее — как и раньше, только администратором.
// Правила голосования (порог, автоматическое завершение, число пересмотров и обращений) — настройки администратора;
// автоматическое завершение выключено, пока правила не утверждены: тогда каждый пересмотр завершает администратор.
// Целостность: один запрос на решение (UNIQUE), один действующий голос куратора (PRIMARY KEY), завершение — условным
// UPDATE по статусу (одновременные голоса не завершают дважды), голос привязан к версии изображения.
const db = require('./db');
const reasons = require('./reasons');

db.exec(`
CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS work_files (            -- изображения к работе: исходники автора, источник сходства куратора
  id INTEGER PRIMARY KEY, work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  uploader_id INTEGER NOT NULL REFERENCES users(id), purpose TEXT NOT NULL, file TEXT NOT NULL,
  width INTEGER NOT NULL, height INTEGER NOT NULL, attached INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS reviews (               -- коллективный пересмотр одного решения
  id INTEGER PRIMARY KEY, work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  decision_id INTEGER NOT NULL UNIQUE REFERENCES decisions(id), version_id INTEGER NOT NULL, version_n INTEGER NOT NULL,
  original_actor_id INTEGER NOT NULL, author_text TEXT NOT NULL, files TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','admin','done')),   -- admin — ждёт администратора
  outcome TEXT, outcome_reasons TEXT, explanation TEXT NOT NULL DEFAULT '', decided_by INTEGER, decided_how TEXT,
  result_decision_id INTEGER, is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), decided_at TEXT
);
CREATE TABLE IF NOT EXISTS review_votes (
  review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE, curator_id INTEGER NOT NULL REFERENCES users(id),
  vote TEXT NOT NULL CHECK (vote IN ('accept','return','reject')), reasons TEXT NOT NULL DEFAULT '[]', comment TEXT NOT NULL DEFAULT '',
  replacement_type TEXT, version_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (review_id, curator_id)
);
CREATE TABLE IF NOT EXISTS review_notes (          -- пояснения исходного куратора и коллег (внутреннее, автору не видно)
  id INTEGER PRIMARY KEY, review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
  text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS appeals (               -- обращение автора к администратору после пересмотра
  id INTEGER PRIMARY KEY, work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
  review_id INTEGER NOT NULL UNIQUE REFERENCES reviews(id), author_text TEXT NOT NULL, files TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')), outcome TEXT, outcome_reasons TEXT,
  explanation TEXT NOT NULL DEFAULT '', decided_by INTEGER, result_decision_id INTEGER, is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), decided_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_reviews_work ON reviews(work_id);
CREATE INDEX IF NOT EXISTS idx_work_files_work ON work_files(work_id);`);
// решения: причины из справочника (у прежних решений — reasons пусто, читаются старые критерии), подробности, связь с пересмотром
const decCols = db.prepare("SELECT name FROM pragma_table_info('decisions')").all().map((c) => c.name);
if (!decCols.includes('reasons')) db.exec('ALTER TABLE decisions ADD COLUMN reasons TEXT');
if (!decCols.includes('details')) db.exec('ALTER TABLE decisions ADD COLUMN details TEXT');
if (!decCols.includes('review_id')) db.exec('ALTER TABLE decisions ADD COLUMN review_id INTEGER');

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const DEFAULTS = { threshold: 3, auto: false, reviewsPerDecision: 1, appealsPerReview: 1, keepRejectedDays: 30 };
function settings() {
  const rows = db.prepare("SELECT key, value FROM app_settings WHERE key LIKE 'review.%'").all();
  const out = { ...DEFAULTS };
  for (const r of rows) { const k = r.key.slice(7); if (k in DEFAULTS) out[k] = typeof DEFAULTS[k] === 'boolean' ? r.value === '1' : Number(r.value); }
  return out;
}
function setSettings(patch = {}) {
  const cur = settings();
  const next = { ...cur };
  if (patch.threshold != null) { const n = Math.round(Number(patch.threshold)); if (!(n >= 1 && n <= 20)) return { error: 'bad_threshold' }; next.threshold = n; }
  if (typeof patch.auto === 'boolean') next.auto = patch.auto;
  if (patch.reviewsPerDecision != null) { const n = Math.round(Number(patch.reviewsPerDecision)); if (!(n >= 0 && n <= 1)) return { error: 'bad_value' }; next.reviewsPerDecision = n; }
  if (patch.appealsPerReview != null) { const n = Math.round(Number(patch.appealsPerReview)); if (!(n >= 0 && n <= 1)) return { error: 'bad_value' }; next.appealsPerReview = n; }
  const up = db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.transaction(() => { for (const k of Object.keys(DEFAULTS)) up.run('review.' + k, typeof next[k] === 'boolean' ? (next[k] ? '1' : '0') : String(next[k])); })();
  return { ok: true, settings: settings() };
}
/** Кураторы, которые могут голосовать в этом пересмотре: с ролью куратора, кроме принявшего решение и автора работы. */
function voters(r, w) {
  return db.prepare("SELECT DISTINCT u.id FROM users u JOIN user_roles x ON x.user_id = u.id WHERE x.role = 'curator' AND u.is_demo = ?")
    .all(r.is_demo ? 1 : 0).map((x) => x.id).filter((id) => id !== r.original_actor_id && id !== w.artist_id);
}
const curatorCount = (demo = false) => db.prepare("SELECT COUNT(DISTINCT u.id) AS n FROM users u JOIN user_roles x ON x.user_id = u.id WHERE x.role = 'curator' AND u.is_demo = ?").get(demo ? 1 : 0).n;
const userName = (id) => { const u = id && db.prepare('SELECT name, public_name FROM users WHERE id = ?').get(id); return u ? (u.public_name || u.name) : ''; };
const parse = (j, d = []) => { try { const v = JSON.parse(j || ''); return v == null ? d : v; } catch { return d; } };

// ---------- изображения к работе ----------
function addFile(user, workId, purpose, img) {
  const info = db.prepare('INSERT INTO work_files (work_id, uploader_id, purpose, file, width, height) VALUES (?, ?, ?, ?, ?, ?)')
    .run(workId, user.id, purpose, img.file, img.width, img.height);
  return Number(info.lastInsertRowid);
}
/** Свои, ещё не прикреплённые изображения этой работы → id (чужие и уже прикреплённые отбрасываются). */
function ownFiles(user, workId, ids) {
  const want = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Number.isInteger))].slice(0, 6);
  return want.filter((id) => db.prepare('SELECT 1 FROM work_files WHERE id = ? AND work_id = ? AND uploader_id = ? AND attached = 0').get(id, workId, user.id));
}
const attach = (ids) => { for (const id of ids) db.prepare('UPDATE work_files SET attached = 1 WHERE id = ?').run(id); };
function filesOut(workId, ids) {
  return (ids || []).map((id) => db.prepare('SELECT * FROM work_files WHERE id = ? AND work_id = ?').get(Number(id), workId)).filter(Boolean)
    .map((f) => ({ id: f.id, thumb: `/api/works/${workId}/files/thumb/${f.file}`, full: `/api/works/${workId}/files/full/${f.file}`, width: f.width, height: f.height }));
}
const fileOfWork = (workId, file) => db.prepare('SELECT * FROM work_files WHERE work_id = ? AND file = ?').get(workId, String(file));

// ---------- подробности решения куратора (№ 2/3 — источник сходства, № 13 — пояснение) ----------
const httpUrl = (s) => { const t = String(s || '').trim().slice(0, 500); if (!t) return ''; try { const x = new URL(t); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
function cleanDetails(user, workId, nums, d = {}) {
  const list = reasons.pick(nums);
  const out = {};
  if (list.some((r) => r.similarity)) {
    const url = httpUrl(d.sourceUrl); if (url === null) return { error: 'bad_source_url' };
    if (url) out.sourceUrl = url;
    const f = ownFiles(user, workId, d.sourceFileId != null ? [d.sourceFileId] : []); if (f.length) out.sourceFiles = f;
  }
  if (list.some((r) => r.visual)) { const t = String(d.visualNote || '').trim().slice(0, 500); if (t) out.visualNote = t; }
  return { details: out };
}
function detailsOut(workId, json) {
  const d = parse(json, {}); if (!d || typeof d !== 'object') return null;
  const o = {};
  if (d.sourceUrl) o.sourceUrl = d.sourceUrl;
  if (d.sourceFiles) o.sourceFiles = filesOut(workId, d.sourceFiles);
  if (d.visualNote) o.visualNote = d.visualNote;
  if (d.files) o.files = filesOut(workId, d.files);
  return Object.keys(o).length ? o : null;
}

// ---------- кто может просить пересмотр ----------
const lastOutcome = (workId) => db.prepare("SELECT * FROM decisions WHERE work_id = ? AND action IN ('approve','recommend','return','reject') ORDER BY id DESC LIMIT 1").get(workId);
/** Что доступно автору по текущему решению: пересмотр (отказ или повторный возврат) и обращение к администратору. */
function authorOptions(w) {
  const s = settings();
  const d = lastOutcome(w.id);
  const out = { canRequest: false, canAppeal: false };
  if (!d || !['return', 'reject'].includes(d.action) || !['rejected', 'needs_changes'].includes(w.status)) return out;
  const open = db.prepare("SELECT 1 FROM reviews WHERE work_id = ? AND status != 'done'").get(w.id);
  if (open || db.prepare("SELECT 1 FROM appeals WHERE work_id = ? AND status = 'open'").get(w.id)) return out;
  // решение по итогу пересмотра → не новый пересмотр, а обращение к администратору
  if (d.review_id) {
    const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(d.review_id);
    out.canAppeal = !!r && s.appealsPerReview > 0 && !db.prepare('SELECT 1 FROM appeals WHERE review_id = ?').get(r.id);
    return out;
  }
  if (db.prepare("SELECT 1 FROM appeals WHERE result_decision_id = ?").get(d.id)) return out; // решение администратора — окончательное
  const returns = db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE work_id = ? AND action = 'return'").get(w.id).n;
  const repeated = d.action === 'reject' || returns >= 2;
  out.canRequest = repeated && s.reviewsPerDecision > 0 && !db.prepare('SELECT 1 FROM reviews WHERE decision_id = ?').get(d.id);
  return out;
}

function request(artist, workId, { text, fileIds } = {}) {
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(workId);
  if (!w || w.artist_id !== artist.id) return { error: 'not_found' };
  const t = String(text || '').trim().slice(0, 3000);
  if (!t) return { error: 'text_required' };
  if (!authorOptions(w).canRequest) {
    const d = lastOutcome(w.id);
    if (d && db.prepare('SELECT 1 FROM reviews WHERE decision_id = ?').get(d.id)) return { ok: true, repeated: true, id: db.prepare('SELECT id FROM reviews WHERE decision_id = ?').get(d.id).id };
    return { error: 'review_not_available' };
  }
  const d = lastOutcome(w.id);
  const v = db.prepare('SELECT * FROM work_versions WHERE work_id = ? AND n = ?').get(w.id, d.version_n);
  if (!v || v.purged_at) return { error: 'review_not_available' };
  const files = ownFiles(artist, w.id, fileIds);
  return db.transaction(() => {
    const info = db.prepare(`INSERT OR IGNORE INTO reviews (work_id, decision_id, version_id, version_n, original_actor_id, author_text, files, is_demo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(w.id, d.id, v.id, v.n, d.actor_id, t, JSON.stringify(files), w.is_demo);
    if (!info.changes) return { ok: true, repeated: true, id: db.prepare('SELECT id FROM reviews WHERE decision_id = ?').get(d.id).id };
    attach(files);
    const id = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO decisions (work_id, version_n, actor_id, action, criteria, comment, review_id) VALUES (?, ?, ?, 'review_request', '[]', ?, ?)").run(w.id, v.n, artist.id, t, id);
    db.prepare(`UPDATE works SET updated_at = ${NOW} WHERE id = ?`).run(w.id);
    return { ok: true, id };
  })();
}

// ---------- голос ----------
function vote(curator, reviewId, { vote: value, reasons: nums, comment, replacementType } = {}) {
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId);
  if (!r) return { error: 'not_found' };
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(r.work_id);
  if (curator.is_demo && !w.is_demo) return { error: 'not_found' };
  if (curator.id === w.artist_id) return { error: 'own_work' };
  if (curator.id === r.original_actor_id) return { error: 'original_curator' };
  if (r.status !== 'open') return { error: 'review_closed' };
  if (!['accept', 'return', 'reject'].includes(value)) return { error: 'bad_vote' };
  const rs = value === 'accept' ? [] : reasons.numbers(nums);
  if (value !== 'accept' && !rs.length) return { error: 'criteria_required' };
  const rt = w.kind === 'replacement' && value === 'accept' ? replacementType : null;
  if (w.kind === 'replacement' && value === 'accept' && !['fix', 'new'].includes(rt)) return { error: 'replacement_type_required' };
  let finished = null;
  db.transaction(() => {
    // голос — к версии под пересмотром (r.version_id), не к последней загруженной
    db.prepare(`INSERT INTO review_votes (review_id, curator_id, vote, reasons, comment, replacement_type, version_id) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(review_id, curator_id) DO UPDATE SET vote = excluded.vote, reasons = excluded.reasons, comment = excluded.comment,
        replacement_type = excluded.replacement_type, updated_at = ${NOW}`)
      .run(r.id, curator.id, value, JSON.stringify(rs), String(comment || '').trim().slice(0, 1000), rt, r.version_id);
    const s = settings();
    if (!s.auto) return;
    const vs = db.prepare('SELECT * FROM review_votes WHERE review_id = ?').all(r.id);
    if (vs.length < s.threshold) return;
    const top = majority(vs);
    if (top) finished = finishTx(r.id, top, { actorId: curator.id, how: 'auto', explanation: '' });
    else db.prepare("UPDATE reviews SET status = 'admin' WHERE id = ? AND status = 'open'").run(r.id); // нет большинства — администратору
  })();
  return { ok: true, finished: finished && finished.ok ? finished : null, escalated: !finished && db.prepare('SELECT status FROM reviews WHERE id = ?').get(r.id).status === 'admin' };
}
/** Вариант, за который больше половины голосов, или null. */
function majority(vs) {
  for (const v of ['accept', 'return', 'reject']) if (vs.filter((x) => x.vote === v).length * 2 > vs.length) return v;
  return null;
}
function note(user, reviewId, text) {
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId);
  if (!r) return { error: 'not_found' };
  const w = db.prepare('SELECT artist_id, is_demo FROM works WHERE id = ?').get(r.work_id);
  if (user.is_demo && !w.is_demo) return { error: 'not_found' };
  if (user.id === w.artist_id) return { error: 'own_work' };
  if (r.status === 'done') return { error: 'review_closed' };
  const t = String(text || '').trim().slice(0, 2000); if (!t) return { error: 'text_required' };
  db.prepare('INSERT INTO review_notes (review_id, user_id, text) VALUES (?, ?, ?)').run(r.id, user.id, t);
  return { ok: true };
}

// ---------- завершение ----------
/**
 * Итог пересмотра (внутри транзакции): условный UPDATE по статусу — второй одновременный вызов ничего не меняет.
 * Основания для автора — объединение причин тех, кто голосовал за этот итог (или выбранные администратором); варианты не смешиваются.
 */
function finishTx(reviewId, outcome, { actorId, how, explanation = '', reasonNums = null, replacementType = null }) {
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId);
  const vs = db.prepare('SELECT * FROM review_votes WHERE review_id = ? AND vote = ?').all(reviewId, outcome);
  let rs = reasonNums != null ? reasons.numbers(reasonNums) : reasons.numbers(vs.flatMap((v) => parse(v.reasons)));
  if (outcome === 'accept') rs = [];
  if (outcome !== 'accept' && !rs.length) return { error: 'criteria_required' };
  const exp = String(explanation || '').trim().slice(0, 2000);
  const changed = db.prepare(`UPDATE reviews SET status = 'done', outcome = ?, outcome_reasons = ?, explanation = ?, decided_by = ?, decided_how = ?, decided_at = ${NOW}
    WHERE id = ? AND status IN ('open','admin')`).run(outcome, JSON.stringify(rs), exp, actorId, how, reviewId).changes;
  if (!changed) return { error: 'review_closed' };
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(r.work_id);
  const rt = replacementType || (outcome === 'accept' && w.kind === 'replacement' ? mostType(vs) : null);
  const decId = applyOutcome(w, r.version_n, outcome, rs, exp || (how === 'auto' ? 'Решение коллективного пересмотра' : ''), actorId, rt, { review_id: r.id });
  db.prepare('UPDATE reviews SET result_decision_id = ? WHERE id = ?').run(decId, r.id);
  return { ok: true, outcome, decisionId: decId, reviewId: r.id, workId: w.id };
}
const mostType = (vs) => { const f = vs.filter((v) => v.replacement_type === 'fix').length; const n = vs.filter((v) => v.replacement_type === 'new').length; return f || n ? (f >= n ? 'fix' : 'new') : null; };
/** Итог для работы: принять → рекомендована (публикует администратор), вернуть → на доработку, отказ → отклонена. */
function applyOutcome(w, versionN, outcome, rs, comment, actorId, replacementType, { review_id = null } = {}) {
  if (outcome === 'accept') {
    db.prepare(`UPDATE works SET status = 'submitted', recommended_at = ${NOW}, recommended_by = ?, recommended_type = ?, updated_at = ${NOW} WHERE id = ?`).run(actorId, replacementType, w.id);
  } else {
    db.prepare(`UPDATE works SET status = ?, recommended_at = NULL, recommended_by = NULL, recommended_type = NULL, updated_at = ${NOW} WHERE id = ?`).run(outcome === 'return' ? 'needs_changes' : 'rejected', w.id);
  }
  const action = outcome === 'accept' ? 'recommend' : outcome;
  const info = db.prepare('INSERT INTO decisions (work_id, version_n, actor_id, action, criteria, reasons, comment, replacement_type, review_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(w.id, versionN, actorId, action, '[]', JSON.stringify(rs), comment, replacementType, review_id);
  return Number(info.lastInsertRowid);
}
/** Администратор завершает пересмотр (правила не утверждены, нет большинства или группа не может вынести итог). */
function adminFinish(admin, reviewId, { outcome, reasons: nums, explanation, replacementType } = {}) {
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(reviewId);
  if (!r) return { error: 'not_found' };
  if (admin.is_demo && !r.is_demo) return { error: 'not_found' };
  if (!['accept', 'return', 'reject'].includes(outcome)) return { error: 'bad_vote' };
  if (!String(explanation || '').trim()) return { error: 'explanation_required' };
  const w = db.prepare('SELECT kind FROM works WHERE id = ?').get(r.work_id);
  if (w.kind === 'replacement' && outcome === 'accept' && !['fix', 'new'].includes(replacementType)) return { error: 'replacement_type_required' };
  return db.transaction(() => finishTx(r.id, outcome, { actorId: admin.id, how: 'admin', explanation, reasonNums: nums != null && nums.length ? nums : null, replacementType }))();
}

// ---------- обращение к администратору ----------
function appeal(artist, workId, { text, fileIds } = {}) {
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(workId);
  if (!w || w.artist_id !== artist.id) return { error: 'not_found' };
  const t = String(text || '').trim().slice(0, 3000); if (!t) return { error: 'text_required' };
  const d = lastOutcome(w.id);
  const r = d && d.review_id ? db.prepare('SELECT * FROM reviews WHERE id = ?').get(d.review_id) : null;
  if (r) { const ex = db.prepare('SELECT id FROM appeals WHERE review_id = ?').get(r.id); if (ex) return { ok: true, repeated: true, id: ex.id }; }
  if (!authorOptions(w).canAppeal || !r) return { error: 'appeal_not_available' };
  const files = ownFiles(artist, w.id, fileIds);
  return db.transaction(() => {
    const info = db.prepare('INSERT OR IGNORE INTO appeals (work_id, review_id, author_text, files, is_demo) VALUES (?, ?, ?, ?, ?)').run(w.id, r.id, t, JSON.stringify(files), w.is_demo);
    if (!info.changes) return { ok: true, repeated: true, id: db.prepare('SELECT id FROM appeals WHERE review_id = ?').get(r.id).id };
    attach(files);
    db.prepare("INSERT INTO decisions (work_id, version_n, actor_id, action, criteria, comment, review_id) VALUES (?, ?, ?, 'appeal', '[]', ?, ?)").run(w.id, r.version_n, artist.id, t, r.id);
    db.prepare(`UPDATE works SET updated_at = ${NOW} WHERE id = ?`).run(w.id);
    return { ok: true, id: Number(info.lastInsertRowid) };
  })();
}
function appealDecide(admin, appealId, { outcome, reasons: nums, explanation, replacementType } = {}) {
  const a = db.prepare('SELECT * FROM appeals WHERE id = ?').get(appealId);
  if (!a) return { error: 'not_found' };
  if (admin.is_demo && !a.is_demo) return { error: 'not_found' };
  if (!['accept', 'return', 'reject'].includes(outcome)) return { error: 'bad_vote' };
  const exp = String(explanation || '').trim().slice(0, 2000); if (!exp) return { error: 'explanation_required' };
  const rs = outcome === 'accept' ? [] : reasons.numbers(nums);
  if (outcome !== 'accept' && !rs.length) return { error: 'criteria_required' };
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(a.work_id);
  if (w.kind === 'replacement' && outcome === 'accept' && !['fix', 'new'].includes(replacementType)) return { error: 'replacement_type_required' };
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(a.review_id);
  return db.transaction(() => {
    const changed = db.prepare(`UPDATE appeals SET status = 'done', outcome = ?, outcome_reasons = ?, explanation = ?, decided_by = ?, decided_at = ${NOW} WHERE id = ? AND status = 'open'`)
      .run(outcome, JSON.stringify(rs), exp, admin.id, a.id).changes;
    if (!changed) return { error: 'appeal_closed' };
    const decId = applyOutcome(w, r.version_n, outcome, rs, exp, admin.id, outcome === 'accept' ? replacementType || null : null, {});
    db.prepare('UPDATE appeals SET result_decision_id = ? WHERE id = ?').run(decId, a.id);
    return { ok: true, outcome, decisionId: decId, workId: w.id, appealId: a.id };
  })();
}

// ---------- вывод ----------
function voteOut(v, viewerId) {
  return { curator: userName(v.curator_id), curatorId: v.curator_id, mine: v.curator_id === viewerId, vote: v.vote, reasons: reasons.pick(parse(v.reasons)).map((x) => x.n),
    comment: v.comment, replacementType: v.replacement_type, versionId: v.version_id, updatedAt: v.updated_at };
}
/** Для кураторов и администратора: всё о пересмотре, включая голоса и пояснения. */
function reviewForStaff(r, viewer) {
  const w = db.prepare('SELECT * FROM works WHERE id = ?').get(r.work_id);
  const d = db.prepare('SELECT * FROM decisions WHERE id = ?').get(r.decision_id);
  const v = db.prepare('SELECT * FROM work_versions WHERE id = ?').get(r.version_id);
  const vs = db.prepare('SELECT * FROM review_votes WHERE review_id = ? ORDER BY created_at').all(r.id);
  const el = voters(r, w);
  const a = db.prepare('SELECT * FROM appeals WHERE review_id = ?').get(r.id);
  const s = settings();
  return { id: r.id, workId: r.work_id, status: r.status, createdAt: r.created_at, authorText: r.author_text, files: filesOut(r.work_id, parse(r.files)),
    decision: { action: d.action, reasons: reasons.numbers(parse(d.reasons)), legacyCriteria: d.reasons == null ? parse(d.criteria) : [], comment: d.comment, actor: userName(d.actor_id), createdAt: d.created_at, details: detailsOut(r.work_id, d.details) },
    originalCurator: userName(r.original_actor_id), originalCuratorId: r.original_actor_id, versionN: r.version_n,
    version: v ? { n: v.n, id: v.id, purged: !!v.purged_at, thumb: v.purged_at ? null : `${require('./site').base()}/media/works/thumb/${v.image_thumb}`, full: v.purged_at ? null : `${require('./site').base()}/media/works/full/${v.image_full}`, width: v.width, height: v.height } : null,
    votes: vs.map((x) => voteOut(x, viewer && viewer.id)), notes: db.prepare('SELECT * FROM review_notes WHERE review_id = ? ORDER BY id').all(r.id).map((n) => ({ author: userName(n.user_id), text: n.text, createdAt: n.created_at })),
    eligible: el.length, canVote: !!viewer && r.status === 'open' && el.includes(viewer.id), isOriginal: !!viewer && viewer.id === r.original_actor_id,
    outcome: r.outcome, outcomeReasons: parse(r.outcome_reasons, null), explanation: r.explanation, decidedBy: userName(r.decided_by), decidedHow: r.decided_how, decidedAt: r.decided_at,
    rules: { threshold: s.threshold, auto: s.auto },
    appeal: a ? appealOut(a, true) : null };
}
function appealOut(a, staff = false) {
  return { id: a.id, status: a.status, createdAt: a.created_at, outcome: a.outcome, reasons: parse(a.outcome_reasons, []), explanation: a.explanation, decidedAt: a.decided_at,
    ...(staff ? { authorText: a.author_text, files: filesOut(a.work_id, parse(a.files)), decidedBy: userName(a.decided_by) } : { authorText: a.author_text }) };
}
/** Для автора: статус, итог и основания — без голосов, имён кураторов и внутренних пояснений. */
function forAuthor(w) {
  const r = db.prepare('SELECT * FROM reviews WHERE work_id = ? ORDER BY id DESC LIMIT 1').get(w.id);
  const opt = authorOptions(w);
  if (!r) return { ...opt, review: null };
  const a = db.prepare('SELECT * FROM appeals WHERE review_id = ?').get(r.id);
  return { ...opt, review: { id: r.id, status: r.status === 'done' ? 'done' : 'open', createdAt: r.created_at, authorText: r.author_text, files: filesOut(w.id, parse(r.files)),
    outcome: r.outcome, reasons: parse(r.outcome_reasons, []), explanation: r.explanation, decidedAt: r.decided_at, appeal: a ? appealOut(a) : null } };
}
const openReview = (workId) => db.prepare("SELECT * FROM reviews WHERE work_id = ? AND status != 'done' ORDER BY id DESC LIMIT 1").get(workId);
const openAppeal = (workId) => db.prepare("SELECT * FROM appeals WHERE work_id = ? AND status = 'open'").get(workId);

/** Очередь кураторов: открытые пересмотры (в т. ч. ждущие администратора). */
function queue(scope) {
  const where = scope === false ? 'is_demo = 0' : scope === 'only' ? 'is_demo = 1' : '1=1';
  const sqlText = where === 'is_demo = 0' ? "SELECT * FROM reviews WHERE status != 'done' AND is_demo = 0 ORDER BY id"
    : where === 'is_demo = 1' ? "SELECT * FROM reviews WHERE status != 'done' AND is_demo = 1 ORDER BY id" : "SELECT * FROM reviews WHERE status != 'done' ORDER BY id";
  return db.prepare(sqlText).all();
}
function adminLists(scope, viewer) {
  const pick = (rows) => rows.filter((x) => (scope === false ? !x.is_demo : scope === 'only' ? !!x.is_demo : true));
  const s = settings();
  const reviewsOpen = pick(db.prepare("SELECT * FROM reviews WHERE status != 'done' ORDER BY id").all());
  const appealsOpen = pick(db.prepare("SELECT * FROM appeals WHERE status = 'open' ORDER BY id").all());
  const recent = pick(db.prepare("SELECT * FROM reviews WHERE status = 'done' ORDER BY decided_at DESC LIMIT 30").all());
  const curators = curatorCount(scope === 'only');
  return { settings: s, curators, warning: curators < s.threshold + 1,
    reviews: reviewsOpen.map((r) => reviewForStaff(r, viewer)), appeals: appealsOpen.map((a) => ({ ...appealOut(a, true), workId: a.work_id, review: reviewForStaff(db.prepare('SELECT * FROM reviews WHERE id = ?').get(a.review_id), viewer) })),
    recent: recent.map((r) => reviewForStaff(r, viewer)) };
}
/** Сколько ждёт администратора: пересмотры (все открытые, пока автоматическое завершение выключено) и обращения. */
function adminPending(scope) {
  const s = settings();
  const ok = (x) => (scope === false ? !x.is_demo : scope === 'only' ? !!x.is_demo : true);
  const rv = db.prepare("SELECT status, is_demo FROM reviews WHERE status != 'done'").all().filter(ok).filter((r) => r.status === 'admin' || !s.auto).length;
  const ap = db.prepare("SELECT is_demo FROM appeals WHERE status = 'open'").all().filter(ok).length;
  return rv + ap;
}

// ---------- удаление файлов окончательно отклонённых работ ----------
/**
 * Отклонённая работа хранит изображение, пока автор может попросить пересмотр или обратиться к администратору
 * (не дольше keepRejectedDays после отказа); после окончательного решения — удаляется (соглашение, раздел 2).
 */
function sweepRejected(now = Date.now()) {
  const s = settings();
  const limit = new Date(now - s.keepRejectedDays * 864e5).toISOString();
  const rows = db.prepare(`SELECT w.id FROM works w WHERE w.status = 'rejected'
      AND EXISTS (SELECT 1 FROM work_versions v WHERE v.work_id = w.id AND v.purged_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.work_id = w.id AND r.status != 'done')
      AND NOT EXISTS (SELECT 1 FROM appeals a WHERE a.work_id = w.id AND a.status = 'open')`).all();
  let n = 0;
  for (const { id } of rows) {
    const d = lastOutcome(id); if (!d || d.action !== 'reject') continue;
    const finalByAdmin = !!db.prepare('SELECT 1 FROM appeals WHERE result_decision_id = ?').get(d.id);
    const w = db.prepare('SELECT * FROM works WHERE id = ?').get(id);
    const nothingLeft = !authorOptions(w).canRequest && !authorOptions(w).canAppeal;
    if (finalByAdmin || nothingLeft || d.created_at < limit) { require('./collection').purgeWorkFiles(id); n++; }
  }
  return n;
}

module.exports = { settings, setSettings, voters, curatorCount, addFile, ownFiles, attach, filesOut, fileOfWork, cleanDetails, detailsOut,
  authorOptions, request, vote, note, adminFinish, appeal, appealDecide, reviewForStaff, forAuthor, openReview, openAppeal, queue, adminLists, adminPending, sweepRejected, majority };
