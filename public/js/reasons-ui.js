// Причины решения по работе (03.12.2026): единый справочник с сервера (/api/reasons) — у куратора, в результате для автора
// и на странице /artist/reasons. Текст причин утверждён на русском; ссылки ведут в полный гайд к нужному разделу.
import { esc, tt, u, api } from './util.js';

// Английский перевод справочника — по смыслу утверждённого русского текста (показывается только в английском интерфейсе).
const EN = {
  1: ['The subject does not fit the collection', 'The scene touches on themes that do not fit the collection.'],
  2: ['Copying another work or character', 'Another author’s work or character can be recognised in the illustration.'],
  3: ['Possible copying', 'There is a resemblance to another author’s work. Tell us how the illustration was made and attach the source files.'],
  4: ['The scene is too literal', 'The metaphorical meaning is hard to catch.'],
  5: ['The image is hard to connect with human experience', 'It is not yet easy to feel what experiences, relationships or life situations the image conveys.'],
  6: ['The card needs an explanation', 'For the image to resonate, it needs a hint from the author or a key to a symbol.'],
  7: ['The meaning is too one-sided', 'The image leaves almost no room for other readings.'],
  8: ['An overloaded scene', 'Several different ideas compete for attention, and the main story gets lost behind them.'],
  9: ['A hidden detail adds no meaning', 'The scene is built around finding a hidden detail, but the find does not change how it is understood.'],
  10: ['The card suggests a ready conclusion', 'The image contains an obvious moral, direct advice or a ready-made solution.'],
  11: ['No hero in the scene', 'There is no character in the image and no hint of one.'],
  12: ['The hero is not connected to the scene', 'If the hero were removed, the meaning of the scene would hardly change.'],
  13: ['Not enough visual expressiveness', 'Shapes, colours or textures do not yet come together into a whole image that invites a closer look.'],
  14: ['Not enough of a bright aftertaste', 'The scene needs more room for hope or inspiration.'],
  15: ['No hand-made feel', 'The illustration looks like a photograph, a 3D image or obvious AI generation.'],
  16: ['The composition does not support the idea', 'Because of how the elements are placed, it is hard to see what matters in the scene and how its parts connect.'],
  17: ['Extra details distract', 'Some details draw attention without adding anything to the scene.'],
  18: ['Important details are hard to see', 'At card size, what the meaning rests on gets lost.'],
  19: ['Colour, light or effects need work', 'Important details get lost, the scene is hard to look at, or its mood changes.'],
  20: ['Text over the image', 'The lettering reads as a caption, an explanation or a separate message.'],
  21: ['Generation errors', 'Random distortions are visible in the picture.'],
  22: ['AI texture', 'Repeating strokes, ripples or smudges.'],
  23: ['The image is not sharp', 'Blur, pixelation or compression artefacts are visible.'],
  24: ['Wrong proportions or distortion', 'Check that the card is vertical, in 7 : 12 proportions, and that the picture was not stretched or squeezed when fitting it.'],
  25: ['Wrong file format, size or weight', 'A JPEG or PNG up to 10 MB in 7 : 12 proportions is needed — you can choose the right part of the image when uploading.'],
  26: ['The way of making is not stated', 'Say how the illustration was made — by hand, in a program, with AI or several ways.'],
};
const LABEL_EN = { 'Скрытые детали и новые смыслы': 'Hidden details and new meanings', 'Текст на карте': 'Text on the card', 'Живая фактура': 'Living texture',
  'Проверка перед отправкой': 'Check before sending', 'Формат карты в цифровом виде': 'Digital card format', 'Технические требования для онлайн-галереи': 'Technical requirements for the online gallery', 'Что отправить для добавления работы в онлайн-галерею': 'What to send to add a work to the online gallery' };
const enLabel = (l) => (tt('ru', 'en') === 'en' ? String(l).replace(/—\s*(.+)$/, (m, x) => '— ' + (LABEL_EN[x.trim()] || x)) : l);
const loc = (n, title, text) => (tt('ru', 'en') === 'en' && EN[n] ? { title: EN[n][0], text: EN[n][1] } : { title, text });

let cache = null;
export async function loadReasons() { if (!cache) cache = (await api('/api/reasons')).reasons; return cache; }
/** Ссылки «Подробнее в гайде» — по одной на каждый указанный раздел. */
export const guideLinks = (guide) => (guide && guide.length ? `<span class="rs-guide">${esc(tt('Подробнее в гайде:', 'More in the guide:'))} ${guide.map((g) => `<a href="${u('/artist/guide#' + encodeURIComponent(g.anchor))}">${esc(enLabel(g.label))}</a>`).join(', ')}</span>` : '');
/** Причины из решения: номер, название, пояснение, ссылки в гайд. Прежние критерии (до 03.12.2026) — как были, с пометкой. */
export function reasonsHtml(list) {
  if (!list || !list.length) return '';
  return `<ul class="rs-list">${list.map((c) => (c.legacy || !c.title
    ? `<li><span class="rs-n">${c.number}</span><span class="rs-b"><span>${esc(c.text)}</span> <span class="pill">${esc(tt('прежний критерий', 'earlier criterion'))}</span></span></li>`
    : (() => { const x = loc(c.number, c.title, c.text); return `<li><span class="rs-n">${c.number}</span><span class="rs-b"><b>${esc(x.title)}</b><span>${esc(x.text)}</span>${guideLinks(c.guide)}</span></li>`; })())).join('')}</ul>`;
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
  return `<div class="rs-pick">${reasons.map((r) => { const x = loc(r.n, r.title, r.text); return `<label class="rs-opt"><input type="checkbox" name="${name}" value="${r.n}"><span class="rs-n">${r.n}</span><span class="rs-b"><b>${esc(x.title)}</b><span class="small muted">${esc(x.text)}</span></span></label>`; }).join('')}</div>`;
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
