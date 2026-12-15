// Переходы по ролям (15.12.2026): одно правило для всех входов — главная, меню профиля, «Участвовать» (/start#join),
// «О проекте», финал встречи и др. Каждая роль проверяется отдельно: роль куратора не меняет путь к роли автора и наоборот.
// Ссылка рисуется с адресом по текущей сессии и с data-role-go; нажатие пересчитывает адрес в момент нажатия
// (app.js), а пока сессия ещё грузится — ждёт её, чтобы вошедшего не увести по гостевому пути.
import { session } from './ui.js';
import { u, esc, BASE } from './util.js';

// role — роль, дающая кабинет; member — кабинет; newcomer — знакомство/заявка (там же виден статус заявки, если она есть);
// inside — куда ведёт то же действие, если человек уже в кабинете (чтобы не «перейти» в ту же страницу)
export const ROLE_RULES = {
  illustrate: { role: 'artist', member: '/artist', newcomer: '/artist/about', inside: '/artist/submit' },
  host: { role: 'facilitator', member: '/facilitator', newcomer: '/facilitator/about', admin: true },
  curate: { role: 'curator', member: '/curator', newcomer: '/curator/apply', admin: true },
};

/**
 * Адрес действия для человека с ролями roles. here — текущий путь приложения (без BASE).
 * Роль автора выдаётся при первой отправленной работе — кабинет со статусами тогда уже есть (число опубликованных карт не важно).
 * Администратор и так видит кабинеты фасилитатора и куратора — подавать на них заявку ему не нужно; автором он становится, как все.
 */
export function rolePath(action, { roles = session.user ? session.user.roles : [], here = null } = {}) {
  const r = ROLE_RULES[action];
  if (!r) return '/';
  const member = roles.includes(r.role) || (r.admin && roles.includes('admin'));
  const to = member ? r.member : r.newcomer;
  if (here && r.inside && to.replace(/\/$/, '') === String(here).replace(/\/$/, '')) return r.inside;
  return to;
}
const appHere = () => location.pathname.slice(BASE.length) || '/';
/** Атрибуты ссылки действия: href по текущей сессии и data-role-go для пересчёта при нажатии. */
export const roleLink = (action) => `href="${esc(u(rolePath(action, { here: appHere() })))}" data-role-go="${esc(action)}"`;

/** Сессия загружена (или не загрузилась вовсе — тогда ведём по тому, что известно). */
export const sessionKnown = () => !!session.loaded;
export { appHere };
