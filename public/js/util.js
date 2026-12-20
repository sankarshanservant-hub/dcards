import { t, lang } from './i18n.js';

// Адрес приложения (если оно стоит в подпапке, сервер подставляет её в <meta name="dc-base">).
export const BASE = (document.querySelector('meta[name="dc-base"]')?.content || '').replace(/\/$/, '');
export const u = (p) => BASE + p;
// Ссылки для других людей (поделиться, приглашения, карты, QR) — всегда на нейтральный адрес приложения (dialogue.cards), даже
// если человек сам открыл приложение на портале (решение владельца 22.11.2026). Сервер подставляет его в <meta name="dc-share">;
// пусто — один вход (локально, в тестах): текущий адрес.
export const SHARE = (document.querySelector('meta[name="dc-share"]')?.content || '').replace(/\/$/, '');
export const shareLink = (p) => (SHARE || location.origin + BASE) + p;

/** Текст на текущем языке: tt('по-русски', 'in English'). */
export const tt = (ru, en) => (lang === 'en' ? en : ru);

// Заголовок вкладки — по экрану: «<заголовок страницы> · Dialogue Cards», чтобы страницы различались во вкладках, истории и
// закладках. Без заголовка страницы (и на главной, где он совпадает с названием) — просто название приложения; заголовок,
// в котором название уже есть («Вход в Dialogue Cards»), остаётся как есть, без повтора.
export const APP_TITLE = 'Dialogue Cards';
export function pageTitle(heading) {
  const h = String(heading ?? '').replace(/\s+/g, ' ').trim();
  if (!h) return APP_TITLE;
  const short = h.length > 70 ? h.slice(0, 69).trimEnd() + '…' : h;
  return short.includes(APP_TITLE) ? short : `${short} · ${APP_TITLE}`;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export class ApiError extends Error {
  constructor(status, code, data) { super(code); this.status = status; this.code = code; this.data = data; }
}

// Временный отказ сервера (15.12.2026, воспроизведено): при одновременном открытии нескольких вкладок общий лимит запросов
// с одного адреса отвечает 503/429 — и на запрос входа, и на данные раздела. Чтение (GET) повторяем до двух раз с паузой;
// изменяющие запросы не повторяем никогда.
const BUSY = new Set([429, 502, 503, 504]);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
export async function api(path, opts = {}) {
  const get = !opts.method || opts.method === 'GET';
  for (let attempt = 0; ; attempt++) {
    try { return await apiOnce(path, opts); } catch (e) {
      if (!get || attempt >= 2 || !(e instanceof ApiError) || !BUSY.has(e.status)) throw e;
      const ra = Number(e.retryAfter); // Retry-After в секундах — не дольше 5 с
      await pause(ra > 0 && ra <= 5 ? ra * 1000 : 600 * (attempt + 1) + Math.floor(Math.random() * 600));
    }
  }
}
async function apiOnce(path, { method = 'GET', body, form } = {}) {
  let res;
  // запрос, который не ответил за 20 с (застрявшая мобильная сеть, замороженная вкладка), — ошибка связи с «Повторить»,
  // а не бесконечная «Загрузка…»; загрузка файлов идёт через upload() и под этот предел не попадает
  const ctl = typeof AbortController === 'function' && !form ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), 20000) : null;
  try {
    res = await fetch(BASE + path, {
      signal: ctl ? ctl.signal : undefined,
      method,
      // X-DC-Visitor — случайный идентификатор этого браузера: обмены, колокольчик и записи гостя (без личных данных)
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-DC-Visitor': visitorId(), 'X-DC-Lang': document.documentElement.lang === 'en' ? 'en' : 'ru' },
      body: form || (body ? JSON.stringify(body) : undefined),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'network');
  } finally { if (timer) clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch { /* пустой ответ */ }
  if (!res.ok) { const e = new ApiError(res.status, (data && data.error) || 'server_error', data); e.retryAfter = res.headers.get('Retry-After'); throw e; }
  return data;
}

/** Отправка файлов с ходом загрузки (fetch его не сообщает). onProgress(0..1) — пока файлы уходят; потом — обработка на сервере. */
export function upload(path, form, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', BASE + path); x.withCredentials = true; x.responseType = 'text'; x.setRequestHeader('X-DC-Visitor', visitorId());
    x.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    x.upload.onload = () => onProgress && onProgress(1);
    x.onerror = () => reject(new ApiError(0, 'network'));
    x.ontimeout = () => reject(new ApiError(0, 'network'));
    x.onload = () => {
      let data = null; try { data = JSON.parse(x.responseText); } catch { /* пустой ответ */ }
      if (x.status >= 200 && x.status < 300) resolve(data);
      else reject(new ApiError(x.status, (data && data.error) || (x.status === 413 ? 'too_large' : 'server_error'), data));
    };
    x.send(form);
  });
}

const ERRORS = {
  network: ['Не удалось связаться с сервером. Проверьте интернет и попробуйте ещё раз.', 'Could not reach the server. Check your connection and try again.'],
  auth_required: ['Нужно войти.', 'Please sign in.'],
  forbidden: ['У этой роли нет доступа к действию.', 'This role has no access to this action.'],
  criteria_required: ['Выберите хотя бы один критерий — это причина решения.', 'Choose at least one criterion as the reason.'],
  replacement_type_required: ['Укажите тип изменения: исправление той же карты или новая карта.', 'Choose the change type: fix of the same card or a new card.'],
  terms_required: ['Нужно принять условия публикации.', 'Please accept the publication terms.'],
  terms_changed: ['Условия обновились — ознакомьтесь и подтвердите их ещё раз.', 'The terms have been updated — please read and confirm them again.'],
  terms_ru_first: ['Сначала опубликуйте русскую редакцию.', 'Publish the Russian version first.'],
  card_purged: ['Карта удалена окончательно: файлы удалены, вернуть её нельзя.', 'The card was removed permanently: its files are deleted and it cannot be restored.'],
  confirm_required: ['Подтвердите действие.', 'Please confirm the action.'],
  no_images: ['Добавьте хотя бы одно изображение.', 'Add at least one image.'],
  file_too_large: ['Один из файлов больше 10 МБ. Сохраните его с меньшим весом (например, в JPEG) и отправьте ещё раз.', 'One of the files is larger than 10 MB. Save it smaller (for example, as JPEG) and send again.'],
  image_type: ['Нужен файл JPEG или PNG.', 'A JPEG or PNG file is needed.'],
  image_too_large: ['Файл больше 10 МБ.', 'The file is larger than 10 MB.'],
  image_ratio: ['Нужна вертикальная карта в пропорциях 7 : 12 — выбери фрагмент при загрузке.', 'A vertical card in 7 : 12 proportions is needed — choose the part when uploading.'],
  author_required: ['Укажите автора работы: выберите аккаунт автора или впишите имя для подписи.', 'Specify the author: choose the author’s account or enter a name for the caption.'],
  artist_not_found: ['Такого автора нет среди аккаунтов авторов.', 'No such author among author accounts.'],
  criteria_required: ['Перед первой подачей прочитайте все разделы «Кратких критериев для авторов».', 'Before your first submission, read all sections of the “Short criteria for authors”.'],
  upload_error: ['Файлы не удалось принять. Попробуйте ещё раз.', 'The files could not be received. Please try again.'],
  too_large: ['Файлы слишком большие для одной отправки. Отправьте их по частям.', 'The files are too large for one submission. Send them in parts.'],
  bad_images: ['Файлы не похожи на изображения.', 'These files do not look like images.'],
  full: ['Места на эту дату закончились.', 'No seats left for this date.'],
  already_registered: ['Этот email уже записан на эту дату.', 'This email is already registered for this date.'],
  closed: ['Запись на эту встречу закрыта.', 'Registration for this meeting is closed.'],
  past: ['Эта дата уже прошла.', 'This date has passed.'],
  contact_required: ['Укажите контакт для связи.', 'Please add a way to reach you.'],
  motivation_required: ['Расскажите коротко, почему хотите участвовать.', 'Tell us briefly why you want to take part.'],
  already_submitted: ['Заявка уже отправлена и ждёт решения.', 'Your application has already been sent and awaits a decision.'],
  already_curator: ['Вы уже куратор.', 'You are already a curator.'],
  question_required: ['Напишите вопрос для коллег.', 'Write a question for your colleagues.'],
  price_required: ['Укажите стоимость участия для платной встречи.', 'Enter the price for a paid meeting.'],
  currency_required: ['Выберите валюту.', 'Choose a currency.'],
  bad_duration: ['Продолжительность — от 15 минут до 12 часов.', 'Duration must be between 15 minutes and 12 hours.'],
  bad_docx: ['Не удалось прочитать файл: нужен документ Word (.docx).', 'Could not read the file: a Word document (.docx) is needed.'],
  no_chapters: ['В документе не найдены главы «Глава 1…» (заголовки первого уровня).', 'No “Глава 1…” chapters (level-1 headings) found in the document.'],
  file_required: ['Выберите файл.', 'Choose a file.'],
  bad_image_type: ['Подходят только файлы JPEG или PNG.', 'Only JPEG or PNG files are accepted.'],
  bad_point: ['Точка на карте указана неверно.', 'The map point is invalid.'],
  geocoder_busy: ['Поиск адреса сейчас занят — попробуйте через несколько секунд.', 'Address search is busy — try again in a few seconds.'],
  geocoder_unavailable: ['Поиск адреса сейчас недоступен. Описание места сохранится; точку можно указать на карте вручную.', 'Address search is unavailable now. The place description is kept; you can set the point on the map manually.'],
  meeting_unavailable: ['Встреча недоступна.', 'The meeting is unavailable.'],
  name_required: ['Укажите имя.', 'Please enter your name.'],
  email_required: ['Укажите email.', 'Please enter your email.'],
  bad_email: ['Проверьте email.', 'Check the email address.'],
  count_invalid: ['Укажите количество колод — целое число от 1.', 'Enter the number of decks — a whole number from 1.'],
  country_required: ['Укажите страну доставки.', 'Enter the delivery country.'],
  city_required: ['Укажите город доставки.', 'Enter the delivery city.'],
  bad_key: ['Не удалось отправить — обновите страницу и попробуйте ещё раз.', 'Could not send — reload the page and try again.'],
  print_needs_confirmed: ['Назначить можно только подтверждённый аккаунт: человек с этим email должен хотя бы раз войти в приложение по коду на свою почту.', 'Only a confirmed account can be assigned: the person with this email must sign in to the app with a code to their email at least once.'],
  need_login: ['Чтобы оставить заявку, войдите.', 'Please sign in to leave a request.'],
  print_request_locked: ['Ваш заказ в этом тираже уже подтверждён.', 'Your order in this print run is already confirmed.'],
  print_not_quoted: ['Цены за колоду пока нет — подтверждать нечего.', 'There is no price per deck yet — nothing to confirm.'],
  print_price_changed: ['Цена изменилась — проверьте новые условия и подтвердите ещё раз.', 'The price has changed — check the new terms and confirm again.'],
  print_run_closed: ['Сбор на этот тираж завершён.', 'Collection for this print run is over.'],
  print_price_invalid: ['Выберите цену за колоду: 1 400, 1 200 или 1 000 ₽.', 'Choose a price per deck: 1,400, 1,200 or 1,000 ₽.'],
  print_launch_unavailable: ['Подтверждённых колод пока не хватает для тиража.', 'There are not enough confirmed decks for a print run yet.'],
  print_launch_changed: ['Пока вы смотрели, состав или цена изменились — проверьте обновлённый итог.', 'The orders or the price changed while you were looking — check the updated total.'],
  print_message_empty: ['Напишите текст сообщения.', 'Write the message text.'],
  print_message_long: ['Сообщение длиннее 1000 знаков.', 'The message is longer than 1000 characters.'],
  wrong_code: ['Код не подходит.', 'Wrong code.'],
  code_expired: ['Код устарел — запросите новый.', 'The code has expired — request a new one.'],
  too_many_attempts: ['Слишком много попыток. Подождите несколько минут.', 'Too many attempts. Wait a few minutes.'],
  wrong_password: ['Неверный пароль.', 'Wrong password.'],
  site_link_required: ['У аккаунта Dialogue Cards с этим email есть особые права, поэтому он не подключается к аккаунту сайта сам. Войдите прежним способом и нажмите в профиле «Привязать к моему аккаунту сайта».', 'The Dialogue Cards account with this email has special rights, so it is not connected to the site account automatically. Sign in the usual way and press “Link to my site account” in your profile.'],
  site_account_in_use: ['Этот аккаунт сайта уже привязан к другому аккаунту с правами.', 'This site account is already linked to another account with special rights.'],
  site_session_invalid: ['Сессия сайта устарела — войдите на сайте заново.', 'The site session has expired — sign in on the site again.'],
  bad_origin: ['Запрос отклонён: откройте страницу заново.', 'The request was rejected: please reload the page.'],
  too_many_requests: ['Слишком много запросов. Подождите немного и попробуйте снова.', 'Too many requests. Please wait a little and try again.'],
  bad_timezone: ['Не удалось определить часовой пояс города.', 'Could not determine the city’s time zone.'],
  group_bad_format: ['Неизвестный формат игры.', 'Unknown game format.'],
  group_not_found: ['Игра не найдена или уже закончилась.', 'The game was not found or has ended.'],
  group_not_member: ['Сначала войдите в игру.', 'Join the game first.'],
  group_host_only: ['Это делает ведущий — тот, кто открыл игру.', 'Only the host — the person who opened the game — can do this.'],
  group_need_two: ['Нужно хотя бы два вопроса.', 'At least two questions are needed.'],
  eagle_look_first: ['Сначала рассмотрите карту и нажмите «Запомнил».', 'First look at the card and tap “Got it”.'],
  eagle_no_tasks: ['Для этих карт пока нет заданий «Глаз-алмаза».', 'There are no Eagle Eye tasks for these cards yet.'],
  answer_required: ['Напишите ответ.', 'Write your answer.'],
  sub_city_required: ['Выберите город — подписка на живые встречи идёт по городу.', 'Choose a city — live meeting alerts are by city.'],
  sub_language_required: ['Выберите язык — подписка на онлайн-встречи идёт по языку.', 'Choose a language — online meeting alerts are by language.'],
  sub_limit: ['Подписок уже 10 — отключите лишние.', 'You already have 10 alerts — turn some off.'],
  eagle_task_gone: ['Этого задания больше нет в банке — выберите другое.', 'This task is no longer in the bank — choose another one.'],
  eagle_task_changed: ['Задание обновили — откройте его заново.', 'The task was updated — open it again.'],
  eagle_own_task: ['Это ваше задание — его результат уже здесь.', 'This is your own task — its result is already here.'],
  group_offer_unavailable: ['Прежняя комната недоступна — предложение не доставить. Отправьте приглашение по ссылке.', 'The previous room is not available — the suggestion cannot be delivered. Send the invitation link instead.'],
  group_offer_nobody: ['В прежней комнате больше никого нет — предложение некому показать. Отправьте приглашение по ссылке.', 'Nobody is left in the previous room. Send the invitation link instead.'],
  owner_login_closed: ['Вход по паролю закрыт: войдите своим аккаунтом.', 'Password sign-in is closed: sign in with your account.'],
  why_required: ['Напишите одной строкой, почему эта карта.', 'Write in one line why this card.'],
  gift_question_required: ['Напишите вопрос к карте.', 'Write a question for the card.'],
  group_not_your_turn: ['Сейчас ход другого участника.', 'It is someone else’s turn now.'],
  group_nobody_yet: ['Пока никто не ответил.', 'Nobody has answered yet.'],
  group_need_two_cards: ['Нужно, чтобы карту выбрали хотя бы двое.', 'At least two people need to choose a card.'],
  group_need_three: ['Нужен ещё один игрок: в эту игру играют от трёх человек.', 'One more player is needed: this game is for three or more people.'],
  collection_too_small: ['В подборке должно быть хотя бы две карты.', 'The collection needs at least two cards.'],
  collection_full: ['В подборке уже 40 карт.', 'The collection already has 40 cards.'],
  text_required: ['Напишите пару слов.', 'Write a few words.'],
  exchange_taken: ['На это приглашение уже ответил другой человек.', 'Someone else has already answered this invitation.'],
  exchange_own: ['Это ваше приглашение — отправьте его другу.', 'This is your own invitation — send it to a friend.'],
  story_changed: ['Макет изменился — посмотрите его ещё раз.', 'The layout changed — please look at it again.'],
  visitor_required: ['Не удалось определить браузер. Обновите страницу.', 'Could not identify the browser. Reload the page.'],
  forward_not_allowed: ['Пересылать можно только из общего чата.', 'Only messages from the general chat can be forwarded.'],
  bad_room: ['Такого чата нет.', 'There is no such chat.'],
  group_not_all_picked: ['Ещё не все выбрали карту.', 'Not everyone has chosen a card yet.'],
  group_next_round: ['Вы присоединитесь со следующего круга.', 'You will join from the next round.'],
  group_spot_busy: ['Сейчас показывает карту другой игрок — дождитесь, пока он закончит.', 'Another player is showing a card now — wait until they finish.'],
  live_not_active: ['Встреча по этому QR сейчас не идёт.', 'No meeting is running on this QR code right now.'],
  live_name_required: ['Напишите имя.', 'Enter your name.'],
  live_full: ['В группе уже максимум участников.', 'The group is full.'],
  live_bad_state: ['Сейчас этот шаг недоступен — экран обновится.', 'This step is not available right now — the screen will update.'],
  already_curator: ['У этого человека уже есть роль куратора.', 'This person is already a curator.'],
  invite_invalid: ['Приглашение недействительно: его отменили или ссылка устарела. Попросите администратора выслать новое.', 'The invitation is not valid: it was cancelled or the link is out of date. Ask the administrator to send a new one.'],
  invite_expired: ['Срок приглашения истёк. Попросите администратора выслать его заново.', 'The invitation has expired. Ask the administrator to send it again.'],
  invite_wrong_account: ['Приглашение выслано на другой адрес. Войдите с ним — тогда роль куратора появится в этом аккаунте.', 'The invitation was sent to another address. Sign in with it to get the curator role on that account.'],
  live_too_few: ['Нужно хотя бы два участника.', 'At least two participants are needed.'],
  live_no_cards: ['Ещё никто не выбрал карту.', 'Nobody has chosen a card yet.'],
  live_not_holder: ['Сейчас карты выбирают держатели.', 'Card holders are choosing now.'],
  live_not_listener: ['Сейчас карты выбирают собеседники.', 'Partners are choosing now.'],
  live_already_paired: ['Вы уже выбрали карту.', 'You have already chosen a card.'],
  live_taken: ['Эту карту уже выбрал другой собеседник.', 'Another partner has already taken this card.'],
  own_work: ['Свою работу рассматривают другие кураторы.', 'Your own work is reviewed by other curators.'],
  feedback_empty: ['Напишите пару слов или приложите запись.', 'Write a few words or attach a recording.'],
  bad_media_type: ['Подходят только аудио- и видеофайлы.', 'Only audio and video files are accepted.'],
  media_too_large: ['Запись больше 80 МБ. Сделайте её короче и отправьте ещё раз.', 'The recording is larger than 80 MB. Make it shorter and send again.'],
  live_not_member: ['Отзыв оставляют участники этой встречи.', 'Feedback can be left by participants of this meeting.'],
  live_feedback_closed: ['Отзывы на эту встречу больше не принимаются.', 'Feedback for this meeting is closed.'],
  site_feedback_empty: ['Напишите пару слов.', 'Write a few words.'],
  site_feedback_private: ['Участник не разрешил публиковать этот отзыв.', 'The participant did not allow this feedback to be published.'],
  site_feedback_long: ['Отзыв длиннее 4000 знаков — сократите его, пожалуйста.', 'The feedback is longer than 4000 characters — please shorten it.'],
  feedback_limit: ['Вы уже оставили несколько отзывов. Спасибо!', 'You have already left several pieces of feedback. Thank you!'],
  push_demo: ['В демо-ролях уведомления не включаются. Войдите под своим email.', 'Notifications are not available for demo roles. Sign in with your own email.'],
  bad_subscription: ['Браузер не выдал подписку на уведомления. Попробуйте ещё раз.', 'The browser did not provide a notification subscription. Please try again.'],
  bad_mode: ['Неизвестный режим уведомлений.', 'Unknown notification mode.'],
  not_moderated: ['Восстановить можно только сообщение, скрытое модератором.', 'Only a message hidden by a moderator can be restored.'],
  city_unresolved: ['Уточните город и страну встречи — по ним определяется местное время.', 'Specify the meeting city and country — the local time depends on them.'],
  required_fields: ['Заполните название, страну и город.', 'Fill in the title, country and city.'],
  date_required: ['Добавьте дату встречи.', 'Add a meeting date.'],
  bad_date: ['Проверьте дату и время.', 'Check the date and time.'],
  capacity_required: ['Укажите число мест.', 'Enter the number of seats.'],
  capacity_below_registrations: ['Записей уже больше, чем новое число мест.', 'There are already more registrations than the new capacity.'],
  course_not_finished: ['Отметьте все главы курса.', 'Mark all course chapters as read.'],
  quiz_not_passed: ['Ответы на вопросы проверки пока не верны.', 'Some quiz answers are not correct yet.'],
  manual_not_available: ['Ручная проверка откроется после попыток с подсказками.', 'Manual review becomes available after the attempts with hints.'],
  not_editable: ['Эту работу сейчас нельзя изменить.', 'This work cannot be changed now.'],
  too_many_cards: ['В подборке не больше 40 карт.', 'A selection holds at most 40 cards.'],
  empty: ['Напишите текст.', 'Please write something.'],
  cannot_revoke_own_admin: ['Нельзя снять роль администратора у самого себя.', 'You cannot remove your own admin role.'],
  demo_readonly: ['Демо-роль меняет только демо-данные. Настоящие карты, работы и встречи ей доступны для просмотра.', 'A demo role can only change demo data. Real cards, works and meetings are view-only for it.'],
  mail_not_configured: ['Вход по email заработает после подключения почты. Пока можно посмотреть роли через демо-режим.', 'Email sign-in will work once email is connected. For now, try the roles in demo mode.'],
  email_taken: ['Этот email уже у другого пользователя.', 'This email belongs to another user.'],
};
export function errorText(e) {
  const m = e && ERRORS[e.code];
  if (m) return lang === 'en' ? m[1] : m[0];
  return t('err.generic');
}

export const storage = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } },
};

/** Случайный идентификатор браузера участника. Не содержит личных данных. */
export function visitorId() {
  let v = storage.get('dc_visitor');
  if (!v || !/^[A-Za-z0-9-]{16,64}$/.test(v)) {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    v = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    storage.set('dc_visitor', v);
  }
  return v;
}

/** Общее устройство: после выхода — новый идентификатор браузера, чтобы следующий человек не видел чужие обмены и события. */
export function resetVisitor() { try { localStorage.removeItem('dc_visitor'); } catch { /* */ } }

// 12.12.2026 (владелец): никаких всплывающих сообщений, которые исчезают сами. Результат действия виден на самом экране;
// если сказать всё же нужно (ошибка, «ссылка скопирована», подсказка), — строка рядом с действием: actNote(). Она не исчезает
// сама, остаётся до следующего действия или перехода. Рядом — с последним нажатым элементом (или с тем, что передали в at);
// если его уже нет на экране (страница перерисовалась, меню закрылось), — строкой наверху текущей страницы.
let lastCtl = null; let lastPt = null; let pendingNote = null; // pendingNote — последнее сообщение, пока его можно вернуть
if (typeof document !== 'undefined') {
  for (const t of ['pointerdown', 'keydown', 'click', 'submit', 'change']) {
    document.addEventListener(t, (e) => {
      const el = e.target && e.target.closest ? e.target.closest('button, a, input, select, textarea, label, form, [role=button], [role=radio], [tabindex]') : null;
      if (el) { lastCtl = el; const r = el.getBoundingClientRect(); if (r.width || r.height) lastPt = { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; }
    }, true);
  }
}
const visible = (x) => !!(x && x.isConnected && x.getClientRects().length > 0 && !x.closest('[hidden]'));
const STOP = 'main, body, .st-pop-in, .viewer, dialog, [role=dialog], .panel, #main';
function noteHost(a) {
  let h = a.tagName === 'FORM' ? (a.querySelector('button[type=submit]') || a) : a;
  // выше по дереву, пока элемент стоит в строке (inline, flex-строка, сетка в несколько колонок, подпись поля)
  for (let i = 0; i < 6; i++) {
    const p = h.parentElement; if (!p || p.matches(STOP)) break;
    const cs = getComputedStyle(h); const ps = getComputedStyle(p);
    const inRow = cs.display.startsWith('inline') || (ps.display.includes('flex') && ps.flexDirection.startsWith('row'))
      || (ps.display.includes('grid') && ps.gridTemplateColumns.trim().split(/\s+/).length > 1) || h.tagName === 'INPUT' || h.tagName === 'SELECT' || h.tagName === 'TEXTAREA' || p.tagName === 'LABEL';
    if (!inRow) break;
    h = p;
  }
  return h;
}
function pageTop() { const m = document.getElementById('main') || document.querySelector('main'); return m && (m.querySelector('.page, .wrap, article, section') || m.firstElementChild); }
function placeNote(msg, error, at, atTop = false) {
  document.querySelectorAll('.act-note').forEach((n) => n.remove());
  const p = document.createElement('p');
  p.className = 'act-note' + (error ? ' err' : ''); p.setAttribute('role', error ? 'alert' : 'status'); p.textContent = msg;
  let a = atTop ? null : visible(at) ? at : visible(lastCtl) ? lastCtl : null;
  // нажатый элемент уже перерисован — берём то, что теперь стоит на его месте в странице (там, куда человек смотрит)
  if (!a && !atTop && lastPt) {
    const m = document.getElementById('main');
    const under = document.elementFromPoint(Math.max(1, lastPt.x), Math.min(Math.max(1, lastPt.y), window.innerHeight - 2));
    const blk = under && m && m.contains(under) && under !== m ? under.closest('p, li, .item, .row, form, h1, h2, h3, div, section') : null;
    if (blk && m.contains(blk) && blk !== m) a = blk;
  }
  if (a) { const h = noteHost(a); h.after(p); return p; }
  const top = pageTop(); if (!top) return null;
  p.classList.add('page-note'); top.prepend(p); return p;
}
/** Строка рядом с действием, не исчезает сама. error — ошибка (role="alert"); at — элемент, рядом с которым показать. */
// Сразу за сообщением экран часто перерисовывается (draw(), await load(), переход на другую страницу) — поэтому строка
// ставится в следующем кадре, а если перерисовка в ближайшие секунды её стёрла, ставится снова: на той же странице — на
// месте нажатого, на новой — наверху страницы. Следующее сообщение или уход по ссылке / «Назад» заменяют прежнее.
const KEEP_MS = 8000;
let mo = null;
function place(rec) {
  const moved = location.pathname !== rec.path;
  rec.el = placeNote(rec.msg, rec.error, moved ? null : rec.at, moved) || null;
}
function watch() {
  if (mo || typeof MutationObserver === 'undefined') return;
  const m = document.getElementById('main'); if (!m) return;
  mo = new MutationObserver(() => {
    const rec = pendingNote;
    if (!rec || Date.now() - rec.t > KEEP_MS) { mo.disconnect(); mo = null; return; }
    if (rec.placed && !(rec.el && rec.el.isConnected)) place(rec);
  });
  mo.observe(m, { childList: true, subtree: true });
}
export function actNote(msg, { error = false, at = null } = {}) {
  if (!msg) return;
  const rec = { msg: String(msg), error, at, el: null, placed: false, t: Date.now(), path: location.pathname };
  pendingNote = rec;
  requestAnimationFrame(() => { if (pendingNote !== rec) return; rec.placed = true; place(rec); watch(); });
}
/** Для роутера: страница отрисована — вернуть строку, если перерисовка её стёрла (сообщение написано прямо перед ней). */
export function flushNote() {
  const rec = pendingNote;
  if (rec && Date.now() - rec.t < KEEP_MS && !(rec.el && rec.el.isConnected)) { rec.placed = true; place(rec); watch(); }
}
/** Человек сам ушёл на другую страницу (ссылка, «Назад») — прежнее сообщение не переносить. */
export function dropNote() { pendingNote = null; }

const loc = () => (lang === 'en' ? 'en-GB' : 'ru-RU');
export const fmtDate = (iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) => new Intl.DateTimeFormat(loc(), opts).format(new Date(iso));
export const fmtDateTime = (iso, tz) => new Intl.DateTimeFormat(loc(), { dateStyle: 'medium', timeStyle: 'short', ...(tz ? { timeZone: tz } : {}) }).format(new Date(iso));
export const fmtTz = (iso, tz, opts) => new Intl.DateTimeFormat(loc(), { ...opts, timeZone: tz }).format(new Date(iso));

/** Русское склонение после числа: ruPlural(2, 'место', 'места', 'мест') → «места». */
export const ruPlural = (n, one, few, many) => { const a = Math.abs(n) % 100; const b = a % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; };

// ---------- падежи названий городов (для «по времени Чиангмая», «по Чиангмаю») ----------
// Простые правила для одного русского слова (или «Санкт-Петербург», «Ростов-на-Дону»). Если правило не подходит —
// возвращается null, и интерфейс использует нейтральную формулировку без падежа.
const RU_WORD = /^[А-ЯЁ][а-яё]+$/;
const INDECL = /[оеэиыуюё]$|[аоеиуыэюя]а$/i; // Сочи, Тбилиси, Баку, Гоа…
function declineWord(w, kase) {
  if (!RU_WORD.test(w) || INDECL.test(w)) return INDECL.test(w) && RU_WORD.test(w) ? w : null;
  if (/(ий|ый|ой|ая|ое|ые)$/.test(w)) return null; // прилагательные (Нижний, Великий) — без правил
  const gen = kase === 'gen';
  if (/ь$/.test(w)) return w.slice(0, -1) + 'и';
  if (/й$/.test(w)) return w.slice(0, -1) + (gen ? 'я' : 'ю');
  if (/ия$/.test(w)) return w.slice(0, -1) + 'и';
  if (/я$/.test(w)) return w.slice(0, -1) + (gen ? 'и' : 'е');
  if (/а$/.test(w)) return w.slice(0, -1) + (gen ? (/[гкхжшщч]а$/.test(w) ? 'и' : 'ы') : 'е');
  if (/[бвгджзклмнпрстфхцчшщ]$/.test(w)) return w + (gen ? 'а' : 'у');
  return null;
}
export function cityCase(city, kase) {
  const c = String(city || '').trim();
  if (!c || /\s/.test(c)) return null;
  const parts = c.split('-');
  if (parts.length === 1) return declineWord(c, kase);
  const naIdx = parts.indexOf('на');
  if (naIdx === 1) { const w = declineWord(parts[0], kase); return w ? [w, ...parts.slice(1)].join('-') : null; }
  if (parts.length === 2 && ['Санкт', 'Улан', 'Нью', 'Сан', 'Лос'].includes(parts[0])) { const w = declineWord(parts[1], kase); return w ? `${parts[0]}-${w}` : null; }
  return null;
}
/** «18:30 по времени Чиангмая» / «18:30, местное время (Chiang Mai)» / «18:30 Chiang Mai time». */
export function timeInCity(time, city) {
  const g = cityCase(city, 'gen');
  return tt(g ? `${time} по времени ${g}` : `${time}, местное время (${city})`, `${time} ${city} time`);
}
/** «Укажите время по Чиангмаю» / «… в городе Chiang Mai». */
export function enterTimeHint(city) {
  const d = cityCase(city, 'dat');
  return tt(d ? `Укажите время по ${d} — так его увидят участники` : `Укажите местное время в городе ${city} — так его увидят участники`, `Enter the time in ${city}, as participants will see it`);
}
/** Продолжительность: 90 → «1 ч 30 мин». */
export function durationText(min) {
  if (!min) return '';
  const h = Math.floor(min / 60); const m = min % 60;
  return tt([h ? `${h} ч` : '', m ? `${m} мин` : ''].filter(Boolean).join(' '), [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' '));
}

/**
 * Точечное обновление разметки (22.11.2026, причина мерцания в играх): вместо замены innerHTML целиком
 * совпадающие узлы остаются на месте — картинки не создаются заново и не мигают, фокус и набранный текст сохраняются.
 * Узлы сравниваются по порядку и тегу; у картинок с другим src узел заменяется.
 */
export function morph(root, html) {
  const tpl = document.createElement('template'); tpl.innerHTML = html;
  syncChildren(root, tpl.content);
}
function syncChildren(a, b) {
  const an = [...a.childNodes]; const bn = [...b.childNodes];
  for (let i = 0; i < bn.length; i++) {
    const x = an[i]; const y = bn[i];
    if (!x) { a.appendChild(y.cloneNode(true)); continue; }
    if (x.nodeType !== y.nodeType || x.nodeName !== y.nodeName || (x.nodeType === 1 && x.nodeName === 'IMG' && x.getAttribute('src') !== y.getAttribute('src'))) { a.replaceChild(y.cloneNode(true), x); continue; }
    if (x.nodeType === 3 || x.nodeType === 8) { if (x.nodeValue !== y.nodeValue) x.nodeValue = y.nodeValue; continue; }
    syncAttrs(x, y);
    if (x.nodeName === 'TEXTAREA') { if (document.activeElement !== x && x.value !== y.value && x.defaultValue !== y.textContent) { x.value = y.textContent; } continue; }
    syncChildren(x, y);
  }
  for (let i = an.length - 1; i >= bn.length; i--) a.removeChild(an[i]);
}
function syncAttrs(x, y) {
  for (const { name } of [...x.attributes]) if (!y.hasAttribute(name)) x.removeAttribute(name);
  for (const { name, value } of [...y.attributes]) if (x.getAttribute(name) !== value) x.setAttribute(name, value);
  if (x.nodeName === 'INPUT' && document.activeElement !== x && y.hasAttribute('value') && x.value !== y.getAttribute('value')) x.value = y.getAttribute('value');
  if ((x.nodeName === 'INPUT' || x.nodeName === 'BUTTON' || x.nodeName === 'SELECT') && x.disabled !== y.hasAttribute('disabled')) x.disabled = y.hasAttribute('disabled');
  if (x.nodeName === 'DETAILS') x.open = y.hasAttribute('open');
}
/** Обработчик, который можно назначать повторно (после morph узлы те же): всегда один, последний. */
export function listen(el, type, fn) { if (!el.__h) el.__h = {}; if (!el.__h[type]) el.addEventListener(type, (e) => el.__h[type](e)); el.__h[type] = fn; }
