// «?» — вопрос, идея или ошибка из приложения (public/vendor/hk-help/help.js). Сообщение уходит в общую сводку сообщений
// посетителей (тот же приём, что у кнопки «?» на сайтах миссии): сервер пересылает его в API сайта, по адресу из
// config.siteAuthUrl. На обоих входах кнопка одинаково нейтральная — сам адрес пересылки браузеру не виден.
// Ограничения: длина полей, не больше 5 сообщений за 10 минут с одного адреса и 120 в час всего.
const config = require('./config');

const KINDS = { bug: 'Ошибка', ux: 'Неудобно', idea: 'Идея', q: 'Вопрос' };
const hits = new Map(); // ключ → [метки времени]
function allow(key, limit, windowMs, now = Date.now()) {
  const a = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (a.length >= limit) { hits.set(key, a); return false; }
  a.push(now); hits.set(key, a);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k);
  return true;
}
const clip = (s, n) => String(s == null ? '' : s).replace(/\s+$/g, '').slice(0, n);

/**
 * b: { kind, text, contact, url } из браузера; who — имя вошедшего (или ''), ip — адрес клиента, origin — адрес входа.
 * send — для тестов (по умолчанию fetch к API сайта).
 */
async function submit(b, { who = '', ip = '', origin = '', ua = '' } = {}, send = defaultSend) {
  b = b || {};
  const text = clip(b.text, 3800).trim();
  if (!text) return { error: 'text_required' };
  if (!allow('ip:' + ip, 5, 10 * 60e3) || !allow('all', 120, 3600e3)) return { error: 'rate_limited', status: 429 };
  if (!config.siteAuthUrl) return { error: 'feedback_unavailable', status: 503 };
  const kind = KINDS[b.kind] || KINDS.bug;
  // адрес страницы — только своего входа (не произвольная ссылка из запроса)
  let url = String(b.url || '');
  try { const u = new URL(url); if (origin && u.origin !== origin) url = origin + '/'; } catch { url = origin ? origin + '/' : ''; }
  const body = {
    action: 'bug_report', siteOrigin: origin,
    text: `[${kind} · приложение «Dialogue Cards»] ${text}`,
    contact: clip(b.contact, 300), url: url.slice(0, 500), name: clip(who, 200) || 'гость', ua: clip(ua, 300),
  };
  let r;
  try { r = await send(body); } catch { return { error: 'feedback_unreachable', status: 502 }; }
  return r && r.ok ? { ok: true } : { error: (r && r.error) || 'feedback_failed', status: 502 };
}

async function defaultSend(body) {
  const res = await fetch(config.siteAuthUrl, {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
  });
  return res.json();
}

module.exports = { submit, _reset: () => hits.clear() };
