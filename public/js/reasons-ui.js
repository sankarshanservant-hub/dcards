// Причины решения по работе (03.12.2026): единый справочник с сервера (/api/reasons) — у куратора, в результате для автора
// и на странице /artist/reasons. Текст причин утверждён на русском; ссылки ведут в полный гайд к нужному разделу.
import { esc, tt, u, api } from './util.js';

let cache = null;
export async function loadReasons() { if (!cache) cache = (await api('/api/reasons')).reasons; return cache; }
/** Ссылки «Подробнее в гайде» — по одной на каждый указанный раздел. */
export const guideLinks = (guide) => (guide && guide.length ? `<span class="rs-guide">${esc(tt('Подробнее в гайде:', 'More in the guide:'))} ${guide.map((g) => `<a href="${u('/artist/guide#' + encodeURIComponent(g.anchor))}">${esc(g.label)}</a>`).join(', ')}</span>` : '');
/** Причины из решения: номер, название, пояснение, ссылки в гайд. Прежние критерии (до 03.12.2026) — как были, с пометкой. */
export function reasonsHtml(list) {
  if (!list || !list.length) return '';
  return `<ul class="rs-list">${list.map((c) => (c.legacy || !c.title
    ? `<li><span class="rs-n">${c.number}</span><span class="rs-b"><span>${esc(c.text)}</span> <span class="pill">${esc(tt('прежний критерий', 'earlier criterion'))}</span></span></li>`
    : `<li><span class="rs-n">${c.number}</span><span class="rs-b"><b>${esc(c.title)}</b><span>${esc(c.text)}</span>${guideLinks(c.guide)}</span></li>`)).join('')}</ul>`;
}
const safeHttp = (s) => { try { const x = new URL(s); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };
const imgs = (list) => (list && list.length ? `<div class="rs-files">${list.map((f) => `<a href="${esc(u(f.full))}" target="_blank" rel="noopener"><img src="${esc(u(f.thumb))}" alt="" loading="lazy"></a>`).join('')}</div>` : '');
export const filesHtml = imgs;
/** Подробности решения: источник сходства (ссылка, изображение), пояснение визуальной проблемы, приложенные изображения. */
export function detailsHtml(d) {
  if (!d) return '';
  const url = d.sourceUrl ? safeHttp(d.sourceUrl) : '';
  return `${url || (d.sourceFiles && d.sourceFiles.length) ? `<div class="rs-src small"><b>${esc(tt('Источник сходства:', 'Source of the similarity:'))}</b> ${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>` : ''}${imgs(d.sourceFiles)}</div>` : ''}
    ${d.visualNote ? `<p class="small" style="margin:4px 0 0"><b>${esc(tt('Что с визуальной стороной:', 'About the visuals:'))}</b> ${esc(d.visualNote)}</p>` : ''}
    ${d.files && d.files.length ? imgs(d.files) : ''}`;
}
/** Выбор причин: список с номерами и пояснениями. */
export function pickerHtml(reasons, name = 'reason') {
  return `<div class="rs-pick">${reasons.map((r) => `<label class="rs-opt"><input type="checkbox" name="${name}" value="${r.n}"><span class="rs-n">${r.n}</span><span class="rs-b"><b>${esc(r.title)}</b><span class="small muted">${esc(r.text)}</span></span></label>`).join('')}</div>`;
}
export const pickedNumbers = (root, name = 'reason') => [...root.querySelectorAll(`input[name=${name}]:checked`)].map((x) => Number(x.value));
/** Загрузка изображений к работе → id файлов (сервер проверяет тип по содержимому). */
export async function uploadFiles(workId, fileList) {
  if (!fileList || !fileList.length) return [];
  const fd = new FormData(); for (const f of [...fileList].slice(0, 6)) fd.append('images', f, f.name);
  const r = await api(`/api/works/${workId}/files`, { method: 'POST', form: fd });
  return r.files.map((f) => f.id);
}

/** Страница справочника для авторов: открыта всем. */
export async function page(ctx) {
  let list;
  try { list = await loadReasons(); } catch { ctx.main.innerHTML = `<div class="wrap page narrow"><p class="empty">${esc(tt('Не удалось загрузить справочник.', 'Could not load the list.'))}</p></div>`; return; }
  if (!ctx.alive()) return;
  ctx.main.innerHTML = `<div class="wrap page narrow stack">
    <div class="page-head"><h1>${esc(tt('Причины решений кураторов', 'Reasons for curators’ decisions'))}</h1>
      <p class="sub">${esc(tt('Возвращая работу на доработку или отклоняя её, куратор выбирает причины из этого списка. Подробности — в полном гайде для авторов.', 'When returning or declining a work, a curator picks reasons from this list. Details are in the full guide for authors.'))}</p></div>
    ${reasonsHtml(list.map((r) => ({ number: r.n, title: r.title, text: r.text, guide: r.guide })))}
    <p class="small"><a href="${u('/artist/guide')}">${esc(tt('Полный гайд для авторов', 'Full guide for authors'))}</a></p></div>`;
}
