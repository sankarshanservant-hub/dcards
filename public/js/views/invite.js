// Приглашение стать куратором (11.12.2026): ссылка из письма /invite/curator#t=<токен>. Токен — после «#» (не уходит в журналы
// сервера); на время входа он хранится в sessionStorage этой вкладки. Принять можно только аккаунтом с тем адресом, на который
// пришло письмо; роль куратора добавляется к остальным ролям.
import { esc, tt, u, api, errorText } from '../util.js';
import { session, loading, refreshSession } from '../ui.js';

const KEY = 'dc_curator_invite';
const ss = { get() { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } }, set(v) { try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY); } catch { /* приватный режим */ } } };

export async function inviteCurator(ctx) {
  const m = /^#t=([A-Za-z0-9_-]{32,64})$/.exec(location.hash);
  if (m) { ss.set(m[1]); history.replaceState(history.state, '', location.pathname + location.search); }
  const token = ss.get();
  const page = (inner) => { ctx.main.innerHTML = `<div class="wrap page narrow"><div class="card-ui stack"><h1 style="margin:0">${esc(tt('Приглашение стать куратором', 'Invitation to become a curator'))}</h1>${inner}</div></div>`; };
  const fail = (x) => page(`<p style="margin:0">${esc(errorText(x))}</p><div><a class="btn light" href="${u('/')}">${esc(tt('На главную', 'Home'))}</a></div>`);
  if (!token) return fail({ code: 'invite_invalid' });
  loading(ctx.main);
  let info;
  try { info = await api('/api/curator-invite/info', { method: 'POST', body: { token } }); } catch (x) { if (ctx.alive()) { ss.set(''); fail(x); } return; }
  if (!ctx.alive()) return;
  if (info.status === 'expired') { ss.set(''); return fail({ code: 'invite_expired' }); }
  const toCabinet = `<div><a class="btn yellow" href="${u('/curator')}">${esc(tt('Открыть кабинет куратора', 'Open the curator space'))}</a></div>`;
  if (info.status === 'accepted' && session.user && session.user.roles.includes('curator')) { ss.set(''); return page(`<p style="margin:0">${esc(tt('Приглашение уже принято.', 'The invitation has already been accepted.'))}</p>${toCabinet}`); }
  const intro = `<p style="margin:0">${esc(tt('Кураторы рассматривают работы авторов и решают, какие из них войдут в коллекцию Dialogue Cards.', 'Curators review authors’ works and decide which of them join the Dialogue Cards collection.'))}</p>
    <p class="small muted" style="margin:0">${esc(tt(`Приглашение выслано на адрес ${info.email}. Принять его можно, войдя с этим адресом.`, `The invitation was sent to ${info.email}. You can accept it by signing in with this address.`))}</p>`;
  if (!session.user) {
    return page(`${intro}<div><a class="btn yellow" href="${u('/login?next=' + encodeURIComponent('/invite/curator'))}">${esc(tt('Войти и принять приглашение', 'Sign in and accept'))}</a></div>`);
  }
  page(`${intro}<p class="small" style="margin:0">${esc(tt(`Вы вошли как ${session.user.email || session.user.publicName}.`, `You are signed in as ${session.user.email || session.user.publicName}.`))}</p>
    <div><button class="btn yellow" type="button" id="inv-ok">${esc(tt('Принять приглашение', 'Accept the invitation'))}</button></div><p class="small warn" id="inv-err" role="alert" style="margin:0"></p>`);
  ctx.main.querySelector('#inv-ok').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      await api('/api/curator-invite/accept', { method: 'POST', body: { token } });
      ss.set(''); await refreshSession(); if (!ctx.alive()) return;
      page(`<p style="margin:0">${esc(tt('Готово: теперь вы куратор. В меню появился «Кабинет куратора».', 'Done: you are now a curator. “Curator space” has appeared in the menu.'))}</p>${toCabinet}`);
    } catch (x) {
      b.disabled = false; const er = ctx.main.querySelector('#inv-err'); if (er) er.textContent = errorText(x);
      if (x.code !== 'invite_wrong_account') { ss.set(''); b.remove(); }
    }
  });
}
