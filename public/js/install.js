// «На экран телефона» (12.12.2026, владелец): окно с видео — как поставить Dialogue Cards на экран «Домой».
// Вкладки браузеров: iPhone — Safari, Chrome, Яндекс; Android — Chrome, Яндекс, Samsung Internet; на компьютере — все шесть
// (ставят-то на телефон). Ролики — public/install/<ru|en>/<сценарий>.mp4 (~300 КБ, без звука, по кругу), качаются только
// при открытии окна; собраны симуляцией в HareKrishna scripts/install-video (sim-dc.html). Браузер сам предлагает установку
// (beforeinstallprompt — Chrome, Яндекс, Samsung на Android) — в окне есть кнопка «Установить».
import { lang } from './i18n.js';
import { esc, tt, u } from './util.js';
import { ic } from './ui.js';
import { isStandalone } from './push.js';

let promptEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); promptEvt = e; });
window.addEventListener('appinstalled', () => { promptEvt = null; });

/** Показывать ли «Установить на телефон»: не в самом установленном приложении. */
export const canOfferInstall = () => !isStandalone();

function detect() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const b = /YaBrowser|YaSearchBrowser|YandexSearch/.test(ua) ? 'yandex' : /SamsungBrowser/.test(ua) ? 'samsung'
    : /CriOS|Chrome\//.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : '';
  return { os: ios ? 'ios' : android ? 'android' : 'desk', b };
}

const S = (x) => `<b class="ins-k">${x}</b>`;
const STEPS = {
  'ios:safari': () => [
    tt(`Нажмите ${S('•••')} справа от адреса (или сразу ${S('⬆︎')} «Поделиться» внизу) → «Поделиться».`, `Tap ${S('•••')} next to the address (or ${S('⬆︎')} Share right at the bottom) → Share.`),
    tt('Прокрутите вниз и выберите «На экран „Домой“».', 'Scroll down and choose “Add to Home Screen”.'),
    tt('Оставьте включённым «Открывать как веб-приложение» и нажмите «Добавить».', 'Leave “Open as Web App” on and tap “Add”.')],
  'ios:chrome': () => [
    tt(`Нажмите ${S('⬆︎')} «Поделиться» в адресной строке.`, `Tap ${S('⬆︎')} Share in the address bar.`),
    tt('Выберите «На экран „Домой“» (если не видно — прокрутите вниз).', 'Choose “Add to Home Screen” (scroll down if you don’t see it).'),
    tt('Нажмите «Добавить».', 'Tap “Add”.')],
  'ios:yandex': () => [
    tt(`Нажмите ${S('⋮')} справа от адреса внизу → «Поделиться».`, `Tap ${S('⋮')} next to the address at the bottom → Share.`),
    tt('Выберите «На экран „Домой“».', 'Choose “Add to Home Screen”.'),
    tt('Нажмите «Добавить».', 'Tap “Add”.')],
  'android:chrome': () => [
    tt(`Нажмите ${S('⋮')} справа вверху.`, `Tap ${S('⋮')} at the top right.`),
    tt('Выберите «Добавить на гл. экран» (или «Установить приложение»).', 'Choose “Add to Home screen” (or “Install app”).'),
    tt('Выберите «Установить» и подтвердите.', 'Choose “Install” and confirm.')],
  'android:yandex': () => [
    tt(`Нажмите ${S('⋮')} справа от адреса внизу (в некоторых версиях — ${S('≡')}).`, `Tap ${S('⋮')} next to the address at the bottom (in some versions — ${S('≡')}).`),
    tt('Выберите «Добавить ярлык» (или «Установить приложение»).', 'Choose “Add shortcut” (or “Install app”).'),
    tt('Нажмите «Добавить».', 'Tap “Add”.')],
  'android:samsung': () => [
    tt(`Нажмите ${S('≡')} справа внизу.`, `Tap ${S('≡')} at the bottom right.`),
    tt('Выберите «Добавить страницу на» → «Главный экран».', 'Choose “Add page to” → “Home screen”.'),
    tt('Нажмите «Добавить».', 'Tap “Add”.')],
};
// [ключ шагов, подпись вкладки, ролик]
const TABS = {
  ios: [['ios:safari', 'Safari', 'safari'], ['ios:chrome', 'Chrome', 'ichrome'], ['ios:yandex', () => tt('Яндекс', 'Yandex'), 'iyandex']],
  android: [['android:chrome', 'Chrome', 'chrome'], ['android:yandex', () => tt('Яндекс', 'Yandex'), 'yandex'], ['android:samsung', 'Samsung', 'samsung']],
};
TABS.desk = [...TABS.ios.map(([k, l, v]) => [k, () => 'iPhone · ' + (typeof l === 'function' ? l() : l), v]),
  ...TABS.android.map(([k, l, v]) => [k, () => 'Android · ' + (typeof l === 'function' ? l() : l), v])];
const label = (l) => (typeof l === 'function' ? l() : l);
const vurl = (v, ext = 'mp4') => u(`/install/${lang === 'en' ? 'en' : 'ru'}/${v}.${ext}`);

// кнопки [data-install-howto] где угодно (уведомления, обмен) открывают окно
document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-install-howto]'); if (b) { e.preventDefault(); openInstall(); } });
export const howtoButton = (cls = 'btn sm light') => `<button class="${cls}" type="button" data-install-howto>${ic.phone} ${esc(tt('Показать, как', 'Show me how'))}</button>`;

export function openInstall() {
  const d = detect(), tabs = TABS[d.os];
  let cur = (tabs.find(([k]) => k === d.os + ':' + d.b) || tabs[0])[0];
  const el = document.createElement('div');
  el.className = 'ins-overlay';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'ins-h');
  el.innerHTML = `<div class="ins-box">
    <div class="ins-head"><h2 id="ins-h">${esc(tt('Dialogue Cards — на экран телефона', 'Dialogue Cards on your phone’s screen'))}</h2>
      <button class="icon-btn" type="button" data-close aria-label="${esc(tt('Закрыть', 'Close'))}">${ic.close}</button></div>
    <p class="muted ins-sub">${esc(tt('Своим значком, во весь экран, без адресной строки — открывается как обычное приложение.', 'Its own icon, full screen, no address bar — opens like a regular app.'))}</p>
    <div class="chips ins-tabs" role="group" aria-label="${esc(tt('Браузер', 'Browser'))}">${tabs.map(([k, l]) => `<button class="chip" type="button" data-tab="${k}">${esc(label(l))}</button>`).join('')}</div>
    <div class="ins-body"><video muted loop autoplay playsinline preload="auto"></video><ol></ol></div>
    <div class="row ins-acts">${promptEvt ? `<button class="btn yellow" type="button" data-prompt>${esc(tt('Установить', 'Install'))}</button>` : ''}
      <button class="btn ${promptEvt ? 'light' : 'yellow'}" type="button" data-close>${esc(tt('Понятно', 'Got it'))}</button></div>
  </div>`;
  const vid = el.querySelector('video'), ol = el.querySelector('ol');
  vid.muted = true; // iOS: автозапуск только без звука, свойство — не только атрибут
  const paint = () => {
    const t = tabs.find(([k]) => k === cur);
    el.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === cur)));
    ol.innerHTML = STEPS[cur]().map((x) => `<li>${x}</li>`).join(''); // шаги — свой текст, без данных людей
    vid.poster = vurl(t[2], 'jpg'); vid.src = vurl(t[2]);
    const pr = vid.play(); if (pr && pr.catch) pr.catch(() => {});
  };
  const opener = document.activeElement;
  const close = () => { vid.removeAttribute('src'); vid.load(); el.remove(); document.body.classList.remove('no-scroll'); document.removeEventListener('keydown', onKey); if (opener && document.contains(opener)) opener.focus({ preventScroll: true }); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  el.addEventListener('click', async (e) => {
    if (e.target === el || e.target.closest('[data-close]')) { close(); return; }
    const tb = e.target.closest('[data-tab]'); if (tb) { cur = tb.dataset.tab; paint(); return; }
    if (e.target.closest('[data-prompt]') && promptEvt) { const ev = promptEvt; promptEvt = null; close(); ev.prompt(); }
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(el); document.body.classList.add('no-scroll');
  paint();
  el.querySelector('[data-close]').focus();
}
