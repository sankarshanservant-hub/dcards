// Перенос заявок формата 15.12.2026 (расчёт по заявке: quoted, confirmed, done) в тираж: количество, владелец, город,
// комментарий, опубликованный расчёт и подтверждение сохраняются; «обработана» — действующая заявка; повторный запуск переноса
// ничего не копирует и уведомлений не шлёт. Перенос запускается дважды отдельными процессами на одной тестовой базе.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

test('перенос формата 15.12 в тираж — один раз, без копий и уведомлений', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dcards-prmig-'));
  try {
    const run = () => execFileSync(process.execPath, ['-e', "require('./server/db'); require('./server/print-requests');"],
      { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: dir, ADMIN_PASSWORD: 'test-password-long-enough' }, stdio: 'pipe' });
    run(); // создать схему текущего формата
    const d = new DatabaseSync(path.join(dir, 'dcards.sqlite'));
    // возвращаем таблицу к формату 15.12 (без тиражей) и кладём старые строки
    d.exec(`DROP TABLE print_runs; DROP INDEX IF EXISTS print_requests_run; DROP TABLE print_requests;
      CREATE TABLE print_requests (id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id), note TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','quoted','confirmed','done')), is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), count INTEGER, country TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '', comment TEXT NOT NULL DEFAULT '', updated_at TEXT, contact_email TEXT, visitor TEXT, op_key TEXT,
        price_per_deck INTEGER, delivery_price INTEGER, total INTEGER, quote_version INTEGER NOT NULL DEFAULT 0,
        pub_price INTEGER, pub_delivery INTEGER, pub_total INTEGER, quote_published_at TEXT, confirmed_at TEXT, confirmed_total INTEGER);
      INSERT INTO users (id, email, name, last_login_at) VALUES (10, 'mig-a@example.org', 'Перенос А', '2026-12-01T00:00:00Z'),
        (11, 'mig-b@example.org', 'Перенос Б', '2026-12-01T00:00:00Z'), (12, 'mig-c@example.org', 'Перенос В', '2026-12-01T00:00:00Z'),
        (13, 'mig-d@example.org', 'Перенос Г', '2026-12-01T00:00:00Z');
      INSERT INTO print_requests (user_id, status, count, country, city, comment) VALUES (10, 'done', 2, 'Россия', 'Москва', 'обработана');
      INSERT INTO print_requests (user_id, status, count, country, city, pub_price, pub_delivery, pub_total, quote_version) VALUES (11, 'quoted', 4, 'Россия', 'Тверь', 1400, 400, 6000, 1);
      INSERT INTO print_requests (user_id, status, count, country, city, pub_price, pub_delivery, pub_total, quote_version, confirmed_at, confirmed_total)
        VALUES (12, 'confirmed', 5, 'Таиланд', 'Чиангмай', 1300, 900, 7400, 1, '2026-12-15T10:00:00Z', 7400);
      INSERT INTO print_requests (user_id, status, count, country, city, pub_price, pub_delivery, pub_total, quote_version, confirmed_at, confirmed_total)
        VALUES (13, 'done', 1, 'Россия', 'Пермь', 1400, 300, 1700, 1, '2026-12-15T11:00:00Z', 1700);`);
    const notif0 = d.prepare('SELECT COUNT(*) AS n FROM notifications').get().n;
    d.close();
    run(); run(); // перенос и его повтор
    const e = new DatabaseSync(path.join(dir, 'dcards.sqlite'));
    const rows = e.prepare('SELECT user_id, status, legacy_status, count, city, comment, run_id, agreed_price, pub_total, confirmed_total FROM print_requests ORDER BY user_id').all();
    assert.equal(rows.length, 4, 'без копий');
    assert.equal(e.prepare('SELECT COUNT(*) AS n FROM print_runs').get().n, 1);
    const by = Object.fromEntries(rows.map((r) => [r.user_id, r]));
    assert.equal(by[10].status, 'new'); assert.equal(by[10].legacy_status, 'done'); assert.equal(by[10].comment, 'обработана');
    assert.equal(by[11].status, 'new'); assert.equal(by[11].legacy_status, 'quoted'); assert.equal(by[11].pub_total, 6000, 'расчёт 15.12 сохранён');
    assert.equal(by[12].status, 'confirmed'); assert.equal(by[12].agreed_price, 1300); assert.equal(by[12].confirmed_total, 7400);
    assert.equal(by[13].status, 'confirmed'); assert.equal(by[13].legacy_status, 'done'); assert.equal(by[13].agreed_price, 1400);
    assert.ok(rows.every((r) => r.run_id === 1));
    assert.equal(e.prepare('SELECT COUNT(*) AS n FROM notifications').get().n, notif0, 'без уведомлений');
    e.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
