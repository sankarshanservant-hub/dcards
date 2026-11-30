// Проверка SQL: данные человека — только через «?», не вставкой в текст запроса.
// Запускается в `npm test`. Ищет в server/*.js строки-шаблоны с SQL (SELECT, INSERT, UPDATE, DELETE, WHERE…) и в них вставки
// `${…}`. Разрешены без записи:
//   - заглушки для списка: `${ids.map(() => '?').join(',')}`;
//   - КОНСТАНТЫ (`${NOW}`, `${ACTIVE}`) и готовые куски условий из своего кода: demoWhere(…), demoFilter(…), dw(…), visible(…),
//     totalSql(…), sql(alias);
//   - выбор между строками-литералами: `${showDemo ? '1=1' : 'is_demo = 0'}`.
// Всё остальное — ошибка, пока не записано в scripts/sql-allow.json с причиной (почему туда не может попасть ввод человека).
// Вставка в кавычках ('${…}') — ошибка всегда без записи: это значение, его место — «?».
//
// Запуск отдельно: node scripts/check-sql.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const ALLOW_FILE = 'scripts/sql-allow.json';
const DIRS = ['server'];
const SQL_WORD = /\b(SELECT|INSERT|UPDATE|DELETE|WHERE|PRAGMA|ALTER TABLE|CREATE TABLE|CREATE INDEX|DROP|REPLACE INTO)\b/;

const SAFE = [
  /^[A-Za-z_$][\w$.]*\.map\(\(\)\s*=>\s*'\?'\)\.join\('[ ,]*'\)$/, // заглушки ?,?,?
  /^[A-Z][A-Z0-9_]*$/, // константа
  /^(?:[\w$]+\.)?(?:demoWhere|demoFilter|dw|visible|totalSql|sql)\([^`$]*\)$/, // свои куски условий
  /^[\w$.!\s]+\?\s*'[^'$`]*'\s*:\s*'[^'$`]*'$/, // a ? 'x' : 'y'
  /^[\w$.!\s]+\?\s*'[^'$`]*'\s*:\s*[\w$.!\s]+\?\s*'[^'$`]*'\s*:\s*'[^'$`]*'$/, // a ? 'x' : b ? 'y' : 'z'
];

const allow = existsSync(ALLOW_FILE) ? JSON.parse(readFileSync(ALLOW_FILE, 'utf8')).allow || [] : [];
for (const [i, a] of allow.entries()) {
  if (!a.file || !a.expr || !a.reason) throw new Error(`check-sql: ${ALLOW_FILE}, запись ${i + 1}: нужны file, expr и reason`);
}
const used = new Set();

function files(dir) {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith('.js') || d.name.endsWith('.mjs') ? [join(dir, d.name)] : []);
}

// Вставки `${…}` верхнего уровня в шаблоне, начиная с позиции после «`»; возвращает [{expr, quoted, at}], конец шаблона.
function scanTemplate(src, i) {
  const out = []; let text = '';
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') { text += src.slice(i, i + 2); i += 2; continue; }
    if (ch === '`') return { out, text, end: i + 1 };
    if (ch === '$' && src[i + 1] === '{') {
      let depth = 1; let j = i + 2;
      while (j < src.length && depth) {
        const c = src[j];
        if (c === '`') { const inner = scanTemplate(src, j + 1); j = inner.end; continue; }
        if (c === "'" || c === '"') { const q = c; j++; while (j < src.length && src[j] !== q) j += src[j] === '\\' ? 2 : 1; j++; continue; }
        if (c === '{') depth++; else if (c === '}') depth--;
        j++;
      }
      out.push({ expr: src.slice(i + 2, j - 1).trim(), quoted: text.endsWith("'"), at: i });
      text += '\u0000'; i = j; continue;
    }
    text += ch; i++;
  }
  return { out, text, end: i };
}

const problems = [];
for (const file of DIRS.filter((d) => existsSync(d)).flatMap(files)) {
  const src = readFileSync(file, 'utf8');
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '/' && src[i + 1] === '/') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (ch === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 2; if (i < 2) break; continue; }
    if (ch === "'" || ch === '"') { const q = ch; i++; while (i < src.length && src[i] !== q && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1; i++; continue; }
    if (ch !== '`') { i++; continue; }
    const t = scanTemplate(src, i + 1);
    if (SQL_WORD.test(t.text)) {
      for (const p of t.out) {
        const line = src.slice(0, p.at).split('\n').length;
        const a = allow.find((x) => x.file === file && x.expr === p.expr);
        if (a) { used.add(a); continue; }
        if (!p.quoted && SAFE.some((re) => re.test(p.expr))) continue;
        problems.push(`${file}:${line}  \${${p.expr}}${p.quoted ? '  — в кавычках: это значение, его место — «?»' : ''}`);
      }
    }
    i = t.end;
  }
}

const stale = allow.filter((a) => !used.has(a));
if (stale.length) console.warn('check-sql: записи в ' + ALLOW_FILE + ' больше не нужны (удалите):\n  ' + stale.map((a) => `${a.file}  \${${a.expr}}`).join('\n  '));
if (problems.length) {
  console.error('check-sql: вставки в текст SQL-запроса. Данные человека — только через «?» (db.prepare(\'… WHERE id = ?\').get(id)).\n' +
    'Если вставка — имя столбца или кусок из своего кода, куда ввод попасть не может, — запись в ' + ALLOW_FILE +
    ' { "file", "expr", "reason" }.\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log('check-sql: вставки в SQL — только безопасные');
