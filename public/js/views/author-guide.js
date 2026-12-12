// «Краткие критерии для авторов» (/artist/criteria) и полный гайд (/artist/guide) — 03.12.2026.
// Краткие критерии устроены как курс фасилитатора: разделы-«главы», прочтение — кнопкой «Я прочитал(а)» в конце раздела,
// отметки хранятся в аккаунте. Тот же блок разделов показывается на шаге 2 подачи работы (artist.js).
// Полный гайд — из утверждённого DOCX, с постоянными якорями разделов (на них ведут причины решений кураторов).
import { esc, tt, u, api, errorText } from '../util.js';
import { lang } from '../i18n.js';
import { session, loading, failed } from '../ui.js';
import { icons } from '../viewer.js';
import { pdfDownloadHtml, wirePdfDownloads } from '../pdf-download.js';

export const DOCX_URL = '/guide/authors.docx'; // адрес работает, кнопкой не предлагается (07.12.2026)
export const PDF_URL = '/guide/authors.pdf';
// «@profile …» — строка про имя автора: последние слова («в профиле» / «in your profile») — ссылка на профиль
const profileLine = (t) => { const m = /^(.*?)(в профиле|in your profile)(\.?)$/.exec(t); return m ? `<p class="ag-profile">${esc(m[1])}<a href="${u('/me')}">${esc(m[2])}</a>${esc(m[3])}</p>` : `<p>${esc(t)}</p>`; };
const para = (p) => (p.startsWith('• ') ? `<li>${esc(p.slice(2))}</li>` : p.startsWith('@profile ') ? profileLine(p.slice(9)) : `<p>${esc(p)}</p>`);
const bodyHtml = (ps) => { let h = ''; let list = []; const flush = () => { if (list.length) { h += `<ul>${list.join('')}</ul>`; list = []; } };
  for (const p of ps) { if (p.startsWith('• ')) list.push(para(p)); else { flush(); h += para(p); } } flush(); return h; };

const PDF_NAME = 'Dialogue_Cards_Author_Guide_RU.pdf';
/** «Скачать PDF» — утверждённый PDF (11.12.2026: на iPhone в установленном приложении — через «Поделиться» → «Сохранить в Файлы»). */
const dlButton = () => pdfDownloadHtml(u(PDF_URL), PDF_NAME, tt('Скачать PDF', 'Download PDF'));
/** Два действия с гайдом (11.12.2026; подпись — 12.12.2026): «Открыть полный гайд» — наша страница чтения (стрелка назад и
 *  домик), «Скачать PDF». Шаг 2 подачи, краткие критерии, «Критерии отбора». */
export const guideActionsHtml = () => `<div class="ag-btns"><a class="btn yellow sm" href="${u('/artist/guide')}" data-open-guide>${esc(tt('Открыть полный гайд', 'Open the full guide'))}</a>${dlButton()}</div>`;
/** Материалы для авторов одним рядом (12.12.2026): «Полный гайд» — жёлтая обводка, «Краткие критерии» — обычная. Одна разметка
 *  для страницы «Стать автором карты», кабинета автора и кабинета куратора; PDF скачивается внутри полного гайда. */
export const materialsRowHtml = () => `<div class="ag-mat"><a class="btn y-line" href="${u('/artist/guide')}" data-open-guide>${esc(tt('Полный гайд', 'Full guide'))}</a><a class="btn light" href="${u('/artist/criteria')}">${esc(tt('Краткие критерии', 'Short criteria'))}</a></div>`;
/** Подключить скачивание PDF (iPhone) в контейнере root. */
export const wireGuideActions = (root) => wirePdfDownloads(root);
/** Верх раздела (шаг 2 подачи и краткие критерии): «Открыть гайд» и «Скачать PDF» в ряд, под ними — пояснение. */
export const downloadHtml = () => `<div class="ag-dl">${guideActionsHtml()}
  <p class="small" style="margin:0">${esc(tt('Рекомендуем прочитать полный гайд. В нём есть подробные объяснения и примеры.', 'We recommend reading the full guide. It has detailed explanations and examples.'))}${lang === 'en' ? ' <span class="muted">(in Russian)</span>' : ''}</p></div>`;
/** В самом полном гайде — только «Скачать PDF» (12.12.2026): «Краткие критерии» — рядом с входами в гайд, к подаче
 *  возвращает стрелка «Назад» (кнопки «Вернуться к подаче» больше нет). */
const guideTopHtml = () => `<div class="ag-dl"><div class="ag-btns">${dlButton()}</div></div>`;

/**
 * Разделы с отметками в контейнере el. d — ответ /api/author/criteria. onChange(progress) — после сохранения отметки.
 * Без входа разделы читаются, отметок нет (подсказка войти).
 */
export function mountSections(el, d, { onChange, compact = false } = {}) {
  const N = d.sections.length;
  const done = new Set(d.progress ? d.progress.read : []);
  const signedIn = !!session.user;
  const head = () => (signedIn ? tt(`Прочитано: ${done.size} из ${N}`, `Read: ${done.size} of ${N}`) : tt(`Разделов: ${N}`, `Sections: ${N}`));
  // 07.12.2026: без инструкции «Откройте раздел…»; открытие раздела не засчитывается — только кнопка в конце раздела
  const label = (on) => (on ? tt('Снять отметку', 'Remove the mark') : tt('Отметить как прочитанное', 'Mark as read'));
  el.innerHTML = `<div class="row between ag-prog"><b data-prog aria-live="polite">${esc(head())}</b>${signedIn && done.size === N ? `<span class="pill mint">${esc(tt('Всё прочитано', 'All read'))}</span>` : ''}</div>
    ${signedIn ? ''
      : `<p class="small muted" style="margin:0">${esc(tt('Читать можно без входа. Чтобы отметки прочтения сохранились, войдите — они понадобятся перед первой подачей работы.', 'You can read without signing in. Sign in to save your reading marks — you will need them before your first submission.'))} <a href="${u('/login?next=' + encodeURIComponent(location.pathname.slice(u('').length) || '/artist/criteria'))}">${esc(tt('Войти', 'Sign in'))}</a></p>`}
    <div class="stack" style="gap:8px">${d.sections.map((s, i) => `<details class="chapter ${done.has(s.key) ? 'read' : ''}" data-sec="${esc(s.key)}" id="c-${esc(s.key)}">
      <summary><span class="state" aria-hidden="true">${done.has(s.key) ? icons.check : ''}</span><span class="grow"><b>${esc(s.title)}</b>${signedIn ? `<br><span class="small muted" data-st>${esc(done.has(s.key) ? tt('Прочитано', 'Read') : tt('Не прочитано', 'Not read'))}</span>` : ''}</span></summary>
      <div class="ch-body">${s.audio ? `<audio controls preload="none" src="${esc(u(s.audio))}"></audio>` : ''}${bodyHtml(s.paragraphs)}
        <p class="small" style="margin:10px 0 0"><a href="${u('/artist/guide#' + s.guide)}"${compact ? ' target="_blank" rel="noopener"' : ''}>${esc(tt('Подробнее в гайде', 'More in the guide'))}</a></p>
        ${signedIn ? `<div class="row" style="margin-top:10px"><button class="btn ${done.has(s.key) ? 'light' : 'yellow'} sm" type="button" data-read="${esc(s.key)}">${esc(label(done.has(s.key)))}</button></div>
          <p class="form-error small ch-err" role="alert" data-rerr></p>` : ''}
      </div></details>`).join('')}</div>`;
  const saving = new Set(); // повторное нажатие во время сохранения ничего не делает (отметка ставится один раз)
  el.querySelectorAll('[data-read]').forEach((b) => b.addEventListener('click', async () => {
    const key = b.dataset.read; if (saving.has(key)) return;
    const on = !done.has(key); saving.add(key); b.disabled = true; b.setAttribute('aria-busy', 'true');
    const er = b.closest('.ch-body').querySelector('[data-rerr]'); er.textContent = '';
    let r;
    try { r = await api(`/api/author/criteria/${encodeURIComponent(key)}`, { method: 'PUT', body: { read: on } }); }
    catch (x) { // причина и повтор — тем же нажатием
      saving.delete(key); b.disabled = false; b.removeAttribute('aria-busy');
      er.textContent = `${tt('Отметка не сохранилась', 'The mark was not saved')}: ${errorText(x)} ${tt('Нажми кнопку ещё раз.', 'Press the button again.')}`; return;
    }
    saving.delete(key); b.removeAttribute('aria-busy');
    if (on) done.add(key); else done.delete(key);
    d.progress = r.progress;
    const det = b.closest('details'); det.classList.toggle('read', on);
    det.querySelector('.state').innerHTML = on ? icons.check : '';
    det.querySelector('[data-st]').textContent = on ? tt('Прочитано', 'Read') : tt('Не прочитано', 'Not read');
    b.className = `btn ${on ? 'light' : 'yellow'} sm`; b.disabled = false;
    b.textContent = label(on);
    el.querySelector('[data-prog]').textContent = head();
    const pill = el.querySelector('.ag-prog .pill'); if (done.size === N && !pill) el.querySelector('.ag-prog').insertAdjacentHTML('beforeend', `<span class="pill mint">${esc(tt('Всё прочитано', 'All read'))}</span>`); else if (done.size < N && pill) pill.remove();
    // без всплывающего сообщения: жёлтая галочка, «Прочитано» у раздела и счётчик (его объявляет экранный диктор)
    if (on) { det.open = false; det.scrollIntoView({ block: 'nearest' }); det.querySelector('summary').focus({ preventScroll: true }); }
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
  wireGuideActions(ctx.main);
  mountSections(ctx.main.querySelector('#secs'), d, { onChange: drawAfter });
  drawAfter(p);
  const h = /^#c-([a-z]+)$/.exec(location.hash); if (h) { const det = ctx.main.querySelector(`#c-${h[1]}`); if (det) { det.open = true; requestAnimationFrame(() => det.scrollIntoView({ block: 'start' })); } }
}

// ---------- полный гайд ----------
// Якоря частей (11.12.2026): #part-1 … #part-3 — то же, что #g-1 … #g-3; критерии — #g-2-1 … #g-2-9 (на них ведут причины решений).
const PART_ALIAS = /^part-([1-3])$/;
function blocksHtml(blocks, parts) {
  let html = ''; let list = [];
  const flush = () => { if (list.length) { html += `<ul class="ag-list">${list.join('')}</ul>`; list = []; } };
  const idAttr = (b) => (b.id ? ` id="${esc(b.id)}" tabindex="-1"` : '');
  for (const b of blocks) {
    if (b.t === 'li') { list.push(`<li>${esc(b.text)}</li>`); continue; }
    flush();
    if (b.t === 'title') html += `<h1 class="ag-title">${esc(b.text)}</h1>`;
    else if (b.t === 'toc') html += `<nav class="toc ag-toc" aria-label="${esc(tt('Содержание', 'Contents'))}"><b>${esc(tt('Содержание', 'Contents'))}</b><ol>${parts.map((x) => `<li><a href="#${esc(x.id)}" data-anchor="${esc(x.id)}">${esc(x.text)}</a></li>`).join('')}</ol></nav>`;
    else if (b.t === 'h2') { const m = /^g-([1-3])$/.exec(b.id || ''); html += `${m ? `<span class="ag-alias" id="part-${m[1]}"></span>` : ''}<h2 class="ag-part"${idAttr(b)}>${esc(b.text)}</h2>`; }
    else if (b.t === 'h3') html += `<h3${idAttr(b)}>${esc(b.text)}</h3>`;
    else if (b.t === 'h4') html += `<h4${idAttr(b)}>${esc(b.text)}</h4>`;
    else if (b.t === 'h5') html += `<h5>${esc(b.text)}</h5>`;
    else if (b.t === 'img') html += `<figure class="ag-fig"><img src="${u('/guide/authors/ship.jpg')}" alt="${esc(tt('Карта «Корабль в офисе»', 'The card “A ship in the office”'))}" loading="lazy"></figure>`;
    else if (b.t === 'workshops') html += `<p class="ag-cta"><a class="btn yellow" href="${u('/workshops')}">${esc(tt('Хочу на онлайн занятие', 'I want to join an online workshop'))}</a></p>`;
    else if (b.t === 'submit') html += `<div class="ag-cta"><a class="btn yellow" href="${u('/artist/submit')}">${esc(tt('Предложить работу', 'Suggest a work'))}</a>
      <p class="small muted" style="margin:0">${esc(tt('Статус работы появится в кабинете автора.', 'The status of the work will appear in the author space.'))}</p></div>`;
    else html += `<p>${esc(b.text)}</p>`;
  }
  flush();
  return html;
}
/** Переход по якорю после отрисовки (в том числе из причины решения куратора), с учётом закреплённой шапки. */
function wireAnchors(ctx) {
  const go = (id, smooth) => {
    const m = PART_ALIAS.exec(id || ''); if (m) id = `g-${m[1]}`;
    const el = id && ctx.main.querySelector('#' + CSS.escape(id));
    if (el) { el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' }); el.focus({ preventScroll: true }); }
  };
  ctx.main.querySelectorAll('[data-anchor]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); history.replaceState(history.state, '', '#' + a.dataset.anchor); go(a.dataset.anchor, true); }));
  if (location.hash.length > 1) {
    let id = ''; try { id = decodeURIComponent(location.hash.slice(1)); } catch { /* испорченный якорь */ }
    requestAnimationFrame(() => go(id, false));
    const img = ctx.main.querySelector('.ag-fig img'); if (img && !img.complete) img.addEventListener('load', () => go(id, false), { once: true });
  }
}

export async function guide(ctx) {
  loading(ctx.main);
  let g;
  try { g = await api('/api/author/guide'); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const parts = g.blocks.filter((b) => b.t === 'h2');
  ctx.main.innerHTML = `<div class="wrap page narrow stack ag-page ag-guide">
    ${guideTopHtml()}
    ${lang === 'en' ? `<p class="notice small">${esc('The full guide is available in Russian.')}</p>` : ''}
    <article class="ag-doc">${blocksHtml(g.blocks, parts)}</article></div>`;
  wireGuideActions(ctx.main);
  wireAnchors(ctx);
}

// ---------- «Критерии отбора»: часть 2 гайда «Какие работы мы ищем?» (11.12.2026) ----------
// Все 9 критериев с пояснениями и примерами; полный гайд — отдельным действием. Якоря — те же, что в полном гайде.
export async function criteriaPart(ctx) {
  loading(ctx.main);
  let g;
  try { g = await api('/api/author/guide'); } catch (e) { return failed(ctx.main, e, ctx.rerender); }
  if (!ctx.alive()) return;
  const i0 = g.blocks.findIndex((b) => b.t === 'h2' && b.id === 'g-2');
  const i1 = g.blocks.findIndex((b, i) => i > i0 && b.t === 'h2');
  const part = i0 < 0 ? [] : g.blocks.slice(i0 + 1, i1 < 0 ? undefined : i1);
  const items = part.filter((b) => b.t === 'h3' && /^g-2-\d$/.test(b.id || ''));
  ctx.main.innerHTML = `<div class="wrap page narrow stack ag-page ag-guide ag-crit">
    <div class="page-head"><p class="eyebrow">${esc(tt('Критерии отбора · Гайд для авторов, часть 2', 'Selection criteria · Author guide, part 2'))}</p>
      <h1 id="g-2" tabindex="-1"><span class="ag-alias" id="part-2"></span>${esc(tt('Какие работы мы ищем?', 'What works are we looking for?'))}</h1></div>
    <div class="ag-dl">${guideActionsHtml()}</div>
    ${lang === 'en' ? `<p class="notice small">${esc('The guide is available in Russian.')}</p>` : ''}
    <nav class="toc ag-toc" aria-label="${esc(tt('Критерии', 'Criteria'))}"><b>${esc(tt('Критерии', 'Criteria'))}</b><ol class="ag-toc-plain">${items.map((x) => `<li><a href="#${esc(x.id)}" data-anchor="${esc(x.id)}">${esc(x.text)}</a></li>`).join('')}</ol></nav>
    <article class="ag-doc">${blocksHtml(part, [])}</article>
    <div class="ag-dl">${guideActionsHtml()}</div></div>`;
  wireGuideActions(ctx.main);
  wireAnchors(ctx);
}
