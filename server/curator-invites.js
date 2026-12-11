'use strict';
// Приглашение кураторов по email (11.12.2026). Администратор вводит адрес — приходит письмо со ссылкой «Принять приглашение».
// Принять можно только аккаунтом с тем же email (вход кодом на этот адрес: новый человек так и регистрируется). Роль куратора
// добавляется к уже имеющимся. В базе — только хэш токена; токен одноразовый, со сроком; повторная отправка выдаёт новый
// токен (старая ссылка перестаёт действовать), отмена делает приглашение недействительным.
const crypto = require('node:crypto');
const db = require('./db');
const auth = require('./auth');
const mail = require('./mail');

db.exec(`CREATE TABLE IF NOT EXISTS curator_invites (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',       -- pending | accepted | cancelled
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  sent_at TEXT, send_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  accepted_user_id INTEGER, accepted_at TEXT, cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS curator_invites_email ON curator_invites(email);`);

const TTL_MS = 14 * 24 * 3600 * 1000;
const now = () => new Date().toISOString();
const sha = (t) => crypto.createHash('sha256').update('curator-invite:' + t).digest('hex');
const TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

/** Звёздочки в адресе для страницы приглашения: «a***@example.org». */
function mask(email) {
  const [name, dom] = String(email).split('@');
  return `${name.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(6, name.length - 1)))}@${dom}`;
}

function letter(email, link, lang) {
  const days = Math.round(TTL_MS / 86400000);
  if (lang === 'en') {
    return {
      subject: 'Invitation to become a Dialogue Cards curator',
      body: `You are invited to become a curator of Dialogue Cards: to review authors' works and decide which of them join the collection.\n\nAccept the invitation: ${link}\n\nSign in or register with this address — ${email}. The invitation is valid for ${days} days. If you did not expect it, just ignore this email.`,
      button: 'Accept the invitation',
    };
  }
  return {
    subject: 'Приглашение стать куратором Dialogue Cards',
    body: `Вас приглашают стать куратором Dialogue Cards: рассматривать работы авторов и решать, какие из них войдут в коллекцию.\n\nПринять приглашение: ${link}\n\nВойдите или зарегистрируйтесь с этим адресом — ${email}. Приглашение действует ${days} дней. Если вы его не ждали, просто не отвечайте на это письмо.`,
    button: 'Принять приглашение',
  };
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function html(l, link) {
  const text = esc(l.body).replace(esc(link), `<a href="${esc(link)}">${esc(link)}</a>`).replace(/\n/g, '<br>');
  return `<div style="font:16px/1.5 sans-serif;color:#111">${text}<p style="margin:24px 0"><a href="${esc(link)}" style="display:inline-block;background:#f6c23c;color:#0c122a;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:600">${esc(l.button)}</a></p></div>`;
}

/** Новый токен для приглашения и письмо. linkFor(token) — полная ссылка от адреса входа администратора. */
async function sendFor(row, linkFor, lang) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('UPDATE curator_invites SET token_hash = ?, sent_at = ?, send_count = send_count + 1, expires_at = ? WHERE id = ?')
    .run(sha(token), now(), new Date(Date.now() + TTL_MS).toISOString(), row.id);
  const link = linkFor(token);
  const l = letter(row.email, link, lang);
  const r = await mail.send(row.email, l.subject, l.body, html(l, link));
  return { sent: !!r.sent, demo: !!r.demo, failed: !!r.failed, demoLink: r.demo ? link : undefined };
}

/** Пригласить (или выслать заново ожидающее приглашение на этот адрес). */
async function invite(email, admin, linkFor, lang) {
  const e = String(email || '').trim().toLowerCase();
  if (!auth.EMAIL_RE.test(e)) return { error: 'bad_email' };
  const u = db.prepare('SELECT id FROM users WHERE email = ? AND is_demo = 0').get(e);
  if (u && auth.rolesOf(u.id).includes('curator')) return { error: 'already_curator' };
  let row = db.prepare("SELECT * FROM curator_invites WHERE email = ? AND status = 'pending'").get(e);
  if (!row) {
    const info = db.prepare('INSERT INTO curator_invites (email, token_hash, created_by, expires_at) VALUES (?, ?, ?, ?)')
      .run(e, 'new:' + crypto.randomBytes(16).toString('hex'), admin.id, now());
    row = db.prepare('SELECT * FROM curator_invites WHERE id = ?').get(info.lastInsertRowid);
  }
  return { ok: true, id: row.id, ...(await sendFor(row, linkFor, lang)) };
}
async function resend(id, linkFor, lang) {
  const row = db.prepare("SELECT * FROM curator_invites WHERE id = ? AND status = 'pending'").get(Number(id));
  if (!row) return { error: 'not_found' };
  return { ok: true, id: row.id, ...(await sendFor(row, linkFor, lang)) };
}
function cancel(id) {
  const r = db.prepare("UPDATE curator_invites SET status = 'cancelled', cancelled_at = ? WHERE id = ? AND status = 'pending'").run(now(), Number(id));
  return r.changes ? { ok: true } : { error: 'not_found' };
}

const byToken = (token) => (typeof token === 'string' && TOKEN_RE.test(token)
  ? db.prepare('SELECT * FROM curator_invites WHERE token_hash = ?').get(sha(token)) : null);
const stateOf = (row) => (row.status === 'pending' && row.expires_at < now() ? 'expired' : row.status);

/** Что показать на странице приглашения: адрес звёздочками и состояние. Без токена — «нет такого». */
function info(token) {
  const row = byToken(token);
  if (!row || row.status === 'cancelled') return { error: 'invite_invalid' };
  return { email: mask(row.email), status: stateOf(row) };
}

/** Принять: тот же email у вошедшего, приглашение действует. Роль добавляется к имеющимся. */
const accept = db.transaction((token, user) => {
  const row = byToken(token);
  if (!row || row.status === 'cancelled') return { error: 'invite_invalid' };
  if (row.status === 'accepted') return row.accepted_user_id === user.id ? { ok: true, already: true } : { error: 'invite_invalid' };
  if (stateOf(row) === 'expired') return { error: 'invite_expired' };
  if (user.is_demo || !user.email || String(user.email).toLowerCase() !== row.email) return { error: 'invite_wrong_account', email: mask(row.email) };
  auth.grant(user.id, 'curator', row.created_by || null);
  db.prepare("UPDATE curator_invites SET status = 'accepted', accepted_user_id = ?, accepted_at = ? WHERE id = ? AND status = 'pending'").run(user.id, now(), row.id);
  return { ok: true };
});

/** Для администратора: приглашения и действующие кураторы (без демо-аккаунтов). */
function list() {
  const invites = db.prepare('SELECT * FROM curator_invites ORDER BY id DESC LIMIT 200').all().map((r) => ({
    id: r.id, email: r.email, status: stateOf(r), createdAt: r.created_at, sentAt: r.sent_at, sendCount: r.send_count, expiresAt: r.expires_at,
    acceptedAt: r.accepted_at, cancelledAt: r.cancelled_at,
  }));
  const curators = db.prepare(`SELECT u.id, u.name, u.public_name, u.email FROM users u JOIN user_roles r ON r.user_id = u.id
    WHERE r.role = 'curator' AND u.is_demo = 0 ORDER BY COALESCE(NULLIF(u.public_name, ''), u.name)`).all()
    .map((u) => ({ id: u.id, name: u.public_name || u.name, email: u.email }));
  return { invites, curators };
}

module.exports = { invite, resend, cancel, info, accept, list, mask, TTL_MS };
