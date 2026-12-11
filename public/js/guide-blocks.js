// Блоки открытых текстов для фасилитаторов (server/guide-texts.js) → HTML. Текст сначала экранируется, потом **жирное** → <b>,
// [текст](/путь) → ссылка внутри приложения (только свой путь: латиница, цифры, «/», «-», «_», «#»; адрес — через u()).
import { esc, u } from './util.js';

const inline = (t) => esc(t).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/\[([^\]]+)\]\((\/[a-z0-9/_#-]*)\)/g, (_, text, href) => `<a href="${u(href)}">${text}</a>`);

export function renderBlocks(blocks) {
  let html = ''; let list = null;
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const b of blocks || []) {
    const want = b.t === 'li' ? 'ul' : b.t === 'ol' ? 'ol' : null;
    if (want !== list) { close(); if (want) { html += `<${want}>`; list = want; } }
    if (want) { html += `<li>${inline(b.text)}</li>`; continue; }
    if (b.t === 'h') html += `<h4>${inline(b.text)}</h4>`;
    else if (b.t === 'note') html += `<p class="muted"><i>${inline(b.text)}</i></p>`;
    else if (b.t === 'table') html += `<div class="guide-table"><table><thead><tr>${b.head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    else html += `<p>${inline(b.text)}</p>`;
  }
  close();
  return html;
}
