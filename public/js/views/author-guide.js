// «Краткие критерии для авторов» (/artist/criteria) и полный гайд (/artist/guide) — 03.12.2026.
// Краткие критерии устроены как курс фасилитатора: разделы-«главы», прочтение — кнопкой «Я прочитал(а)» в конце раздела,
// отметки хранятся в аккаунте. Тот же блок разделов показывается на шаге 2 подачи работы (artist.js).
// Полный гайд — из утверждённого DOCX, с постоянными якорями разделов (на них ведут причины решений кураторов).
import { esc, tt, u, api, errorText, toast } from '../util.js';
import { lang } from '../i18n.js';
import { session, loading, failed } from '../ui.js';
import { icons } from '../viewer.js';

export const DOCX_URL = '/guide/authors.docx';
const para = (p) => (p.startsWith('• ') ? `<li>${esc(p.slice(2))}</li>` : `<p>${esc(p)}</p>`);
const bodyHtml = (ps) => { let h = ''; let list = []; const flush = () => { if (list.length) { h += `<ul>${list.join('')}</ul>`; list = []; } };
  for (const p of ps) { if (p.startsWith('• ')) list.push(para(p)); else { flush(); h += para(p); } } flush(); return h; };

/** Верх раздела: жёлтая «Скачать полный гайд» и пояснение, ссылка на гайд на сайте. */
// Скачивается DOCX (документ Word) — так и подписываем (05.12.2026).
const dlButton = () => `<a class="btn yellow" href="${u(DOCX_URL)}" download="Карты Диалога — гайд для авторов.docx">${esc(tt('Скачать полный гайд (DOCX)', 'Download the full guide (DOCX)'))}</a>`;
export const downloadHtml = () => `<div class="ag-dl">${dlButton()}
  <p class="small" style="margin:0">${esc(tt('Рекомендуем прочитать полный гайд — в нём есть объяснения и примеры', 'We recommend reading the full guide — it has explanations and examples'))}${lang === 'en' ? ' <span class="muted">(in Russian)</span>' : ''}.
  <a href="${u('/artist/guide')}">${esc(tt('Открыть полный гайд на сайте', 'Open the full guide on the site'))}</a></p></div>`;
/** В самом полном гайде — только скачивание и переход к кратким критериям, без приглашения прочитать полный гайд. */
const guideTopHtml = () => `<div class="ag-dl">${dlButton()}<a class="btn light" href="${u('/artist/criteria')}">${esc(tt('Краткие критерии', 'Short criteria'))}</a></div>`;

/**
 * Разделы с отметками в контейнере el. d — ответ /api/author/criteria. onChange(progress) — после сохранения отметки.
 * Без входа разделы читаются, отметок нет (подсказка войти).
 */
export function mountSections(el, d, { onChange, compact = false } = {}) {
  const N = d.sections.length;
  const done = new Set(d.progress ? d.progress.read : []);
  const signedIn = !!session.user;
  const head = () => (signedIn ? tt(`Прочитано ${done.size} из ${N}`, `Read ${done.size} of ${N}`) : tt(`Разделов: ${N}`, `Sections: ${N}`));
  el.innerHTML = `<div class="row between ag-prog"><b data-prog>${esc(head())}</b>${signedIn && done.size === N ? `<span class="pill mint">${esc(tt('Всё прочитано', 'All read'))}</span>` : ''}</div>
    ${signedIn ? `<p class="small muted" style="margin:0">${esc(tt('Откройте раздел и прочитайте его. В конце раздела нажмите «Я прочитал(а)» — отметка сохранится в вашем аккаунте.', 'Open a section and read it. At the end press “I have read it” — the mark is saved in your account.'))}</p>`
      : `<p class="small muted" style="margin:0">${esc(tt('Читать можно без входа. Чтобы отметки прочтения сохранились, войдите — они понадобятся перед первой подачей работы.', 'You can read without signing in. Sign in to save your reading marks — you will need them before your first submission.'))} <a href="${u('/login?next=' + encodeURIComponent(location.pathname.slice(u('').length) || '/artist/criteria'))}">${esc(tt('Войти', 'Sign in'))}</a></p>`}
    <div class="stack" style="gap:8px">${d.sections.map((s, i) => `<details class="chapter ${done.has(s.key) ? 'read' : ''}" data-sec="${esc(s.key)}" id="c-${esc(s.key)}">
      <summary><span class="state" aria-hidden="true">${done.has(s.key) ? icons.check : ''}</span><span class="grow"><b>${esc(s.title)}</b>${signedIn ? `<br><span class="small muted" data-st>${esc(done.has(s.key) ? tt('Прочитано', 'Read') : tt('Не прочитано', 'Not read'))}</span>` : ''}</span></summary>
      <div class="ch-body">${s.audio ? `<audio controls preload="none" src="${esc(u(s.audio))}"></audio>` : ''}${bodyHtml(s.paragraphs)}
        <p class="small" style="margin:10px 0 0"><a href="${u('/artist/guide#' + s.guide)}"${compact ? ' target="_blank" rel="noopener"' : ''}>${esc(tt('Подробнее в гайде', 'More in the guide'))}</a></p>
        ${signedIn ? `<div class="row" style="margin-top:10px"><button class="btn ${done.has(s.key) ? 'light' : 'yellow'} sm" type="button" data-read="${esc(s.key)}" aria-pressed="${done.has(s.key)}">${esc(done.has(s.key) ? tt('Отметить как непрочитанный', 'Mark as unread') : tt('Я прочитал(а)', 'I have read it'))}</button></div>` : ''}
      </div></details>`).join('')}</div>`;
  el.querySelectorAll('[data-read]').forEach((b) => b.addEventListener('click', async () => {
    const key = b.dataset.read; const on = !done.has(key); b.disabled = true;
    let r;
    try { r = await api(`/api/author/criteria/${encodeURIComponent(key)}`, { method: 'PUT', body: { read: on } }); } catch (x) { b.disabled = false; toast(errorText(x)); return; }
    if (on) done.add(key); else done.delete(key);
    d.progress = r.progress;
    const det = b.closest('details'); det.classList.toggle('read', on);
    det.querySelector('.state').innerHTML = on ? icons.check : '';
    det.querySelector('[data-st]').textContent = on ? tt('Прочитано', 'Read') : tt('Не прочитано', 'Not read');
    b.className = `btn ${on ? 'light' : 'yellow'} sm`; b.setAttribute('aria-pressed', String(on)); b.disabled = false;
    b.textContent = on ? tt('Отметить как непрочитанный', 'Mark as unread') : tt('Я прочитал(а)', 'I have read it');
    el.querySelector('[data-prog]').textContent = head();
    const pill = el.querySelector('.ag-prog .pill'); if (done.size === N && !pill) el.querySelector('.ag-prog').insertAdjacentHTML('beforeend', `<span class="pill mint">${esc(tt('Всё прочитано', 'All read'))}</span>`); else if (done.size < N && pill) pill.remove();
    if (on) { det.open = false; det.scrollIntoView({ block: 'nearest' }); det.querySelector('summary').focus({ preventScroll: true }); toast(tt('Раздел отмечен как прочитанный', 'Section marked as read')); }
    if (onChange) onChange(r.progress);
  }));
}

export async function criteria(ctx) {
  loading(ctx.main);
  let d;
  try { d = await api('/api/author/criteria'); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const p = d.progress;
  ctx.main.innerHTML = `<div class="wrap page narrow stack ag-page">
    <div class="page-head"><p class="eyebrow">${esc(tt('Для авторов', 'For authors'))}</p><h1>${esc(tt('Краткие критерии для авторов', 'Short criteria for authors'))}</h1>
      <p class="lead" style="margin:0">${esc(d.intro)}</p></div>
    ${downloadHtml()}
    <div id="secs" class="stack" style="gap:10px"></div>
    <div id="after"></div></div>`;
  const after = ctx.main.querySelector('#after');
  const drawAfter = (pr) => {
    after.innerHTML = pr && pr.allRead ? `<section class="card-ui stack" aria-labelledby="ag-done"><h2 id="ag-done" class="ic-h" style="margin:0">${icons.check}<span>${esc(tt('Всё прочитано', 'All read'))}</span></h2>
      <p class="muted" style="margin:0">${esc(tt('Можно предлагать работу в коллекцию. Разделы остаются здесь — к ним можно вернуться в любой момент.', 'You can now suggest a work for the collection. The sections stay here — come back to them any time.'))}</p>
      <div><a class="btn yellow" href="${u('/artist/submit')}">${esc(tt('Предложить работу', 'Suggest a work'))}</a></div></section>` : '';
  };
  mountSections(ctx.main.querySelector('#secs'), d, { onChange: drawAfter });
  drawAfter(p);
  const h = /^#c-([a-z]+)$/.exec(location.hash); if (h) { const det = ctx.main.querySelector(`#c-${h[1]}`); if (det) { det.open = true; requestAnimationFrame(() => det.scrollIntoView({ block: 'start' })); } }
}

// ---------- полный гайд ----------
export async function guide(ctx) {
  loading(ctx.main);
  let g;
  try { g = await api('/api/author/guide'); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const parts = g.blocks.filter((b) => b.t === 'h2');
  let html = ''; let list = [];
  const flush = () => { if (list.length) { html += `<ul class="ag-list">${list.join('')}</ul>`; list = []; } };
  const idAttr = (b) => (b.id ? ` id="${esc(b.id)}" tabindex="-1"` : '');
  for (const b of g.blocks) {
    if (b.t === 'li') { list.push(`<li>${esc(b.text)}</li>`); continue; }
    flush();
    if (b.t === 'title') html += `<h1 class="ag-title">${esc(b.text)}</h1>`;
    else if (b.t === 'toc') html += `<nav class="toc ag-toc" aria-label="${esc(tt('Содержание', 'Contents'))}"><b>${esc(tt('Содержание', 'Contents'))}</b><ol>${parts.map((x) => `<li><a href="#${esc(x.id)}" data-anchor="${esc(x.id)}">${esc(x.text)}</a></li>`).join('')}</ol></nav>`;
    else if (b.t === 'h2') html += `<h2 class="ag-part"${idAttr(b)}>${esc(b.text)}</h2>`;
    else if (b.t === 'h3') html += `<h3${idAttr(b)}>${esc(b.text)}</h3>`;
    else if (b.t === 'h4') html += `<h4${idAttr(b)}>${esc(b.text)}</h4>`;
    else if (b.t === 'h5') html += `<h5>${esc(b.text)}</h5>`;
    else if (b.t === 'img') html += `<figure class="ag-fig"><img src="${u('/guide/authors/ship.jpg')}" alt="${esc(tt('Карта «Корабль в офисе»', 'The card “A ship in the office”'))}" loading="lazy"></figure>`;
    else if (b.t === 'workshops') html += `<p class="ag-cta"><a class="btn yellow" href="${u('/workshops')}">${esc(tt('Хочу на онлайн занятие', 'I want to join an online workshop'))}</a></p>`;
    else if (b.t === 'submit') html += `<div class="ag-cta"><a class="btn yellow" href="${u('/artist/submit')}">${esc(tt('Предложить работу', 'Suggest a work'))}</a>
      <p class="small muted" style="margin:0">${esc(tt('Решение кураторов появится в кабинете автора, в «Моих работах». Если включены уведомления, о решении придёт сообщение.', 'The curators’ decision will appear in the author space, under “My works”. If notifications are on, you will get a message about it.'))}</p></div>`;
    else html += `<p>${esc(b.text)}</p>`;
  }
  flush();
  ctx.main.innerHTML = `<div class="wrap page narrow stack ag-page ag-guide">
    ${guideTopHtml()}
    ${lang === 'en' ? `<p class="notice small">${esc('The full guide is available in Russian.')}</p>` : ''}
    <article class="ag-doc">${html}</article></div>`;
  // переход по якорю (в том числе из причины решения куратора): после отрисовки, с учётом закреплённой шапки
  const go = (id, smooth) => { const el = id && ctx.main.querySelector('#' + CSS.escape(id)); if (el) { el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }); el.focus({ preventScroll: true }); } };
  ctx.main.querySelectorAll('[data-anchor]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); history.replaceState(history.state, '', '#' + a.dataset.anchor); go(a.dataset.anchor, true); }));
  if (location.hash.length > 1) { const id = decodeURIComponent(location.hash.slice(1)); requestAnimationFrame(() => go(id, false)); const img = ctx.main.querySelector('.ag-fig img'); if (img && !img.complete) img.addEventListener('load', () => go(id, false), { once: true }); }
}
