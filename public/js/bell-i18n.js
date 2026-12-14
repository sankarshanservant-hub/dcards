// Уведомления на языке читателя (21.11.2026). Сервер хранит системное событие по-русски по постоянным шаблонам;
// здесь шаблон распознаётся и собирается на выбранном языке. Авторский текст (имена, вопросы, названия встреч) — как есть.
// Работает и для уже полученных уведомлений: после смены языка вся история показывается на новом языке.
import { lang } from './i18n.js';

const ROOMS = { 'общем чате': 'the general chat', 'чате кураторов': 'the curators’ chat', 'чате фасилитаторов': 'the facilitators’ chat', 'чате': 'the chat' };
const NAME = (n) => ({ 'Друг': 'Your friend', 'Собеседник': 'Your partner', 'Участник': 'A participant' }[n] || n);
const DEFAULT_Q = { 'что ты здесь видишь?': 'what do you see here?', 'что тебе откликается в этой карте?': 'what resonates with you in this card?' };

const TITLES = [
  [/^Новые истории ждут проверки$/, () => 'New stories are waiting for review'],
  [/^Колоды готовы к печати\. Подтвердите ваш заказ$/, () => 'The decks are ready to print. Confirm your order'],
  [/^Цена за колоду — ([\d\s]+)\s₽\. Подтвердите ваш заказ$/, (m) => `Price per deck: ${m[1].replace(/\s/g, ',')} ₽. Confirm your order`],
  [/^Колоды готовы к печати\. Цена снизилась до ([\d\s]+)\s₽ за колоду$/, (m) => `The decks are ready to print. The price has dropped to ${m[1].replace(/\s/g, ',')} ₽ per deck`],
  [/^Колоды готовы к печати\. Цена — ([\d\s]+)\s₽ за колоду$/, (m) => `The decks are ready to print. The price is ${m[1].replace(/\s/g, ',')} ₽ per deck`],
  [/^Печатные колоды$/, () => 'Printed decks'],
  [/^Новые истории проверены$/, () => 'New stories have been reviewed'],
  [/^Поделитесь рассказом о карте №(\d+)$/, (m) => `Share your text about card No. ${m[1]}`],
  [/^Жалобы на истории$/, () => 'Complaints about stories'],
  [/^Жалобы на истории рассмотрены$/, () => 'Complaints about stories have been reviewed'],
  [/^Предупреждение по вашей истории к карте №(\d+)$/, (m) => `A moderator's note on your story for card No. ${m[1]}`],
  [/^Друг ответил на карту$/, () => 'Your friend answered the card'],
  [/^Друг ответил в «Глаз-алмазе»$/, () => 'Your friend answered in Eagle Eye'],
  [/^Друг ответил$/, () => 'Your friend answered'],
  [/^Карта №(\d+) удалена из коллекции$/, (m) => `Card No. ${m[1]} removed from the collection`],
  [/^Версия (v\d+) карты №(\d+) удалена$/, (m) => `Version ${m[1]} of card No. ${m[2]} removed`],
  [/^Изображение карты №(\d+) обновлено$/, (m) => `The image of card No. ${m[1]} has been updated`],
  [/^Новый ответ на карту$/, () => 'A new answer to your card'],
  [/^Новая онлайн-встреча$/, () => 'A new online meeting'],
  [/^Новая встреча в городе (.+)$/, (m) => `A new meeting in ${m[1]}`],
  [/^Тебе прислали ответную карту$/, () => 'You got a card in reply'],
  [/^Тебе предложили поделиться ответами в сторис$/, () => 'You were invited to share your answers in Instagram Stories'],
  [/^Друг согласился поделиться в сторис$/, () => 'Your friend agreed to share in Instagram Stories'],
  [/^Тебя упомянули в (.+)$/, (m) => `You were mentioned in ${ROOMS[m[1]] || m[1]}`],
  [/^Тебе ответили в (.+)$/, (m) => `Someone replied to you in ${ROOMS[m[1]] || m[1]}`],
  [/^Вы записаны на встречу$/, () => 'You are registered for the meeting'],
  [/^Дата встречи отменена организатором$/, () => 'The organizer cancelled the meeting date'],
  [/^Изменилось место встречи$/, () => 'The meeting place has changed'],
  [/^Администратор отменил дату вашей встречи$/, () => 'An administrator cancelled a date of your meeting'],
  [/^Администратор изменил вашу встречу$/, () => 'An administrator changed your meeting'],
  [/^Администратор снял встречу с публикации$/, () => 'An administrator unpublished your meeting'],
  [/^Записи на «(.+)»$/, (m) => `Registrations for “${m[1]}”`],
  [/^Ручная проверка ответов фасилитатора$/, () => 'Manual review of facilitator answers'],
  [/^Новая заявка на роль фасилитатора$/, () => 'New facilitator application'],
  [/^Новая заявка на роль куратора$/, () => 'New curator application'],
  [/^Заявка на роль (фасилитатора|куратора) одобрена$/, (m) => `Your ${m[1] === 'куратора' ? 'curator' : 'facilitator'} application was approved`],
  [/^Заявка на роль (фасилитатора|куратора) не одобрена$/, (m) => `Your ${m[1] === 'куратора' ? 'curator' : 'facilitator'} application was not approved`],
  [/^Новые работы на проверке$/, () => 'New works to review'],
  [/^Работу вынесли на обсуждение$/, () => 'A work was put up for discussion'],
  [/^Иллюстрацию рекомендуют к публикации$/, () => 'An illustration is recommended for publication'],
  [/^Рекомендованная вами работа опубликована$/, () => 'A work you recommended was published'],
  [/^Работа опубликована( \(решение принято\))?$/, (m) => `Work published${m[1] ? ' (decided)' : ''}`],
  [/^Работа возвращена на доработку( \(решение принято\))?$/, (m) => `Work returned for changes${m[1] ? ' (decided)' : ''}`],
  [/^Работа отклонена( \(решение принято\))?$/, (m) => `Work declined${m[1] ? ' (decided)' : ''}`],
];
const BODIES = [
  [/^Объявление проекта$/, () => 'Project announcement'],
  [/^Чем вам хочется поделиться об этой карте\?.*$/, () => 'What would you like to share about this card? It can be your inspiration, a personal story, a reflection or how the image came about.'],
  [/^Открой, чтобы сравнить ваши ответы$/, () => 'Open to compare your answers'],
  [/^Карта №(\d+) удалена из коллекции Dialogue Cards\. Если вы используете её распечатанную версию, пожалуйста, исключите её из своих рабочих материалов\.$/, (m) => `Card No. ${m[1]} has been removed from the Dialogue Cards collection. If you use a printed copy of it, please remove it from your working materials.`],
  [/^Версия (v\d+) карты №(\d+) удалена из коллекции Dialogue Cards\. Если вы используете распечатанную версию этой карты, пожалуйста, исключите её из своих рабочих материалов\.$/, (m) => `Version ${m[1]} of card No. ${m[2]} has been removed from the Dialogue Cards collection. If you use a printed copy of this version, please remove it from your working materials.`],
  [/^Актуальная версия доступна в галерее\. Если вы используете распечатанную версию карты, пожалуйста, ознакомьтесь с обновлением\.$/, () => 'The current version is available in the gallery. If you use a printed copy of the card, please take a look at the update.'],
  [/^(.+) написал\(а\), что видит в карте$/, (m) => `${NAME(m[1])} wrote what they see in the card`],
  [/^(.+) ответил\(а\) в общем обмене$/, (m) => `${NAME(m[1])} answered in the shared exchange`],
  [/^Посмотри макет и реши$/, () => 'Look at the layout and decide'],
  [/^Можно сохранить картинку для сторис$/, () => 'You can save the image for Stories'],
  [/^В общей очереди: (\d+)$/, (m) => `In the shared queue: ${m[1]}`],
  [/^Работа №(\d+), версия (\d+)$/, (m) => `Work #${m[1]}, version ${m[2]}`],
  [/^Работа №(\d+) · (.+)$/, (m) => `Work #${m[1]} · ${m[2]}`],
  [/^Работа №(\d+)$/, (m) => `Work #${m[1]}`],
  [/^Сейчас записано: (\d+) из (\d+)$/, (m) => `Registered now: ${m[1]} of ${m[2]}`],
  // «Аня: что ты здесь видишь?» — имя и вопрос авторские; стандартный вопрос переводится
  [/^([^:]+): (.+)$/, (m) => `${NAME(m[1])}: ${DEFAULT_Q[m[2].toLowerCase()] || m[2]}`],
];
const tr = (s, rules) => { for (const [re, f] of rules) { const m = String(s || '').match(re); if (m) return f(m); } return s; };

/** Заголовок и текст уведомления на языке интерфейса. */
export function bellText(n) {
  if (lang !== 'en') return { title: n.title, body: n.body };
  return { title: tr(n.title, TITLES), body: n.body ? tr(n.body, BODIES) : '' };
}
