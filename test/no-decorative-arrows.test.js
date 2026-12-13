// Правило 7 CLAUDE.md (13.12.2026): без декоративных стрелок «→», «›» и шевронов в кнопках и строках перехода. Нажимаема вся
// строка. Остаются стрелки со своей функцией: «назад», перелистывание карты (иконки chevronLeft/Right у кнопок с aria-label),
// стрелки внутри пошаговых подсказок («Поделиться → На экран «Домой»») и в данных («было → стало»).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const files = [];
(function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(js|html)$/.test(f.name)) files.push(p); } })(path.join(__dirname, '..', 'public', 'js'));

const BAD = [
  [/<span[^>]*>\s*(→|›|&rarr;|&rsaquo;|❯)\s*<\/span>/, 'стрелка отдельным элементом в конце строки'],
  [/\s(→|›)<\/(a|button)>/, 'стрелка в конце текста ссылки или кнопки'],
  [/\s(→|›)'\s*[,)]/, 'стрелка в конце подписи tt(…)'],
  [/\$\{ic\.(arrow|arrowRight|next)\}/, 'значок-стрелка вправо в кнопке'],
];
test('нет декоративных стрелок в кнопках и строках перехода', () => {
  const found = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      for (const [re, why] of BAD) if (re.test(line)) found.push(`${path.relative(process.cwd(), f)}:${i + 1} — ${why}`);
    });
  }
  assert.deepEqual(found, [], 'декоративные стрелки (CLAUDE.md, правило 7):\n' + found.join('\n'));
});
