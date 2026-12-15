// Тема до первой отрисовки (без вспышки другой темы). По умолчанию — всегда тёмная, независимо от системной.
// Светлую человек включает сам; явный выбор хранится в localStorage 'dc_theme'. Прежние версии сохраняли туда
// только нажатие на переключатель (системная тема не записывалась), поэтому сохранённое значение — осознанный выбор.
(function () {
  var t = null;
  try { t = localStorage.getItem('dc_theme'); } catch (e) { /* хранилище недоступно */ }
  if (t !== 'light' && t !== 'dark') t = 'dark';
  document.documentElement.setAttribute('data-theme', t);
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', t === 'light' ? '#f5f5f2' : '#060c1e');
})();

// Приложение не загрузилось (15.12.2026, воспроизведено): при одновременном открытии нескольких вкладок общий лимит запросов
// с одного адреса отвечает 503 на часть модулей — модуль app.js не выполняется, и страница оставалась пустой. До трёх раз
// перезагружаем сами с растущей паузой (лимит за это время восстанавливается), затем показываем «Повторить».
(function () {
  var KEY = 'dc_boot_retry';
  function tries() { try { var v = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return v && Date.now() - v.t < 60000 ? v.n : 0; } catch (e) { return 0; } }
  function save(n) { try { sessionStorage.setItem(KEY, JSON.stringify({ n: n, t: Date.now() })); } catch (e) { /* хранилище недоступно */ } }
  function en() { try { var l = localStorage.getItem('dc_lang'); if (l) return l === 'en'; } catch (e) { /* */ } return !/^ru/i.test(navigator.language || 'ru'); }
  function show() {
    var main = document.getElementById('app') || document.querySelector('main');
    if (!main) { document.addEventListener('DOMContentLoaded', show, { once: true }); return; }
    var wrap = document.createElement('div'); wrap.className = 'wrap page narrow'; wrap.setAttribute('data-boot-failed', '');
    var box = document.createElement('div'); box.className = 'card-ui stack';
    var h = document.createElement('h2'); h.textContent = en() ? 'Could not load the app' : 'Не удалось загрузить приложение';
    var p = document.createElement('p'); p.className = 'muted'; p.textContent = en() ? 'The server did not respond just now. Please try again.' : 'Сервер сейчас не ответил. Попробуйте ещё раз.';
    var row = document.createElement('div'); row.className = 'row';
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn yellow'; b.textContent = en() ? 'Retry' : 'Повторить';
    b.addEventListener('click', function () { save(0); location.reload(); });
    row.appendChild(b); box.appendChild(h); box.appendChild(p); box.appendChild(row); wrap.appendChild(box);
    main.textContent = ''; main.appendChild(wrap);
  }
  document.addEventListener('error', function (ev) {
    var s = ev.target;
    if (!s || s.tagName !== 'SCRIPT' || s.type !== 'module' || !/\/js\/app\.js(\?|$)/.test(s.src || '')) return;
    var n = tries();
    if (n < 3) { save(n + 1); setTimeout(function () { location.reload(); }, 1500 + Math.floor(Math.random() * 2000) + n * 2000); return; }
    show();
  }, true);
  // приложение запустилось — счётчик повторов больше не нужен
  window.addEventListener('load', function () { setTimeout(function () { if (window.dcRerender) try { sessionStorage.removeItem(KEY); } catch (e) { /* */ } }, 0); });
})();
