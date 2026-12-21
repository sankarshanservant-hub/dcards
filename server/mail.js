// Письма сайта. Если задан SMTP_URL — письмо уходит по-настоящему. Иначе (демо-режим) письмо не отправляется:
// оно сохраняется в журнале outbox и возвращается, чтобы интерфейс показал его текст с пометкой «демо».
const db = require('./db');
const config = require('./config');

let transport = null;
if (config.smtpUrl) {
  const nodemailer = require('nodemailer');
  transport = nodemailer.createTransport(config.smtpUrl);
}

const insert = db.prepare('INSERT INTO outbox (to_email, subject, body, status, error) VALUES (?, ?, ?, ?, ?)');

/**
 * html — необязательная HTML-версия письма (кнопка); текстовая версия уходит всегда.
 * log — что записать в журнал вместо темы и текста письма: { subject, body }. Письмо с кодом входа в журнал
 * целиком не пишется — в журнале остаётся только отметка, что оно было.
 */
async function send(to, subject, body, html, { log } = {}) {
  const ls = log ? log.subject : subject; const lb = log ? log.body : body;
  if (!transport) {
    insert.run(to, ls, lb, 'demo', null);
    return { sent: false, demo: true, subject, body };
  }
  try {
    await transport.sendMail({ from: config.mailFrom, to, subject, text: body, ...(html ? { html } : {}) });
    insert.run(to, ls, lb, 'sent', null);
    return { sent: true, demo: false, subject };
  } catch (e) {
    insert.run(to, ls, lb, 'failed', String(e.message || e).slice(0, 300));
    return { sent: false, demo: false, failed: true, subject };
  }
}

// Для проверок: подставить отправку (или null — «почта не подключена»).
const setTransport = (t) => { transport = t; };

module.exports = { send, connected: () => !!transport, setTransport };
