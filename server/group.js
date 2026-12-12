// Игры компанией без фасилитатора: любой открывает «комнату», друзья заходят по QR/коду и играют на своих телефонах.
// Форматы: one — одна карта на всех; own — каждому своя карта; guess — угадай, кто выбрал; friend — карта для друга;
// story — история по кругу; question — вопрос от карты. Управляет тот, кто открыл комнату (ведущий).
const crypto = require('crypto');
const { EventEmitter } = require('events');
const db = require('./db');
const { publicCard } = require('./cards');
const live = require('./live'); // знаки пар — те же, что во встрече по телефонам
const talk = require('./talk'); // единый счётчик «Выбрали для разговора»
const stats = require('./stats'); // журнал действий без своей даты (начало и завершение игры)

db.exec(`
CREATE TABLE IF NOT EXISTS group_rooms (
  id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, format TEXT NOT NULL, host_device TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'lobby', step INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL DEFAULT '{}', is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS group_members (
  id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL REFERENCES group_rooms(id), device_id TEXT NOT NULL, name TEXT NOT NULL,
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), left_at TEXT, UNIQUE (room_id, device_id)
);
CREATE TABLE IF NOT EXISTS group_picks (
  room_id INTEGER NOT NULL, step INTEGER NOT NULL, member_id INTEGER NOT NULL, code TEXT, target_id INTEGER, text TEXT,
  PRIMARY KEY (room_id, step, member_id)
);`);

const FORMATS = ['one', 'own', 'guess', 'friend', 'story', 'question', 'pairs', 'see', 'whose', 'chain', 'gift', 'bridge', 'eagle'];
const MAX = 20;
const TTL = 12 * 3600e3;
const bus = new EventEmitter(); bus.setMaxListeners(0);
const versions = new Map();
const touch = (id) => { const v = (versions.get(id) || 0) + 1; versions.set(id, v); bus.emit('g' + id, v); };
const version = (id) => versions.get(id) || 0;
const now = () => new Date().toISOString();
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** Перестановка без совпадений: каждый получает не себя (для «карты для друга» и «вопроса от карты»). */
function derange(ids) {
  if (ids.length < 2) return new Map();
  const a = shuffle([...ids]);
  const m = new Map(); a.forEach((id, i) => m.set(id, a[(i + 1) % a.length]));
  return m;
}

const R = {
  byCode: db.prepare('SELECT * FROM group_rooms WHERE code = ?'),
  members: db.prepare('SELECT * FROM group_members WHERE room_id = ? AND left_at IS NULL ORDER BY id'),
  member: db.prepare('SELECT * FROM group_members WHERE room_id = ? AND device_id = ?'),
  picks: db.prepare('SELECT * FROM group_picks WHERE room_id = ? AND step = ?'),
};
const dataOf = (r) => { try { return JSON.parse(r.data || '{}'); } catch { return {}; } };
function save(r, patch) {
  const d = { ...dataOf(r), ...patch };
  db.prepare('UPDATE group_rooms SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(d), now(), r.id);
  return d;
}
function setRoom(r, fields) {
  const keys = Object.keys(fields);
  // «Статистика»: игра компанией началась — комната впервые вышла из ожидания (один раз на комнату).
  if (r.status === 'lobby' && fields.status && fields.status !== 'lobby' && fields.status !== 'ended') stats.event('group_start', { ref: r.id, demo: !!r.is_demo });
  db.prepare(`UPDATE group_rooms SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = @u WHERE id = @id`).run({ ...fields, u: now(), id: r.id });
}

/** Карты для игры: вся галерея или своя подборка ведущего (r.data.pool — коды); демо-карты — только в демо-просмотре. */
function pool(showDemo, r = null) {
  const all = db.prepare("SELECT * FROM cards WHERE status = 'published' ORDER BY id DESC").all().filter((c) => !c.is_demo || showDemo);
  const codes = r && dataOf(r).pool;
  if (Array.isArray(codes) && codes.length) { const set = new Set(codes); const mine = all.filter((c) => set.has(c.code)); if (mine.length) return mine; }
  return all;
}
function randomCard(showDemo, avoid = [], r = null) {
  const all = pool(showDemo, r); if (!all.length) return null;
  const fresh = all.filter((c) => !avoid.includes(c.code));
  const from = fresh.length ? fresh : all;
  return from[Math.floor(Math.random() * from.length)].code;
}

/** Выбор для разговора в месте игры (единый счётчик). Ключ — комната, раунд и место: повтор не добавляет, замена заменяет. */
function count(r, key, code, memberId = null) {
  talk.record(`g:${r.id}:${key}`, code, { source: `group:${r.format}`, demo: !!r.is_demo });
}
const cardOutTop = (c) => { if (!c) return null; const k = db.prepare('SELECT * FROM cards WHERE code = ?').get(c); return k ? publicCard(k) : null; };
// онлайн-игры (на расстоянии) — отдельный модуль с тем же устройством комнаты
const online = require('./online')({ db, R, dataOf, save, setRoom, pool, randomCard, cardOut: cardOutTop, publicCard, count, shuffle, derange });

function create({ format, deviceId, name, showDemo, codes, from }) {
  if (!FORMATS.includes(format)) return { error: 'group_bad_format' };
  if (from) { const again = recentOffer(from, deviceId, format); if (again) return { ok: true, code: again, repeated: true }; }
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (!n) return { error: 'live_name_required' };
  let code; do { code = crypto.randomBytes(4).toString('base64').replace(/[^a-zA-Z0-9]/g, '').slice(0, 5).toUpperCase(); } while (code.length < 5 || R.byCode.get(code));
  const poolCodes = Array.isArray(codes) ? [...new Set(codes.map(String))].slice(0, 40) : null;
  if (poolCodes && poolCodes.length && poolCodes.filter((c) => db.prepare("SELECT 1 FROM cards WHERE code = ? AND status = 'published'").get(c)).length < 2) return { error: 'collection_too_small' };
  const info = db.prepare('INSERT INTO group_rooms (code, format, host_device, is_demo, data) VALUES (?, ?, ?, ?, ?)').run(code, format, deviceId, showDemo ? 1 : 0, JSON.stringify(poolCodes && poolCodes.length ? { pool: poolCodes } : {}));
  db.prepare('INSERT INTO group_members (room_id, device_id, name) VALUES (?, ?, ?)').run(Number(info.lastInsertRowid), deviceId, n);
  // «Продолжить этой компанией» (22.11.2026): предложение участникам прежней комнаты — каждый сам решает, присоединиться ли
  if (from) { const o = offer(from, deviceId, code, format, n); if (o.error) return { ok: true, code, offerError: o.error }; return { ok: true, code, offered: o.count, fromId: o.id }; }
  return { ok: true, code };
}
function offer(fromCode, deviceId, code, format, byName) {
  const old = R.byCode.get(String(fromCode || '').toUpperCase()); if (!old) return { error: 'group_offer_unavailable' };
  const me = R.member.get(old.id, deviceId); if (!me || me.left_at) return { error: 'group_offer_unavailable' };
  const count = R.members.all(old.id).filter((m) => m.id !== me.id).length;
  if (!count) return { error: 'group_offer_nobody' };
  save(old, { next: { code, format, by: me.id, byName, at: now() } });
  return { ok: true, count, id: old.id };
}
/** Повторное нажатие «Предложить участникам» в ту же игру сразу после первого — та же новая комната. */
function recentOffer(fromCode, deviceId, format) {
  const old = R.byCode.get(String(fromCode || '').toUpperCase()); if (!old) return null;
  const me = R.member.get(old.id, deviceId); const nx = dataOf(old).next;
  if (!me || !nx || nx.by !== me.id || nx.format !== format || Date.now() - Date.parse(nx.at) > 60e3) return null;
  const r = R.byCode.get(nx.code); return r && r.status !== 'ended' ? nx.code : null;
}
function room(code) {
  const r = R.byCode.get(String(code || '').toUpperCase());
  if (!r) return null;
  if (r.status !== 'ended' && Date.now() - Date.parse(r.updated_at) > TTL) { setRoom(r, { status: 'ended' }); return R.byCode.get(r.code); }
  return r;
}
function join(code, deviceId, name) {
  const r = room(code); if (!r || r.status === 'ended') return { error: 'group_not_found' };
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40); if (!n) return { error: 'live_name_required' };
  const m = R.member.get(r.id, deviceId);
  if (m) db.prepare('UPDATE group_members SET name = ?, left_at = NULL WHERE id = ?').run(n, m.id);
  else { if (R.members.all(r.id).length >= MAX) return { error: 'live_full' }; db.prepare('INSERT INTO group_members (room_id, device_id, name) VALUES (?, ?, ?)').run(r.id, deviceId, n); }
  return { ok: true, id: r.id };
}
function leave(code, deviceId) {
  const r = room(code); if (!r) return { ok: true };
  const m = R.member.get(r.id, deviceId); if (m) db.prepare('UPDATE group_members SET left_at = ? WHERE id = ?').run(now(), m.id);
  if (online.ONLINE.includes(r.format) && r.status === 'play') online.advance(r); // ушёл последний, кого ждали, — игра идёт дальше
  return { ok: true, id: r.id };
}

// ---------- ход игры ----------
/** Новый круг (для форматов с выбором): все снова выбирают / пишут. */
function newRound(r, showDemo) {
  const step = r.step + 1;
  const members = R.members.all(r.id);
  const patch = { phase: 'pick', order: [], index: 0, revealed: false, spot: null };
  if (r.format === 'guess' && members.length < 3) return { error: 'group_need_three' }; // 07.12.2026: от трёх человек
  if (r.format === 'friend') {
    if (members.length < 2) return { error: 'live_too_few' };
    const m = derange(members.map((x) => x.id));
    for (const x of members) db.prepare('INSERT OR REPLACE INTO group_picks (room_id, step, member_id, target_id) VALUES (?, ?, ?, ?)').run(r.id, step, x.id, m.get(x.id));
  }
  if (r.format === 'question') { patch.card = randomCard(showDemo, dataOf(r).seen || [], r); patch.seen = [...(dataOf(r).seen || []), patch.card].slice(-30); patch.phase = 'write'; }
  setRoom(r, { status: 'play', step }); save(R.byCode.get(r.code), patch);
  return { ok: true };
}

// ---------- «Разговор в парах»: та же механика, что во встрече фасилитатора, но ведёт один из компании ----------
// Держатели выбирают карты (одну карту могут выбрать двое), собеседники — из выбранных; занятая карта недоступна.
// Нечётная компания: фасилитатора нет, поэтому один собеседник — третьим в паре. Во втором раунде роли меняются.
function pairsRound(r) {
  const d = dataOf(r);
  const members = R.members.all(r.id);
  if (members.length < 2) return { error: 'live_too_few' };
  const prev = d.roles || {};
  const wasL = shuffle(members.filter((m) => prev[m.id] === 'listener'));
  const fresh = shuffle(members.filter((m) => !prev[m.id]));
  const wasH = shuffle(members.filter((m) => prev[m.id] === 'holder'));
  const order = [...wasL, ...fresh, ...wasH];
  const nh = Math.floor(members.length / 2);
  const roles = {}; order.forEach((m, i) => { roles[m.id] = i < nh ? 'holder' : 'listener'; });
  setRoom(r, { status: 'play', step: r.step + 1 });
  save(R.byCode.get(r.code), { phase: 'holders', roles, slots: [], talkEndsAt: null, recallAt: null, minutes: d.minutes || 15 });
  return { ok: true, id: r.id };
}
const placed = (slots) => slots.reduce((n, x) => n + x.listeners.length, 0);
function pairsCheck(r) {
  const d = dataOf(r);
  const ids = R.members.all(r.id).map((m) => m.id);
  const holders = ids.filter((id) => d.roles[id] === 'holder');
  const listeners = ids.filter((id) => d.roles[id] === 'listener');
  if (d.phase === 'holders' && holders.every((id) => d.slots.some((x) => x.holder === id))) save(r, { phase: 'listeners' });
  else if (d.phase === 'listeners' && listeners.every((id) => d.slots.some((x) => x.listeners.includes(id)))) save(r, { phase: 'pairs' });
}
function pairsAct(r, me, host, action, body) {
  const d = dataOf(r);
  const hostOnly = !host ? { error: 'group_host_only' } : null;
  const ids = R.members.all(r.id).map((m) => m.id);
  switch (action) {
    case 'start': case 'again': return hostOnly || pairsRound(r);
    case 'pick': {
      if (d.phase !== 'holders' || d.roles[me.id] !== 'holder') return { error: 'live_not_holder' };
      const card = db.prepare("SELECT code FROM cards WHERE code = ? AND status = 'published'").get(String(body.code || ''));
      if (!card) return { error: 'not_found' };
      const slots = d.slots || [];
      const mine = slots.find((x) => x.holder === me.id);
      if (mine) mine.code = card.code;
      else slots.push({ id: slots.length + 1, holder: me.id, code: card.code, sign: live.pickSign(slots.map((x) => x.sign)), listeners: [] });
      save(r, { slots }); pairsCheck(R.byCode.get(r.code));
      // одна подтверждённая карта на место выбора пары; другая карта на том же месте заменяет прежнюю
      count(r, `${r.step}:slot:${(mine || slots[slots.length - 1]).id}`, card.code);
      return { ok: true, id: r.id };
    }
    case 'partner': {
      if (d.phase !== 'listeners' || d.roles[me.id] !== 'listener') return { error: 'live_not_listener' };
      const slots = d.slots;
      if (slots.some((x) => x.listeners.includes(me.id))) return { error: 'live_already_paired' };
      const slot = slots.find((x) => x.id === Number(body.slotId)); if (!slot) return { error: 'not_found' };
      const allTaken = slots.every((x) => x.listeners.length);
      if (!slot.listeners.length || (allTaken && slot.listeners.length < 2)) slot.listeners.push(me.id);
      else return { error: 'live_taken' };
      save(r, { slots }); pairsCheck(R.byCode.get(r.code));
      return { ok: true, id: r.id };
    }
    case 'advance': {
      if (hostOnly) return hostOnly;
      if (d.phase === 'holders') {
        if (!d.slots.length) return { error: 'live_no_cards' };
        const roles = { ...d.roles };
        for (const id of ids) if (roles[id] === 'holder' && !d.slots.some((x) => x.holder === id)) roles[id] = 'listener';
        save(r, { roles, phase: 'listeners' }); return { ok: true, id: r.id };
      }
      if (d.phase === 'listeners') {
        const slots = d.slots;
        for (const id of shuffle(ids.filter((x) => d.roles[x] === 'listener' && !slots.some((y) => y.listeners.includes(x))))) {
          const free = slots.find((x) => !x.listeners.length) || slots.slice().sort((a, b) => a.listeners.length - b.listeners.length)[0];
          free.listeners.push(id);
        }
        save(r, { slots, phase: 'pairs' }); return { ok: true, id: r.id };
      }
      return { error: 'live_bad_state' };
    }
    case 'talk': {
      if (hostOnly) return hostOnly;
      if (!['pairs', 'listeners'].includes(d.phase)) return { error: 'live_bad_state' };
      const m = Math.min(90, Math.max(1, Math.round(Number(body.minutes) || d.minutes || 15)));
      save(r, { phase: 'talk', minutes: m, talkEndsAt: new Date(Date.now() + m * 60000).toISOString() }); return { ok: true, id: r.id };
    }
    case 'add_time': {
      if (hostOnly) return hostOnly;
      if (d.phase !== 'talk') return { error: 'live_bad_state' };
      save(r, { talkEndsAt: new Date(Math.max(Date.parse(d.talkEndsAt), Date.now()) + 5 * 60000).toISOString() }); return { ok: true, id: r.id };
    }
    case 'end_round': { if (hostOnly) return hostOnly; save(r, { phase: 'break', talkEndsAt: now() }); return { ok: true, id: r.id }; }
    case 'recall': { if (hostOnly) return hostOnly; save(r, { recallAt: now() }); return { ok: true, id: r.id }; }
    default: return { error: 'live_bad_state' };
  }
}
function pairsState(r, me, out) {
  let d = dataOf(r);
  if (d.phase === 'talk' && d.talkEndsAt && d.talkEndsAt <= now()) { d = save(r, { phase: 'break' }); touch(r.id); }
  const name = (id) => (db.prepare('SELECT name FROM group_members WHERE id = ?').get(id) || {}).name || '—';
  const card = (c) => { const k = c && db.prepare('SELECT * FROM cards WHERE code = ?').get(c); return k ? publicCard(k) : null; };
  const slots = d.slots || [];
  Object.assign(out, { phase: d.phase, talkEndsAt: d.talkEndsAt, recallAt: d.recallAt, minutes: d.minutes || 15,
    progress: { holders: Object.values(d.roles || {}).filter((x) => x === 'holder').length, holdersDone: slots.length,
      listeners: Object.values(d.roles || {}).filter((x) => x === 'listener').length, listenersDone: placed(slots) } });
  if (!me) return out;
  const role = (d.roles || {})[me.id] || null;
  const mine = slots.find((x) => x.holder === me.id || x.listeners.includes(me.id)) || null;
  out.role = role; out.myCard = mine ? card(mine.code) : null;
  if (d.phase === 'listeners' && role === 'listener') {
    const allTaken = slots.every((x) => x.listeners.length);
    const extra = out.progress.listeners > slots.length;
    out.slots = slots.map((x) => ({ id: x.id, card: card(x.code), taken: allTaken && extra ? x.listeners.length >= 2 : x.listeners.length > 0 }));
  }
  if (mine && ['pairs', 'talk', 'break'].includes(d.phase)) {
    const all = [mine.holder, ...mine.listeners].filter((id) => id !== me.id);
    out.pair = { sign: live.signOut(mine.sign, slots.indexOf(mine) + 1), partners: all.map(name) };
  }
  if (role === 'holder' && d.phase === 'holders') out.gallery = pool(r.is_demo, r).map((k) => publicCard(k));
  return out;
}

function act(code, deviceId, action, body = {}, showDemo = false) {
  const r = room(code); if (!r || r.status === 'ended') return { error: 'group_not_found' };
  const me = R.member.get(r.id, deviceId); if (!me || me.left_at) return { error: 'group_not_member' };
  const host = r.host_device === deviceId;
  const d = dataOf(r);
  const hostOnly = () => (host ? null : { error: 'group_host_only' });
  if (r.format === 'pairs' && action !== 'end') return pairsAct(r, me, host, action, body);
  if (online.ONLINE.includes(r.format) && action !== 'end') return online.act(r, me, host, action, body, showDemo);
  switch (action) {
    case 'start': {
      if (hostOnly()) return hostOnly();
      if (r.format === 'one') { const c = randomCard(showDemo, [], r); setRoom(r, { status: 'play', step: 1 }); save(R.byCode.get(r.code), { card: c, seen: [c], oneAt: Date.now(), oneKey: 1 }); count(r, 'one:1', c); return { ok: true, id: r.id }; }
      if (r.format === 'story') { const c = randomCard(showDemo, [], r); setRoom(r, { status: 'play', step: 1 }); save(R.byCode.get(r.code), { cards: [c] }); return { ok: true, id: r.id }; }
      const x = newRound(r, showDemo); return x.error ? x : { ok: true, id: r.id };
    }
    case 'next_card': { // «Одна карта на всех» и «История по кругу»: новая случайная карта
      if (hostOnly()) return hostOnly();
      if (r.format === 'one') {
        // «Другая карта» сразу после показа — замена в том же раунде; позже — новый раунд разговора со своим выбором
        const c = randomCard(showDemo, d.seen || [], r);
        const sameRound = d.oneAt && Date.now() - d.oneAt < 90e3;
        const key = sameRound ? d.oneKey || r.step : r.step + 1;
        save(r, { card: c, seen: [...(d.seen || []), c].slice(-30), oneAt: sameRound ? d.oneAt : Date.now(), oneKey: key });
        setRoom(R.byCode.get(r.code), { step: r.step + 1 }); count(r, `one:${key}`, c);
      }
      else if (r.format === 'story') { const c = randomCard(showDemo, d.cards || [], r); save(r, { cards: [...(d.cards || []), c].slice(0, 12) }); }
      else return { error: 'live_bad_state' };
      return { ok: true, id: r.id };
    }
    case 'pick': { // выбрать карту (own, guess, friend)
      if (!['own', 'guess', 'friend'].includes(r.format) || d.phase !== 'pick') return { error: 'live_bad_state' };
      const card = db.prepare("SELECT code FROM cards WHERE code = ? AND status = 'published'").get(String(body.code || ''));
      if (!card) return { error: 'not_found' };
      // «Карта для друга»: адресаты раздаются в начале круга — вошедший позже играет со следующего круга (аудит 28.11)
      if (r.format === 'friend' && !players(r).includes(me.id)) return { error: 'group_next_round' };
      const ex = db.prepare('SELECT * FROM group_picks WHERE room_id = ? AND step = ? AND member_id = ?').get(r.id, r.step, me.id);
      if (ex) db.prepare('UPDATE group_picks SET code = ? WHERE room_id = ? AND step = ? AND member_id = ?').run(card.code, r.id, r.step, me.id);
      else db.prepare('INSERT INTO group_picks (room_id, step, member_id, code) VALUES (?, ?, ?, ?)').run(r.id, r.step, me.id, card.code);
      // карты открывает ведущий кнопкой «Все выбрали — открыть карты» — сами по себе они не открываются
      return { ok: true, id: r.id };
    }
    case 'write': { // «Вопрос от карты»: свой вопрос
      if (r.format !== 'question' || d.phase !== 'write') return { error: 'live_bad_state' };
      const t = String(body.text || '').trim().slice(0, 300); if (!t) return { error: 'question_required' };
      db.prepare('INSERT OR REPLACE INTO group_picks (room_id, step, member_id, text) VALUES (?, ?, ?, ?)').run(r.id, r.step, me.id, t);
      return { ok: true, id: r.id };
    }
    case 'reveal': { // ведущий: открыть всё (own/friend), раздать вопросы (question), открыть автора (guess)
      if (hostOnly()) return hostOnly();
      if (r.format === 'question' && d.phase === 'write') {
        const ps = R.picks.all(r.id, r.step).filter((p) => p.text);
        if (ps.length < 2) return { error: 'group_need_two' };
        const m = derange(ps.map((p) => p.member_id));
        save(r, { phase: 'deal', deal: Object.fromEntries([...m].map(([who, from]) => [who, from])) });
        return { ok: true, id: r.id };
      }
      if (r.format === 'guess' && d.phase === 'guess') { save(r, { revealed: true }); return { ok: true, id: r.id }; }
      if (d.phase === 'pick') {
        const picked = R.picks.all(r.id, r.step).filter((p) => p.code).map((p) => p.member_id);
        if (!picked.length) return { error: 'live_no_cards' };
        // открыть раньше, чем выбрали все, — только явно (body.force), когда кто-то не может выбрать
        if (!body.force && players(r).some((id) => !picked.includes(id))) return { error: 'group_not_all_picked' };
        if (r.format === 'friend' && picked.length < 2) return { error: 'live_too_few' };
        toShow(r); return { ok: true, id: r.id };
      }
      return { error: 'live_bad_state' };
    }
    case 'spot': { // «Каждому своя карта»: показать свою карту всем (крупно на всех экранах); одновременно — только одна
      if (r.format !== 'own' || d.phase !== 'show') return { error: 'live_bad_state' };
      if (body.on === false) { if (d.spot && d.spot !== me.id && !host) return { error: 'group_host_only' }; save(r, { spot: null }); return { ok: true, id: r.id }; }
      if (!R.picks.all(r.id, r.step).some((p) => p.member_id === me.id && p.code)) return { error: 'not_found' };
      if (d.spot && d.spot !== me.id && R.members.all(r.id).some((m) => m.id === d.spot)) return { error: 'group_spot_busy' };
      save(r, { spot: me.id }); return { ok: true, id: r.id };
    }
    case 'next': { // «Угадай»: следующая карта
      if (hostOnly()) return hostOnly();
      if (r.format !== 'guess' || d.phase !== 'guess') return { error: 'live_bad_state' };
      if (d.index + 1 >= d.order.length) save(r, { phase: 'done' }); else save(r, { index: d.index + 1, revealed: false });
      return { ok: true, id: r.id };
    }
    case 'again': { // новый круг
      if (hostOnly()) return hostOnly();
      if (r.format === 'story') { const c = randomCard(showDemo, [], r); save(r, { cards: [c] }); return { ok: true, id: r.id }; }
      const x = newRound(r, showDemo); return x.error ? x : { ok: true, id: r.id };
    }
    case 'end': { if (hostOnly()) return hostOnly(); if (r.status !== 'lobby') stats.event('group_end', { ref: r.id, demo: !!r.is_demo }); setRoom(r, { status: 'ended' }); return { ok: true, id: r.id }; }
    default: return { error: 'live_bad_state' };
  }
}
/** Кто участвует в текущем круге: в «Карте для друга» — те, кому раздали адресата; в остальных — все в комнате. */
function players(r) {
  const ids = R.members.all(r.id).map((m) => m.id);
  if (r.format !== 'friend') return ids;
  const withTarget = new Set(R.picks.all(r.id, r.step).filter((p) => p.target_id).map((p) => p.member_id));
  return ids.filter((id) => withTarget.has(id));
}
/** Ведущий открыл карты: показываем (own/friend) или начинаем угадывание (guess). */
function toShow(r) {
  const d = dataOf(r);
  // по одному выбору на подтверждённую и показанную карту каждого участника (для друга — при раскрытии)
  for (const p of R.picks.all(r.id, r.step).filter((x) => x.code)) count(r, `${r.step}:m:${p.member_id}`, p.code, p.member_id);
  if (r.format === 'guess') save(r, { phase: 'guess', order: shuffle(R.picks.all(r.id, r.step).filter((p) => p.code).map((p) => p.member_id)), index: 0, revealed: false });
  else save(r, { ...d, phase: 'show' });
}

/** Состояние для телефона участника. Чужой выбор до раскрытия не показывается. */
function state(code, deviceId, showDemo) {
  const r = room(code); if (!r) return null;
  const members = R.members.all(r.id);
  const me = R.member.get(r.id, deviceId);
  // не участник (открыл ссылку или подбирает код) видит только, что комната есть: без имён, карт и выборов
  if (!me || me.left_at) return { code: r.code, format: r.format, status: r.status, count: members.length, me: null };
  const d = dataOf(r);
  const cardOut = (c) => { if (!c) return null; const k = db.prepare('SELECT * FROM cards WHERE code = ?').get(c); return k ? publicCard(k) : null; };
  const name = (id) => (members.find((m) => m.id === id) || db.prepare('SELECT name FROM group_members WHERE id = ?').get(id) || {}).name || '—';
  const out = { code: r.code, format: r.format, status: r.status, step: r.step, version: version(r.id), id: r.id,
    host: r.host_device === deviceId, hostName: name((members.find((m) => m.device_id === r.host_device) || {}).id),
    members: members.map((m) => ({ id: m.id, name: m.name })), me: me && !me.left_at ? { id: me.id, name: me.name } : null, phase: d.phase || null };
  // предложение продолжить: видно прежним участникам (кроме предложившего), пока новая комната открыта
  const nx = d.next; const nr = nx && R.byCode.get(nx.code);
  if (nx && nr && nr.status !== 'ended' && me && !me.left_at && nx.by !== me.id) out.next = { code: nx.code, format: nx.format, byName: nx.byName, joined: !!R.member.get(nr.id, deviceId) };
  if (r.status !== 'play') return out;
  if (r.format === 'pairs') return pairsState(r, me && !me.left_at ? me : null, out);
  if (online.ONLINE.includes(r.format)) return online.state(r, me && !me.left_at ? me : null, out, showDemo);
  const picks = R.picks.all(r.id, r.step);
  const mine = me ? picks.find((p) => p.member_id === me.id) : null;
  if (r.format === 'one') out.card = cardOut(d.card);
  if (r.format === 'story') {
    out.cards = (d.cards || []).map(cardOut).filter(Boolean);
    // чей ход (аудит 28.11): рассказчик меняется с каждой новой картой — по кругу в порядке входа в комнату (ведущий первый)
    const n = Math.max(1, (d.cards || []).length);
    if (members.length) { const t = members[(n - 1) % members.length]; out.narrator = { id: t.id, name: t.name }; out.nextNarrator = members[n % members.length].name; }
  }
  if (['own', 'guess', 'friend'].includes(r.format)) {
    out.picked = picks.filter((p) => p.code).length;
    out.ready = picks.filter((p) => p.code).map((p) => p.member_id); // кто уже выбрал (без самих карт)
    out.players = players(r); // кого ждём в этом круге (опоздавший в «Карте для друга» — со следующего)
    if (me && !out.players.includes(me.id)) out.late = true;
    out.myCard = mine && mine.code ? cardOut(mine.code) : null;
    if (r.format === 'friend' && mine) out.target = name(mine.target_id);
    if (d.phase === 'pick') out.gallery = pool(showDemo || r.is_demo, r).map((k) => publicCard(k));
    if (d.phase === 'show') {
      out.shown = picks.filter((p) => p.code).map((p) => ({ id: p.member_id, name: name(p.member_id), for: r.format === 'friend' ? name(p.target_id) : null, card: cardOut(p.code) }));
      const sp = d.spot && out.shown.find((x) => x.id === d.spot);
      out.spot = sp && members.some((m) => m.id === d.spot) ? sp : null;
    }
    if (d.phase === 'guess' || d.phase === 'done') {
      out.total = d.order.length; out.index = d.index;
      const p = picks.find((x) => x.member_id === d.order[d.index]);
      if (p && d.phase === 'guess') { out.current = cardOut(p.code); out.revealed = !!d.revealed; if (d.revealed) out.author = name(p.member_id); }
      if (d.phase === 'done') out.shown = d.order.map((id) => { const x = picks.find((y) => y.member_id === id); return { name: name(id), card: cardOut(x.code) }; });
    }
  }
  if (r.format === 'question') {
    out.card = cardOut(d.card);
    out.written = picks.filter((p) => p.text).length;
    out.myText = mine ? mine.text : null;
    if (d.phase === 'deal' && me && d.deal && d.deal[me.id]) { const p = picks.find((x) => x.member_id === Number(d.deal[me.id])); out.question = p ? p.text : null; }
  }
  return out;
}

module.exports = { ONLINE: online.ONLINE, FORMATS, bus, touch, version, create, room, join, leave, act, state };
