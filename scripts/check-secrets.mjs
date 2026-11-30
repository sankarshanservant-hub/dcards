// Проверка на секреты в исходниках и в готовой сборке (аудит безопасности 19.11.2026, этап 4 п. 29, П3).
// Запускается из `npm run build` после сборки: ищет в файлах git (отслеживаемых и новых, не из .gitignore) и в dist/
// то, что нельзя публиковать: закрытые ключи (SSH, TLS, PGP, ключ сервисного аккаунта Google), ключи и токены AWS, Google,
// GitHub, Slack, Telegram-бота, Stripe, Anthropic/OpenAI, Яндекса и присваивания вида password=… / secret: … со
// случайным значением. Найденное — ошибка: сборка (и выкладка) останавливается.
//
// Осознанное исключение (публичный ключ браузерного API, пример в документации) — data/secrets-allow.json:
//   { "allow": [ { "file": "src/lib/maps.ts", "rule": "google-api-key", "fingerprint": "1a2b3c4d5e6f", "reason": "…" } ] }
// file — путь от корня репозитория (dist/… для сборки, * — любая часть пути между «/», ** — любая глубина);
// fingerprint — первые 12 знаков sha256 найденного (печатает эта проверка; сам секрет в список не пишем); без fingerprint —
// любое совпадение правила в этом файле. reason обязателен.
//
// Запуск отдельно: node scripts/check-secrets.mjs [--no-dist] [--dist=папка сборки, по умолчанию dist] [--allow=путь]
// Один и тот же файл — в HareKrishna, avadhut-archive, dcards, dhatu-yantram и Gauranga: правьте все копии вместе.
import { readFileSync, readdirSync, statSync, existsSync, lstatSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const ROOT = process.cwd();
const ALLOW_FILE = (args.find((a) => a.startsWith('--allow=')) || '').slice(8) || 'data/secrets-allow.json';
const SCAN_DIST = !args.includes('--no-dist');
const DIST = ((args.find((a) => a.startsWith('--dist=')) || '').slice(7) || 'dist').replace(/\/+$/, '');
const MAX_BYTES = 32 * 1024 * 1024; // больше — пропускаем (и говорим об этом): такие файлы — выгрузки данных, не код

// Двоичные файлы — не читаем (картинки, шрифты, звук, архивы, PDF).
const BINARY = new Set(('png jpg jpeg gif webp avif ico bmp tif tiff heic psd ai eps woff woff2 ttf otf eot mp3 m4a m4b aac ogg ' +
  'opus wav flac mp4 m4v mov webm mkv avi zip gz tgz xz bz2 7z rar br zst pdf epub fb2z doc docx xls xlsx ppt pptx odt ods ' +
  'wasm pf_meta pf_fragment pf_index pf_filter sqlite db bin exe dll so dylib jar class pyc').split(' ').map((e) => '.' + e));

// Правила. id — для исключений; re — глобальное регулярное выражение; check — дополнительная проверка совпадения.
const RULES = [
  { id: 'private-key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g },
  { id: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g },
  { id: 'google-oauth-secret', re: /\bGOCSPX-[0-9A-Za-z_-]{28}\b/g },
  { id: 'google-oauth-token', re: /\bya29\.[0-9A-Za-z_-]{30,}/g },
  { id: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,})\b/g },
  { id: 'slack-token', re: /\bxox[abposr]-[0-9A-Za-z-]{10,}/g },
  { id: 'slack-webhook', re: /https:\/\/hooks\.slack\.com\/services\/T[0-9A-Z]+\/B[0-9A-Z]+\/[0-9A-Za-z]{20,}/g },
  { id: 'telegram-bot-token', re: /\b\d{8,10}:AA[0-9A-Za-z_-]{33}(?![0-9A-Za-z_-])/g },
  { id: 'stripe-key', re: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/g },
  { id: 'anthropic-key', re: /\bsk-ant-[0-9A-Za-z_-]{20,}/g },
  { id: 'openai-key', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}T3BlbkFJ[A-Za-z0-9_-]{20,}/g },
  { id: 'yandex-oauth-token', re: /\by0_[0-9A-Za-z_-]{50,}/g },
  { id: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: 'cloudflare-api-token', re: /\b(?:CF|CLOUDFLARE)_API_TOKEN\s*[=:]\s*['"]?[A-Za-z0-9_-]{40}\b/g },
  // присваивание секрета: password = "…", "client_secret": "…", apiKey: '…' — значение длинное и случайное
  {
    id: 'generic-secret',
    re: /\b(?:[a-z0-9_]*(?:password|passwd|secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|private[_-]?key)[a-z0-9_]*)["']?\s*[:=]\s*["'`]([^"'`\s]{16,200})["'`]/gi,
    check: (m) => looksRandom(m[1]),
  },
  // то же без кавычек — только в файлах настроек и скриптах оболочки (.env, .sh, .conf, .yml…): ADMIN_PASSWORD=…
  {
    id: 'generic-secret',
    files: /(?:^|\/)(?:\.env[^/]*|\.dev\.vars|[^/.]+|[^/]+\.(?:env|sh|bash|conf|cfg|ini|toml|ya?ml|properties|service))$/i,
    re: /\b(?:[a-z0-9_]*(?:password|passwd|secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|private[_-]?key)[a-z0-9_]*)\s*[:=]\s*([A-Za-z0-9+/=_.~-]{16,200})(?=[\s;,#]|$)/gim,
    check: (m) => looksRandom(m[1]),
  },
];

/** Значение похоже на настоящий секрет: длинное, разнообразное (энтропия), с буквами и цифрами, не заглушка и не код. */
function looksRandom(v) {
  if (/^(?:\$\{|\{\{|<|%|process\.env|import\.meta|env\.)/.test(v)) return false;
  if (/example|placeholder|changeme|your[_-]|xxxx|\*\*\*|dummy|test|sample|redacted/i.test(v)) return false;
  if (/^[a-z]+(?:[._/-][a-z]+)*$/i.test(v)) return false; // слова через точку/дефис: «config.secret», «my-api-key»
  if (/^https?:\/\//.test(v)) return false;
  if (!/[a-z]/i.test(v) || !/\d/.test(v)) return false;
  const freq = {};
  for (const c of v) freq[c] = (freq[c] || 0) + 1;
  let h = 0;
  for (const c in freq) { const p = freq[c] / v.length; h -= p * Math.log2(p); }
  return h >= 3.5;
}

// ── исключения ──
let allow = [];
if (existsSync(ALLOW_FILE)) {
  const raw = JSON.parse(readFileSync(ALLOW_FILE, 'utf8'));
  allow = (raw.allow || []).map((a, i) => {
    if (!a.file || !a.rule || !a.reason) throw new Error(`check-secrets: ${ALLOW_FILE}, запись ${i + 1}: нужны file, rule и reason`);
    const re = new RegExp('^' + a.file.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\0').replace(/\*/g, '[^/]*').replace(/\0/g, '.*') + '$');
    return { ...a, re, used: false };
  });
}
const allowed = (file, rule, fp) => {
  const a = allow.find((x) => x.rule === rule && x.re.test(file) && (!x.fingerprint || fp.startsWith(x.fingerprint)));
  if (a) a.used = true;
  return !!a;
};

// ── список файлов ──
function gitFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 });
    return out.toString('utf8').split('\0').filter(Boolean);
  } catch {
    return null;
  }
}
function* walk(dir) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) { if (n !== 'node_modules' && n !== '.git') yield* walk(p); } else yield p;
  }
}

const findings = [];
let scanned = 0, bytes = 0;
const skipped = [];
const fingerprint = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);
const mask = (s) => (s.length <= 8 ? s.slice(0, 2) : s.slice(0, 6)) + '…' + `(${s.length} зн.)`;

function scan(file) {
  const ext = extname(file).toLowerCase();
  if (BINARY.has(ext)) return;
  let st;
  try { st = statSync(file); } catch { return; } // удалён, но ещё в индексе git
  if (!st.isFile()) return;
  if (st.size > MAX_BYTES) { skipped.push(`${file} (${(st.size / 1048576).toFixed(0)} МБ)`); return; }
  const buf = readFileSync(file);
  if (buf.subarray(0, 8000).includes(0)) return; // двоичный
  const text = buf.toString('utf8');
  scanned++; bytes += buf.length;
  for (const r of RULES) {
    if (r.files && !r.files.test(file)) continue;
    r.re.lastIndex = 0;
    let m;
    while ((m = r.re.exec(text))) {
      if (r.check && !r.check(m)) continue;
      const hit = m[1] || m[0];
      const fp = fingerprint(hit);
      if (allowed(file, r.id, fp)) continue;
      const line = text.slice(0, m.index).split('\n').length;
      findings.push(`${file}:${line}: ${r.id} ${mask(hit)} — fingerprint ${fp}`);
    }
  }
}

const files = gitFiles();
if (files) {
  for (const f of files) if (!f.startsWith(DIST + '/')) scan(f);
} else {
  for (const f of walk('.')) { const r = relative(ROOT, f).replace(/\\/g, '/'); if (!r.startsWith(DIST + '/')) scan(r); }
}
const srcCount = scanned;
if (SCAN_DIST && existsSync(DIST)) for (const f of walk(DIST)) scan(relative(ROOT, f).replace(/\\/g, '/'));

const unused = allow.filter((a) => !a.used);
for (const s of skipped) console.log(`check-secrets: пропущен большой файл ${s}`);
for (const a of unused) console.log(`check-secrets: исключение не понадобилось — ${a.file} (${a.rule}); если секрета там больше нет, уберите запись из ${ALLOW_FILE}`);
if (findings.length) {
  console.error(`check-secrets: найдено похожее на секрет (${findings.length}):`);
  for (const f of findings) console.error('  ' + f);
  console.error(`Настоящий секрет — убрать из файла, сменить (он уже мог попасть в git-историю или на сайт) и хранить на сервере (/etc/*.env)` +
    ` или в секретах GitHub/Cloudflare. Не секрет (публичный ключ, пример) — запись в ${ALLOW_FILE} с fingerprint и причиной.`);
  process.exit(1);
}
console.log(`check-secrets: ${srcCount} файлов репозитория` + (SCAN_DIST && existsSync(DIST) ? ` и ${scanned - srcCount} файлов ${DIST}/` : '') +
  ` (${(bytes / 1048576).toFixed(0)} МБ) — секретов не найдено`);
