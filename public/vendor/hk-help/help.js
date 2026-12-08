// Копия src/scripts/app-help.js сайта harekrishna.info (как vendor/hk-feel/feel.js): кнопка «?» — вопрос, идея или ошибка.
// Здесь отправляется на свой сервер (data-endpoint → server/feedback.js), он пересылает в общую сводку. Обновлять — копией файла.
// «?» в приложениях (/apps/<id>/app/, «Мой путь», обёртка внешних приложений) — то же, что кнопка «?» на сайте
// (src/components/BugReport.astro): вопрос, идея или ошибка → лист «Баги» (api_bug_report_ в avadhut-archive) → утренняя
// сводка (docs/TESTERS.md). Метка «[Вид · приложение <название>]» — по ней сводка видит, откуда сообщение.
// Решения владельца 29–30.11.2026: знак вопроса, а не жучок; закрыть можно всегда, ничего не написав; если уже написано —
// «Закрыть без отправки?»; кнопка не должна мешать нижнему меню приложения.
// Где стоит кнопка: внизу справа, над нижней панелью приложения — её ищем сами (закреплённые у нижнего края полосы шире
// половины экрана). Приложение может сказать иначе: <html data-hk-help="edge"> — вкладка у правого края по середине высоты
// (для чужих приложений в рамке: их меню нам не видно), data-hk-help="off" — без кнопки, CSS-переменная --hk-help-bottom — свой отступ.
// Подключение: входит в /apps/feel.js (src/pages/apps/feel.js.ts); где feel.js нет — <script src="/apps/help.js" defer></script>.
(function () {
  if (window.__hkHelp) return;
  window.__hkHelp = true;
  // своё место отправки и название — у отдельных приложений со своим сервером (Dialogue Cards: копия этого файла,
  // <script src="…/hk-help.js" data-endpoint="/api/feedback" data-app="Dialogue Cards" defer>): сервер приложения сам
  // пересылает сообщение в общую сводку. Без них — прямо в /api/seva сайта.
  var me = document.currentScript, ENDPOINT = (me && me.getAttribute('data-endpoint')) || '/api/seva', APP = me && me.getAttribute('data-app');
  var root = document.documentElement;
  // язык — по <html lang> в момент показа, а не один раз при загрузке: скрипт выполняется раньше приложения, а приложение
  // меняет язык без перезагрузки (Dialogue Cards, 08.12.2026); при смене lang подписи перестраиваются (relabel)
  function isEn() { return /^(en|es|zh)/.test(root.lang || '') || /[?&]lang=(en|es|zh)/.test(location.search); }
  function T(ru, e) { return isEn() ? e : ru; }
  var KINDS = [['bug', '⚠️', 'Ошибка', 'Bug'], ['ux', '🤔', 'Неудобно', 'Awkward'], ['idea', '💡', 'Идея', 'Idea'], ['q', '❓', 'Вопрос', 'Question']];

  var css = '' +
    '.hkh-fab{position:fixed;right:max(12px,env(safe-area-inset-right,0px));bottom:var(--hk-help-bottom,calc(14px + env(safe-area-inset-bottom,0px)));z-index:2147482000;width:44px;height:44px;border-radius:50%;' +
      'border:1px solid rgba(20,17,15,.14);background:rgba(255,255,255,.94);color:#14110F;font:700 22px/1 system-ui,-apple-system,"Segoe UI",sans-serif;display:grid;place-items:center;cursor:pointer;' +
      'box-shadow:0 6px 18px rgba(0,0,0,.18);-webkit-tap-highlight-color:transparent;touch-action:manipulation;padding:0}' +
    '.hkh-fab[hidden]{display:none}' +
    'html[data-hk-help=edge] .hkh-fab{top:50%;bottom:auto;right:0;width:30px;height:48px;border-radius:14px 0 0 14px;border-right:0;font-size:18px;opacity:.85;transform:translateY(-50%)}' +
    'html[data-hk-help=off] .hkh-fab{display:none}' +
    '.hkh-dlg{border:1px solid rgba(20,17,15,.12);border-radius:20px;padding:22px;width:min(460px,calc(100vw - 24px));max-height:calc(100dvh - 24px);overflow:auto;background:#fff;color:#14110F;' +
      'font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;box-sizing:border-box}' +
    '.hkh-dlg::backdrop{background:rgba(0,0,0,.4)}' +
    '.hkh-dlg form{display:flex;flex-direction:column;gap:12px;margin:0}' +
    '.hkh-dlg h2{margin:0;padding-right:36px;font-size:19px;font-weight:600;line-height:1.25}' +
    '.hkh-x{position:absolute;top:10px;right:10px;width:40px;height:40px;border:0;border-radius:50%;background:transparent;color:#6b6f7a;font-size:18px;cursor:pointer}' +
    '.hkh-kinds{display:flex;flex-wrap:wrap;gap:6px}.hkh-kinds label{cursor:pointer}.hkh-kinds input{position:absolute;opacity:0;pointer-events:none}' +
    '.hkh-kinds span{display:inline-flex;align-items:center;min-height:36px;padding:0 12px;border-radius:999px;border:1px solid rgba(20,17,15,.16);font-size:14px}' +
    '.hkh-kinds input:checked+span{background:#14110F;color:#fff;border-color:#14110F}' +
    '.hkh-dlg textarea,.hkh-dlg input[type=text]{border:1px solid rgba(20,17,15,.16);border-radius:12px;padding:10px 12px;font:inherit;font-size:16px;background:#FAFAF6;color:inherit;width:100%;box-sizing:border-box}' +
    '.hkh-hint,.hkh-msg{margin:0;font-size:13.5px;color:#6b6f7a}.hkh-msg:empty{display:none}' +
    '.hkh-row{display:flex;flex-wrap:wrap;gap:8px}.hkh-row button{min-height:42px;padding:0 18px;border-radius:999px;font:600 14px system-ui,-apple-system,sans-serif;cursor:pointer;white-space:nowrap}' +
    '.hkh-pri{background:#14110F;color:#fff;border:0}.hkh-sec{background:transparent;color:#14110F;border:1px solid rgba(20,17,15,.2)}' +
    '.hkh-sure{display:flex;flex-direction:column;gap:10px;padding:12px 14px;border-radius:14px;background:#FAFAF6;border:1px solid rgba(20,17,15,.12)}.hkh-sure p{margin:0;font-weight:600}' +
    '.hkh-sure[hidden],.hkh-main[hidden]{display:none}' +
    '@media (prefers-color-scheme:dark){.hkh-fab{background:rgba(32,34,42,.94);color:#ECEDEF;border-color:rgba(255,255,255,.16)}' +
      '.hkh-dlg{background:#1A1D26;color:#ECEDEF;border-color:#272B36}.hkh-dlg textarea,.hkh-dlg input[type=text],.hkh-sure{background:#12141B;border-color:#272B36}' +
      '.hkh-kinds span,.hkh-sec{border-color:#3a3f4c;color:#ECEDEF}.hkh-kinds input:checked+span,.hkh-pri{background:#ECEDEF;color:#14110F;border-color:#ECEDEF}}';

  function el(tag, attrs, html) { var e = document.createElement(tag); for (var k in attrs) e.setAttribute(k, attrs[k]); if (html != null) e.innerHTML = html; return e; }
  function appName() {
    if (APP) return APP;
    var m = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    return ((m && m.content) || document.title || location.pathname).split(/\s[·—|–-]\s/)[0].trim().slice(0, 60);
  }
  var fab, dlg;

  function build() {
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    fab = el('button', { type: 'button', class: 'hkh-fab' }, '?');
    dlg = el('dialog', { class: 'hkh-dlg', 'aria-labelledby': 'hkh-h' });
    relabel();
    document.body.appendChild(fab); document.body.appendChild(dlg);
    fab.addEventListener('click', open);
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); tryClose(); }); // Esc — сначала спросим, если написано
    place(); window.addEventListener('resize', place);
    var n = 0, iv = setInterval(function () { place(); if (++n > 12) clearInterval(iv); }, 1000); // приложение дорисовывает меню после загрузки
    document.addEventListener('visibilitychange', place);
    document.addEventListener('click', function () { setTimeout(place, 350); }, true); // экраны и листы приложения меняются по касанию
    // смена языка приложением (<html lang>) — подписи на новом языке; открытое окно с текстом не перестраиваем
    if (window.MutationObserver) new MutationObserver(function () { if (lastLang !== root.lang && !dlg.open) relabel(); }).observe(root, { attributes: true, attributeFilter: ['lang'] });
  }

  var lastLang = '';
  function relabel() {
    lastLang = root.lang;
    fab.setAttribute('aria-label', T('Есть вопрос или предложение? Напишите нам', 'A question or a suggestion? Write to us'));
    fab.title = T('Есть вопрос или предложение? Напишите нам', 'A question or a suggestion? Write to us');
    dlg.innerHTML = '<form method="dialog" novalidate>' +
      '<button type="button" class="hkh-x" data-x aria-label="' + T('Закрыть', 'Close') + '">✕</button>' +
      '<h2 id="hkh-h">' + T('Есть вопрос или предложение?', 'A question or a suggestion?') + '</h2>' +
      '<div class="hkh-kinds" role="radiogroup">' + KINDS.map(function (k, i) { return '<label><input type="radio" name="kind" value="' + k[0] + '"' + (i ? '' : ' checked') + '><span>' + k[1] + ' ' + T(k[2], k[3]) + '</span></label>'; }).join('') + '</div>' +
      '<p class="hkh-hint">' + T('Напишите, что случилось или что хотелось бы: не работает кнопка, ошибка в тексте, идея. Какое это приложение и устройство — мы увидим сами.', 'Tell us what happened or what you would like: a button does not work, a mistake in the text, an idea. We can see which app and device it is.') + '</p>' +
      '<textarea name="text" rows="5" maxlength="3800"></textarea>' +
      '<input type="text" name="contact" maxlength="300" placeholder="' + T('Как с вами связаться (по желанию): почта или Telegram', 'How to contact you (optional): email or Telegram') + '">' +
      '<p class="hkh-msg" role="status"></p>' +
      '<div class="hkh-sure" hidden><p>' + T('Закрыть без отправки? Написанное пропадёт.', 'Close without sending? What you wrote will be lost.') + '</p>' +
        '<div class="hkh-row"><button type="button" class="hkh-sec" data-discard>' + T('Да, закрыть', 'Yes, close') + '</button><button type="button" class="hkh-pri" data-keep>' + T('Продолжить писать', 'Keep writing') + '</button></div></div>' +
      '<div class="hkh-row hkh-main"><button type="button" class="hkh-pri" data-send>' + T('Отправить', 'Send') + '</button><button type="button" class="hkh-sec" data-x>' + T('Закрыть', 'Close') + '</button></div>' +
      '</form>';
  }

  // над нижней панелью приложения: закреплённые у нижнего края (до 40px от него — и «парящие», как плашка установки) полосы шире половины экрана; открыт свой модальный лист — прячемся
  function place() {
    if (!fab || root.dataset.hkHelp === 'edge') return;
    var vh = window.innerHeight, vw = window.innerWidth, top = vh, seen = [];
    // свой модальный лист или окно приложения открыто — прячемся
    var mods = document.querySelectorAll('dialog[open], [aria-modal="true"]'), modal = false;
    for (var m = 0; m < mods.length; m++) {
      if (mods[m] === dlg) continue;
      var mr = mods[m].getBoundingClientRect(), mc = getComputedStyle(mods[m]);
      // лист в разметке всегда, а закрытый — уехал за экран или прозрачен: открытым считаем только видимый на экране
      if (mr.height > 0 && mr.bottom > 40 && mr.top < vh - 40 && mr.right > 0 && mr.left < vw && mc.visibility !== 'hidden' && +mc.opacity > 0.05) modal = true;
    }
    // что лежит у нижнего края: несколько точек полосы — и вверх по предкам до закреплённого
    fab.style.pointerEvents = 'none';
    [vh - 3, vh - 22, vh - 44].forEach(function (y) {
      [0.2, 0.5, 0.8].forEach(function (fx) {
        var stack = document.elementsFromPoint(vw * fx, y);
        for (var k = 0; k < stack.length; k++) {
          for (var e = stack[k]; e && e !== document.body && e !== root; e = e.parentElement) {
            if (seen.indexOf(e) >= 0 || e === dlg) break;
            seen.push(e);
            var cs = getComputedStyle(e);
            if (cs.position !== 'fixed' && cs.position !== 'sticky') continue;
            var r = e.getBoundingClientRect();
            if (r.bottom >= vh - 40 && r.top < vh && r.width >= vw * 0.5 && r.height > 24 && r.height < vh * 0.45) top = Math.min(top, r.top);
            break;
          }
        }
      });
    });
    fab.hidden = modal;
    if (getComputedStyle(root).getPropertyValue('--hk-help-bottom').trim()) { fab.style.pointerEvents = ''; return; }
    fab.style.bottom = top < vh ? Math.round(vh - top + 12) + 'px' : '';
    // поверх места кнопки легла закреплённая панель (плашка «Установить», всплывающая подсказка) — поднимаемся над ней
    for (var n = 0; n < 3; n++) {
      var fr = fab.getBoundingClientRect(), hit = null;
      var st = document.elementsFromPoint(fr.left + fr.width / 2, fr.top + fr.height / 2);
      for (var h = 0; h < st.length && !hit; h++) {
        for (var e2 = st[h]; e2 && e2 !== document.body && e2 !== root; e2 = e2.parentElement) {
          if (e2 === fab || e2 === dlg) break;
          var c2 = getComputedStyle(e2);
          if (c2.position !== 'fixed' && c2.position !== 'sticky') continue;
          var r2 = e2.getBoundingClientRect();
          if (r2.height < vh * 0.6 && r2.width < vw + 1) hit = r2;
          break;
        }
      }
      if (!hit) break;
      fab.style.bottom = Math.round(vh - hit.top + 12) + 'px';
    }
    fab.style.pointerEvents = '';
  }

  function q(s) { return dlg.querySelector(s); }
  function open() { q('.hkh-msg').textContent = ''; hideSure(); dlg.showModal(); }
  function hideSure() { q('.hkh-sure').hidden = true; q('.hkh-main').hidden = false; }
  function tryClose() {
    if (!q('textarea').value.trim()) { hideSure(); dlg.close(); return; }
    q('.hkh-sure').hidden = false; q('.hkh-main').hidden = true; q('[data-keep]').focus();
  }
  function onClick(e) {
    var t = e.target;
    if (t === dlg) { var r = dlg.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) tryClose(); return; }
    if (t.closest('[data-x]')) return tryClose();
    if (t.closest('[data-discard]')) { q('form').reset(); hideSure(); dlg.close(); return; }
    if (t.closest('[data-keep]')) { hideSure(); q('textarea').focus(); return; }
    if (t.closest('[data-send]')) send(t.closest('[data-send]'));
  }
  function send(btn) {
    var text = q('textarea').value.trim(), msg = q('.hkh-msg');
    if (!text) { msg.textContent = T('Напишите пару слов', 'Please write a few words'); q('textarea').focus(); return; }
    var kind = (q('input[name=kind]:checked') || {}).value || 'bug';
    var k = KINDS.filter(function (x) { return x[0] === kind; })[0] || KINDS[0];
    var prof = null; try { prof = JSON.parse(localStorage.getItem('amProfile') || 'null'); } catch (x) {}
    var session = ''; try { session = localStorage.getItem('amSession') || ''; } catch (x) {}
    // метка — по-русски на всех языках: её читают владелец и утренняя сводка
    var body = { action: 'bug_report', siteOrigin: location.origin, text: '[' + k[2] + ' · приложение «' + appName() + '»] ' + text,
      contact: q('input[name=contact]').value.trim(), url: location.href, name: (prof && (prof.displayName || prof.name)) || 'гость', ua: navigator.userAgent };
    if (session) body.session = session;
    var own = ENDPOINT !== '/api/seva'; // сервер приложения: метку и имя ставит он сам
    if (own) body = { kind: k[0], text: text, contact: body.contact, url: body.url };
    btn.disabled = true; msg.textContent = T('Отправляю…', 'Sending…');
    fetch(ENDPOINT, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': own ? 'application/json' : 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); })
      .then(function (r) {
        btn.disabled = false;
        if (r && r.ok) { msg.textContent = T('Спасибо, отправлено ✓', 'Thank you, sent ✓'); q('form').reset(); setTimeout(function () { if (dlg.open) dlg.close(); }, 1200); }
        else msg.textContent = T('Не получилось: ', 'Failed: ') + ((r && r.error) || T('нет связи', 'no connection'));
      })
      .catch(function () { btn.disabled = false; msg.textContent = T('Не получилось: нет связи', 'Failed: no connection'); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
