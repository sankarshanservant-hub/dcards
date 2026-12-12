// Вход по email без пароля (код в письме), вход владельца по паролю, демо-роли; профиль.
import { lang } from '../i18n.js';
import { esc, tt, u, api, errorText, actNote } from '../util.js';
import { session, refreshSession, rolesText, needLogin, stepsBar, ic, siteSession, siteProfileName, loginWithSite, skipSiteAutoLogin } from '../ui.js';
import { loadSubmit } from '../submit-state.js';

const DEMO_ROLES = [['guest', 'Участник', 'Participant', 'Галерея и встречи', 'Gallery and meetings'], ['facilitator', 'Фасилитатор', 'Facilitator', 'Подборка, QR, встречи', 'Selection, QR, meetings'], ['artist', 'Автор', 'Author', 'Работы и возвраты', 'Works and returns'], ['curator', 'Куратор', 'Curator', 'Работы на рассмотрении', 'Works under review'], ['admin', 'Администратор', 'Admin', 'Люди, заявки, встречи', 'People, applications, meetings']];
const demoBtn = ([k, ru, en, dru, den], i) => `<button class="btn ${i === 0 ? 'yellow' : 'light'}" type="button" data-demo="${k}"><b>${esc(tt(ru, en))}</b><span class="small">${esc(tt(dru, den))}</span></button>`;

/** Отдельный экран выбора демо-ролей (все роли, включая тестовую кнопку администратора). */
export function demoRoles(ctx) {
  if (!session.config.demoMode) { ctx.main.innerHTML = `<div class="wrap page narrow"><p class="empty">${esc(tt('Демо-режим выключен.', 'Demo mode is off.'))}</p></div>`; return; }
  ctx.main.innerHTML = `<div class="wrap page narrow stack"><p class="eyebrow">${esc(tt('Демо', 'Demo'))}</p><h1>${esc(tt('Демо-роли', 'Demo roles'))}</h1>
    <p class="muted">${esc(tt('Тестовый вход для показа путей. Роли проверяются на сервере; демо-данные хранятся отдельно от настоящих. В рабочей версии администратор входит через обычный вход.', 'Test sign-in to walk through each path. Roles are checked on the server; demo data is kept apart from real data. In the live version the administrator signs in the regular way.'))}</p>
    <div class="demo-roles">${DEMO_ROLES.map(demoBtn).join('')}</div></div>`;
  ctx.main.querySelectorAll('[data-demo]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try { await api('/api/demo/login', { method: 'POST', body: { as: b.dataset.demo } }); await refreshSession(); goAfterLogin(ctx); } catch (x) { actNote(errorText(x), { error: true }); b.disabled = false; }
  }));
}

/** Только свой путь внутри приложения: «/…», не «//…», не «/\…», не сам вход. */
export const safeNext = (n) => (typeof n === 'string' && /^\/(?![\/\\])/.test(n) && !/^\/login(?:[/?#]|$)/.test(n) && !/[\u0000-\u001f]/.test(n) ? n : '');
// После входа экран входа заменяется в истории исходным действием (аудит 28.11, п. 13): «Назад» не возвращает к форме кода.
const goAfterLogin = (ctx) => {
  const next = ctx.query.get('next');
  // Без исходного действия — на главную (05.12.2026): страница знакомства открывается из навигации, не после входа.
  ctx.navigate(safeNext(next) || '/', { replace: true });
};

export function login(ctx) {
  // Уже вошли (кнопка «Назад», повторное открытие адреса входа) — сразу к исходному действию, без формы кода.
  if (session.user && !session.user.needName) { goAfterLogin(ctx); return; }
  let step = session.user ? 3 : 1; let email = ''; let info = null; // вошли, но имени ещё нет — сразу шаг «Имя»
  const siteOn = !!session.config.siteLogin;
  // Вход общим аккаунтом сайта: если человек войдёт в другой вкладке, эта страница подхватит вход сама.
  const onStorage = async (e) => {
    if (e.key !== 'amSession' || !e.newValue || !document.body.contains(ctx.main)) return;
    if (await loginWithSite({ force: true })) { await refreshSession(); actNote(tt('Вы вошли', 'Signed in')); goAfterLogin(ctx); }
  };
  if (siteOn) window.addEventListener('storage', onStorage);
  const siteBlock = () => {
    if (!siteOn) return '';
    const s = siteSession(); const nm = siteProfileName();
    return `<div class="card-ui stack" id="siteblock">
      <h2 style="margin:0">${esc(tt('Аккаунт harekrishna.info', 'harekrishna.info account'))}</h2>
      <p class="muted" style="margin:0">${esc(tt('Тот же вход, что на всём сайте: Google, Яндекс или ссылка на почту. Пароль не нужен.', 'The same sign-in as the rest of the site: Google, Yandex or an email link. No password.'))}</p>
      ${s ? `<button class="btn yellow wide" type="button" id="site-go">${esc(nm ? tt(`Продолжить как ${nm}`, `Continue as ${nm}`) : tt('Продолжить с аккаунтом сайта', 'Continue with the site account'))}</button>`
        : `<a class="btn yellow wide" href="/me/" target="_blank" rel="opener" id="site-open">${esc(tt('Войти через Google, Яндекс или почту', 'Sign in with Google, Yandex or email'))}</a>
           <p class="small muted" style="margin:0">${esc(tt('Откроется вход сайта в новой вкладке. После входа вернитесь сюда — Dialogue Cards узнает вас сам.', 'The site sign-in opens in a new tab. After signing in, come back here — Dialogue Cards will recognise you.'))}</p>`}
      <p class="form-error" id="serr" role="alert"></p></div>`;
  };
  const draw = () => {
    if (step === 3) return drawName();
    const codeLogin = session.config.emailLogin !== false;
    ctx.main.innerHTML = `<div class="wrap page narrow stack">${step === 1 ? `<h1>${esc(tt('Вход в Dialogue Cards', 'Sign in to Dialogue Cards'))}</h1>` : ''}
      ${step === 1 ? siteBlock() : ''}
      ${!codeLogin && !siteOn ? `<p class="notice demo">${esc(tt('Вход по email заработает после подключения почты. Сейчас роли можно посмотреть в демо выше.', 'Email sign-in will work once email is connected. For now, try the roles in the demo above.'))}</p>` : ''}
      ${codeLogin ? `<div class="card-ui navy stack">
        ${stepsBar(step, 2)}
        <h1 style="color:var(--on-navy)">${esc(step === 1 ? tt(siteOn ? 'Или кодом на почту' : 'Вход и регистрация', siteOn ? 'Or with an emailed code' : 'Sign in or sign up') : tt('Введите код', 'Enter the code'))}</h1>
        <p class="muted">${esc(step === 1 ? tt('Без пароля: пришлём код на email. Если вы здесь впервые, аккаунт создастся автоматически.', 'No password: we will email you a code. If you are new, an account is created automatically.') : tt(`Код отправлен на ${email}. Он действует 15 минут.`, `The code was sent to ${email}. It is valid for 15 minutes.`))}</p>
        ${step === 1 && session.config.emailLogin !== false ? `<form class="form" id="f1">
            <label class="field">Email<input type="email" name="email" required autocomplete="email" value="${esc(email)}"></label>
            <p class="form-error" id="err" role="alert"></p>
            <button class="btn yellow wide" type="submit">${esc(tt('Получить код', 'Get a code'))}</button></form>`
        : step === 1 ? '' : `${info && info.demo ? `<div class="notice demo" style="color:var(--on-navy)"><b>${esc(tt('Демо: почта не подключена, письмо не отправлено.', 'Demo: email is not connected, no letter was sent.'))}</b> ${esc(tt('Ваш код:', 'Your code:'))} <b style="font-size:1.3rem;letter-spacing:.15em">${esc(info.demoCode)}</b></div>` : ''}
          ${info && info.failed ? `<div class="notice red">${esc(tt('Письмо не удалось отправить. Попробуйте позже.', 'The email could not be sent. Try again later.'))}</div>` : ''}
          <form class="form" id="f2">
            <label class="field">${esc(tt('Код из письма', 'Code from the email'))}<input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
            <p class="form-error" id="err" role="alert"></p>
            <button class="btn yellow wide" type="submit">${esc(tt('Войти', 'Sign in'))}</button>
            <button class="linkbtn" type="button" id="back" style="color:var(--on-navy)">${esc(tt('Другой email', 'Another email'))}</button></form>`}
      </div>` : ''}
      ${session.config.ownerLogin ? `<details class="card-ui flat"><summary><b>${esc(tt('Первый вход администратора (пароль)', 'First administrator sign-in (password)'))}</b></summary>
        <form class="form" id="fo" style="margin-top:12px"><label class="field">${esc(tt('Пароль', 'Password'))}<input type="password" name="password" autocomplete="current-password" required></label>
          <p class="form-error" id="oerr" role="alert"></p><button class="btn dark" type="submit">${esc(tt('Войти как владелец', 'Sign in as owner'))}</button></form></details>` : ''}
      ${step === 1 && session.config.demoMode ? `<div class="card-ui flat demo-entry row between" id="demo-entry"><span><b>${esc(tt('Демо-режим', 'Demo mode'))}</b><br><span class="small muted">${esc(tt('Тестовые роли и данные — отдельно от настоящих.', 'Test roles and data, kept apart from real ones.'))}</span></span>
        <a class="btn sm" href="${u('/demo')}">${esc(tt('Посмотреть демо', 'View the demo'))} →</a></div>` : ''}
    </div>`;
    const err = (m) => { const e = ctx.main.querySelector('#err'); if (e) e.textContent = m; };
    const sg = ctx.main.querySelector('#site-go');
    if (sg) sg.addEventListener('click', async () => {
      if (await loginWithSite({ force: true })) { await refreshSession(); actNote(tt('Вы вошли', 'Signed in')); goAfterLogin(ctx); }
      else ctx.main.querySelector('#serr').textContent = loginWithSite.lastError && loginWithSite.lastError.code === 'site_link_required' ? errorText(loginWithSite.lastError) : tt('Сессия сайта устарела — войдите на сайте заново.', 'The site session has expired — sign in on the site again.');
    });
    const so = ctx.main.querySelector('#site-open');
    if (so) so.addEventListener('click', () => {
      // вход через Яндекс или письмо уводит на /auth/… и возвращает по amAuthReturn — вернём сюда
      try { localStorage.setItem('amAuthReturn', JSON.stringify({ p: location.pathname + location.search, t: Date.now() })); } catch { /* ignore */ }
    });
    const f1 = ctx.main.querySelector('#f1');
    if (f1) f1.addEventListener('submit', async (e) => {
      e.preventDefault(); email = f1.email.value.trim().toLowerCase();
      try { info = await api('/api/auth/request', { method: 'POST', body: { email, lang } }); step = 2; draw(); } catch (x) { err(errorText(x)); }
    });
    const f2 = ctx.main.querySelector('#f2');
    if (f2) {
      f2.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const r = await api('/api/auth/verify', { method: 'POST', body: { email, code: f2.code.value } });
          await refreshSession();
          // имени в профиле нет (новый аккаунт или прежний без имени) — один раз спросим; иначе сразу к исходному действию
          if (r.needName) { step = 3; draw(); return; }
          actNote(tt('Вы вошли', 'Signed in')); goAfterLogin(ctx);
        } catch (x) { err(errorText(x)); }
      });
      ctx.main.querySelector('#back').addEventListener('click', () => { step = 1; draw(); });
    }
    const fo = ctx.main.querySelector('#fo'); if (fo) fo.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api('/api/auth/owner', { method: 'POST', body: { password: e.target.password.value } }); await refreshSession(); goAfterLogin(ctx); }
      catch (x) { ctx.main.querySelector('#oerr').textContent = errorText(x); }
    });
    ctx.main.querySelectorAll('[data-demo]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true; b.classList.add('busy');
      try { await api('/api/demo/login', { method: 'POST', body: { as: b.dataset.demo } }); await refreshSession(); goAfterLogin(ctx); } catch (x) { actNote(errorText(x), { error: true }); b.disabled = false; b.classList.remove('busy'); }
    }));
  };
  // Шаг «Имя»: только если в профиле имени нет. Сохраняется в аккаунт (видно на других устройствах); изменить — в профиле.
  const drawName = () => {
    ctx.main.innerHTML = `<div class="wrap page narrow stack"><div class="card-ui navy stack">
      <h1 style="color:var(--on-navy)">${esc(tt('Как вас зовут?', 'What is your name?'))}</h1>
      <p class="muted">${esc(tt('Имя увидят другие участники. Изменить его можно в профиле.', 'Other people will see this name. You can change it in your profile.'))}</p>
      <form class="form" id="f3"><label class="field">${esc(tt('Имя', 'Name'))}<input type="text" name="name" required maxlength="100" autocomplete="name"></label>
        <p class="form-error" id="err" role="alert"></p>
        <button class="btn yellow wide" type="submit">${esc(tt('Продолжить', 'Continue'))}</button></form></div></div>`;
    const f3 = ctx.main.querySelector('#f3'); f3.name.focus();
    f3.addEventListener('submit', async (e) => {
      e.preventDefault(); const name = f3.name.value.trim(); const er = ctx.main.querySelector('#err');
      if (!name) { er.textContent = tt('Напишите имя.', 'Please enter a name.'); f3.name.focus(); return; }
      const b = f3.querySelector('button'); b.disabled = true;
      try { await api('/api/me', { method: 'PATCH', body: { name } }); await refreshSession(); actNote(tt('Вы вошли', 'Signed in')); goAfterLogin(ctx); }
      catch (x) { b.disabled = false; er.textContent = `${errorText(x)} ${tt('Попробуйте ещё раз.', 'Please try again.')}`; }
    });
  };
  draw();
}

export function profile(ctx) {
  const s = session.user;
  if (!s) return needLogin(ctx.main, tt('Профиль доступен после входа.', 'Sign in to see your profile.'));
  const has = (...r) => s.roles.includes('admin') || r.some((x) => s.roles.includes(x));
  // «Мои кабинеты»: только доступные; администрирование — только администратору.
  const links = [
    ...(has('artist') ? [['/artist', ic.brush, tt('Кабинет автора', 'Author space')]] : []),
    ...(has('facilitator') ? [['/facilitator', ic.qr, tt('Кабинет фасилитатора', 'Facilitator space')]] : []),
    ...(has('curator') ? [['/curator', ic.check, tt('Кабинет куратора', 'Curator space')]] : []),
    ...(s.roles.includes('admin') ? [['/admin', ic.shield, tt('Кабинет администратора', 'Admin space')]] : []),
  ];
  ctx.main.innerHTML = `<div class="wrap page narrow stack">
    <p class="eyebrow">${esc(rolesText(s.roles))}${s.isDemo ? ' · ' + esc(tt('демо-пользователь', 'demo user')) : ''}</p>
    <h1>${esc(s.publicName)}</h1>
    ${loadSubmit() ? `<div class="notice small sb-resume-box"><span>${esc(tt('Имя автора под картами — «Публичное имя или псевдоним». После сохранения можно продолжить подачу работы: стрелка «Назад» вернёт к ней.', 'The author name under the cards is the “Public name or pen name”. After saving you can continue the submission: the Back arrow returns to it.'))}</span></div>` : ''}
    <form class="card-ui form" id="pf">
      <label class="field">${esc(tt('Имя', 'Name'))}<input type="text" name="name" required maxlength="100" value="${esc(s.name)}"></label>
      <label class="field">${esc(tt('Публичное имя или псевдоним', 'Public name or pen name'))} <span class="hint">${esc(tt('Показывается в обсуждениях и под картами. Пусто — показывается имя.', 'Shown in discussions and under cards. Empty — your name is shown.'))}</span><input type="text" name="publicName" maxlength="100" value="${esc(s.publicName !== s.name ? s.publicName : '')}"></label>
      <p class="small muted" style="margin:0">Email: ${esc(s.email || tt('не указан', 'not set'))}</p>
      <div><button class="btn dark" type="submit">${esc(tt('Сохранить', 'Save'))}</button></div></form>
    <div class="list">${[['/me/exchanges', ic.chats, tt('Мои обмены', 'My exchanges')], ['/me/collections', ic.cards, tt('Мои подборки', 'My collections')]].map(([href, icon, label]) => `<a class="item" href="${u(href)}"><span class="ic">${icon}</span><span class="body"><b>${esc(label)}</b></span><span>→</span></a>`).join('')}</div>
    ${links.length ? `<h2 style="margin:8px 0 0">${esc(tt('Мои кабинеты', 'My spaces'))}</h2><div class="list">${links.map(([href, icon, label]) => `<a class="item" href="${u(href)}"><span class="ic">${icon}</span><span class="body"><b>${esc(label)}</b></span><span>→</span></a>`).join('')}</div>` : `<div class="card-ui flat"><p class="muted" style="margin:0 0 10px">${esc(tt('Хотите присоединиться к проекту?', 'Want to join the project?'))}</p><a class="btn dark" href="${u('/start#join')}">${esc(tt('Как участвовать', 'Ways to take part'))}</a></div>`}
    ${s.isDemo ? '' : securityHtml(s)}
  </div>`;
  wireSecurity(ctx);
  ctx.main.querySelector('#pf').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('/api/me', { method: 'PATCH', body: { name: e.target.name.value, publicName: e.target.publicName.value } }); await refreshSession(); actNote(tt('Сохранено', 'Saved')); ctx.rerender(); }
    catch (x) { actNote(errorText(x), { error: true }); }
  });
}

// ---------- безопасность входа: аккаунт сайта и «выйти на всех устройствах» ----------
function securityHtml(s) {
  const siteOn = !!session.config.siteLogin;
  const privileged = s.isOwner || ['admin', 'curator', 'facilitator'].some((r) => s.roles.includes(r));
  const site = !siteOn ? '' : s.siteLinked
    ? `<p class="small" style="margin:0">✓ ${esc(tt('Вход аккаунтом сайта harekrishna.info подключён.', 'Sign-in with the harekrishna.info site account is connected.'))}${s.isOwner ? ' ' + esc(tt('Пароль владельца остаётся запасным способом входа.', 'The owner password stays as a backup way to sign in.')) : ''}</p>`
    : `<p class="small muted" style="margin:0">${esc(s.isOwner
      ? tt('Входите через аккаунт сайта (Google или Яндекс — включите там двухэтапную проверку), а пароль оставьте на крайний случай.', 'Sign in with the site account (Google or Yandex — turn on 2-step verification there) and keep the password for emergencies.')
      : privileged ? tt('Аккаунт с правами не подключается к аккаунту сайта сам — только по этой кнопке.', 'An account with special rights is connected to the site account only with this button.')
        : tt('Чтобы входить тем же аккаунтом, что на всём сайте.', 'To sign in with the same account as on the rest of the site.'))}</p>
      <div><button class="btn light" type="button" id="site-link">${esc(tt('Привязать к моему аккаунту сайта', 'Link to my site account'))}</button></div>
      <p class="form-error" id="link-err" role="alert" style="margin:0"></p>`;
  return `<div class="card-ui flat stack"><h2 style="margin:0">${esc(tt('Вход и устройства', 'Sign-in and devices'))}</h2>${site}
    <div><button class="btn light" type="button" id="logout-all">${esc(tt('Выйти на всех устройствах', 'Sign out on all devices'))}</button></div>
    <p class="small muted" style="margin:0">${esc(tt('Завершает вход везде, включая это устройство. Пригодится, если телефон потерян или вы входили на чужом компьютере.', 'Ends every session, including this device. Useful if a phone is lost or you signed in on someone else’s computer.'))}</p></div>`;
}
function wireSecurity(ctx) {
  const lk = ctx.main.querySelector('#site-link');
  if (lk) lk.addEventListener('click', async () => {
    const err = ctx.main.querySelector('#link-err'); err.textContent = '';
    const s = siteSession();
    if (!s) {
      err.textContent = tt('Сначала войдите на сайте (откроется в новой вкладке), затем вернитесь и нажмите кнопку ещё раз.', 'First sign in on the site (it opens in a new tab), then come back and press the button again.');
      window.open('/me/', '_blank', 'opener'); return;
    }
    lk.disabled = true;
    try { await api('/api/auth/site/link', { method: 'POST', body: { session: s } }); await refreshSession(); actNote(tt('Аккаунт сайта привязан', 'Site account linked')); ctx.rerender(); }
    catch (x) { err.textContent = errorText(x); lk.disabled = false; }
  });
  const la = ctx.main.querySelector('#logout-all');
  if (la) la.addEventListener('click', async () => {
    if (!confirm(tt('Выйти на всех устройствах, включая это?', 'Sign out on all devices, including this one?'))) return;
    la.disabled = true;
    try { skipSiteAutoLogin(); await api('/api/auth/logout-all', { method: 'POST' }); await refreshSession(); actNote(tt('Вы вышли на всех устройствах', 'Signed out on all devices')); ctx.navigate('/'); }
    catch (x) { actNote(errorText(x), { error: true }); la.disabled = false; }
  });
}
