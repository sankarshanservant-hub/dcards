'use strict';
// Открытые тексты для фасилитаторов (docs/guide/*.md): краткое руководство (переключатель «Коротко» в курсе) и
// «Dialogue Flow с приложением» (страница /facilitator/with-app). Markdown разбирается в те же блоки, что и .docx курса:
// h — подзаголовок, p — абзац, li/ol — пункт списка, note — пояснение курсивом, table — таблица. Разметка внутри строки —
// только **жирный**; браузер экранирует текст и потом выделяет жирное.
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', 'docs', 'guide');
const NAMES = { short: 'short', 'with-app': 'with-app' };
const LANGS = ['ru', 'en'];

function parse(md) {
  const out = { title: '', intro: [], chapters: [] };
  let blocks = out.intro; let para = null; let table = null;
  const flush = () => { para = null; table = null; };
  const add = (b) => { blocks.push(b); return b; };
  for (const raw of String(md).replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd();
    const t = line.trim();
    if (!t || /^---+$/.test(t)) { flush(); continue; }
    let m;
    if ((m = /^# (.+)$/.exec(t))) { out.title = m[1].trim(); flush(); continue; }
    if ((m = /^## (.+)$/.exec(t))) { const ch = { title: m[1].trim(), num: Number((/^(\d+)\./.exec(m[1]) || [])[1]) || null, blocks: [] }; out.chapters.push(ch); blocks = ch.blocks; flush(); continue; }
    if ((m = /^#{3,4} (.+)$/.exec(t))) { add({ t: 'h', text: m[1].trim() }); flush(); continue; }
    if (t.startsWith('|')) {
      const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      if (!table) { para = null; table = add({ t: 'table', head: cells, rows: [] }); } else table.rows.push(cells);
      continue;
    }
    table = null;
    if ((m = /^[-*] (?:\[[ x]\] )?(.+)$/.exec(t))) { para = add({ t: 'li', text: m[1] }); continue; }
    if ((m = /^\d+\. (.+)$/.exec(t))) { para = add({ t: 'ol', text: m[1] }); continue; }
    // продолжение абзаца или пункта на следующей строке (перенос в файле)
    if (para) { para.text += ' ' + t; continue; }
    if (/^\*[^*]/.test(t)) { para = add({ t: 'note', text: t }); continue; }
    para = add({ t: 'p', text: t });
  }
  // незакрытый курсив (пояснение в несколько строк) — убираем звёздочки по краям
  const clean = (b) => { if (b.t === 'note') b.text = b.text.replace(/^\*|\*$/g, '').trim(); return b; };
  out.intro.forEach(clean); out.chapters.forEach((c) => c.blocks.forEach(clean));
  return out;
}

const cache = new Map();
/** Текст по имени и языку; нет файла на этом языке — русский. null — нет такого текста. */
function load(name, lang) {
  const base = NAMES[name]; if (!base) return null;
  const l = LANGS.includes(lang) ? lang : 'ru';
  const key = base + '.' + l;
  if (!cache.has(key)) {
    let md = null;
    for (const x of [l, 'ru']) { try { md = fs.readFileSync(path.join(DIR, `${base}.${x}.md`), 'utf8'); break; } catch { /* нет такого языка */ } }
    cache.set(key, md == null ? null : { ...parse(md), lang: l });
  }
  return cache.get(key);
}

module.exports = { parse, load };
