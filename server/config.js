const path = require('path');

const root = path.resolve(__dirname, '..');
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const isProduction = process.env.NODE_ENV === 'production';

// Адрес, под которым живёт приложение: '/' или, например, '/dialogue-cards' (если сайт стоит в подпапке чужого домена).
const basePath = ('/' + (process.env.BASE_PATH || '').replace(/^\/+|\/+$/g, '')).replace(/^\/$/, '');

module.exports = {
  root,
  dataDir,
  mediaDir: path.join(dataDir, 'media'),
  port: Number(process.env.PORT || 3000),
  isProduction,
  basePath, // '' или '/prefix'
  // Пароль владельца проекта (вход «Владелец»). В продакшене обязателен и не короче MIN_ADMIN_PASSWORD символов:
  // более короткий на боевом сервере не принимается (вход по паролю выключен, при запуске — ошибка в журнале).
  adminPassword: process.env.ADMIN_PASSWORD || '',
  // 14 — длина пароля, который создаёт скрипт установки сервера (HareKrishna deploy/remote-setup.sh); ручной слабый не пройдёт.
  minAdminPassword: 14,
  // Публичный адрес сайта для ссылок, писем и QR (например https://example.org). Если пусто — берётся из запроса.
  publicUrl: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  // Демо-режим: тестовый переключатель ролей и показ писем на экране вместо отправки.
  // По умолчанию включён, кроме продакшена; DEMO_MODE=1 / 0 задаёт явно.
  // На боевом сервере демо выключено даже при DEMO_MODE=1 (аудит 19.11.2026): демо-роль может взять любой посетитель,
  // а демо делит базу с настоящими данными. Вернуть — только отдельным экземпляром с отдельной базой
  // (там: DEMO_MODE=1 и DEMO_MODE_IN_PRODUCTION=1).
  demoMode: (process.env.DEMO_MODE ? process.env.DEMO_MODE === '1' : !isProduction)
    && (!isProduction || process.env.DEMO_MODE_IN_PRODUCTION === '1'),
  // Отправка писем: SMTP_URL=smtps://user:pass@host:465 и MAIL_FROM="Dialogue Cards <noreply@…>".
  smtpUrl: process.env.SMTP_URL || '',
  // Запись на встречу с подтверждением по ссылке из письма — включается сама, когда подключена почта; MEETING_CONFIRM=0 — выключить.
  meetingConfirm: process.env.MEETING_CONFIRM || '',
  mailFrom: process.env.MAIL_FROM || 'Dialogue Cards <noreply@localhost>',
  // Вход общим аккаунтом сайта, на котором стоит приложение (harekrishna.info: Google, Яндекс, письмо) — только на входе через портал.
  // Сервер проверяет сессию сайта запросом «me» к его API. По умолчанию — PUBLIC_URL + '/api/seva'; SITE_AUTH_URL=off — выключить.
  // Второй вход — через портал (server/site.js): SITE_URL=https://harekrishna.info, приложение там — на SITE_BASE_PATH.
  // Тогда PUBLIC_URL — свой домен приложения (https://dialogue.cards, корень), а BASE_PATH не нужен.
  siteUrl: (process.env.SITE_URL || '').replace(/\/$/, ''),
  siteBasePath: ('/' + (process.env.SITE_BASE_PATH || 'dialogue-cards').replace(/^\/+|\/+$/g, '')).replace(/^\/$/, ''),
  siteAuthUrl: process.env.SITE_AUTH_URL === 'off' ? ''
    : (process.env.SITE_AUTH_URL || ((process.env.SITE_URL || process.env.PUBLIC_URL) ? (process.env.SITE_URL || process.env.PUBLIC_URL).replace(/\/$/, '') + '/api/seva' : '')),
  maxCollectionSize: 40,
  maxRounds: 20,
  termsVersion: 'draft-2026-11-11',
};
