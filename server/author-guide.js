// «Краткие критерии для авторов» и полный гайд (03.12.2026). Тексты — утверждённые владельцем, здесь не переписываются.
// Краткая версия — 10 разделов (9 критериев и «Технические требования», ключ send), прочтение отмечается явным действием
// и хранится в аккаунте. Перед первой подачей работы нужны все 10 отметок; автор, у которого уже есть поданные работы,
// считается ознакомившимся (ознакомление не сбрасывается при каждой отправке).
// Полный гайд — server/data/author-guide.json (собран из Dialogue_Cards_Guide_Authors_RU_Final.docx), скачиваемый
// экземпляр без служебных пометок — server/data/guide-authors.docx. Якоря разделов полного гайда постоянные: на них
// ведут причины решений кураторов (g-2-1 … g-2-9, g-3-format и т. д.).
const fs = require('fs');
const path = require('path');
const db = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS author_criteria_reads (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  section TEXT NOT NULL,
  read_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, section)
);`);

// audio — ссылка на запись раздела, когда владелец её пришлёт (до этого плеер не показывается)
const SECTIONS = [
  { key: 'metaphor', guide: 'g-2-1', audio: null,
    ru: ['1. Говорящая метафора', ['Личное видение автора может стать основой сильной карты. Важно передать его через образ так, чтобы другой человек тоже мог найти в нём что-то для себя.', 'Способна ли карта вызвать внутренний отклик без вашего объяснения? Выбирайте образы, которые будут говорящими для человека, даже если он вырос в другой культуре или смотрит на мир иначе.']],
    en: ['1. A speaking metaphor', ['The author’s personal vision can become the basis of a strong card. What matters is to convey it through an image so that another person can also find something for themselves in it.', 'Can the card evoke an inner response without your explanation? Choose images that will speak to a person even if they grew up in another culture or see the world differently.']] },
  { key: 'meanings', guide: 'g-2-2', audio: null,
    ru: ['2. Несколько смыслов', ['По нашему опыту, карта хорошо работает, когда один её смысл легко считывается, а другие открываются по мере изучения карты.', 'Попробуйте сами найти два-три смысла, оставляя место для новых. Зритель может пройти мимо вашей задумки и увидеть что-то своё.', 'Не перегружайте карту разными идеями. Если задумка строится на скрытой детали, её обнаружение должно обогащать смысл сцены. Карта не поучает, не даёт готовых советов и не предсказывает события.']],
    en: ['2. Several meanings', ['In our experience, a card works well when one of its meanings is easy to read and others open up as you explore the card.', 'Try to find two or three meanings yourself, leaving room for new ones. The viewer may miss your idea and see something of their own.', 'Do not overload the card with different ideas. If the idea rests on a hidden detail, discovering it should enrich the meaning of the scene. The card does not lecture, give ready-made advice or predict events.']] },
  { key: 'hero', guide: 'g-2-3', audio: null,
    ru: ['3. Герой сцены', ['На каждой карте должен быть живой персонаж — человек, зверь, птица, рыба или даже насекомое, чьи действия или состояние участвуют в замысле сцены и на кого зритель мог бы спроецировать свои чувства.', 'Растения и предметы тоже могут стать персонажами, если наделить их человеческими чертами. Одних глазок и улыбки недостаточно — участие такого героя должно помогать раскрыть смысл сцены.', 'Персонаж может быть второстепенным. Иногда хватает тени, отражения или руки в кадре.', 'Персонажей из фильмов и мультфильмов не используем. У них уже есть своя история и характер. Нам важно, чтобы зритель сам угадывал историю персонажа, наделял его характером, предполагал его поведение.']],
    en: ['3. The hero of the scene', ['Every card needs a living character — a person, an animal, a bird, a fish or even an insect, whose actions or state take part in the idea of the scene and onto whom the viewer could project their feelings.', 'Plants and objects can also become characters if given human traits. Little eyes and a smile are not enough — such a hero’s part should help reveal the meaning of the scene.', 'The character can be secondary. Sometimes a shadow, a reflection or a hand in the frame is enough.', 'We do not use characters from films and cartoons. They already have their own story and character. We want the viewer to guess the character’s story, give them a character and imagine their behaviour.']] },
  { key: 'light', guide: 'g-2-4', audio: null,
    ru: ['4. Светлое послевкусие', ['Карта может подарить радость, вдохновение, дать силы изменить что-то к лучшему.', 'В коллекции есть место непростым темам, но после просмотра должны оставаться надежда и желание двигаться дальше.', 'Проверяйте впечатление от сцены целиком. Если остаётся ощущение тупика, уныния и тяжести на сердце, такой образ для коллекции не подходит. Одна тёплая деталь сама по себе не меняет общее впечатление.']],
    en: ['4. A bright aftertaste', ['A card can bring joy and inspiration and give strength to change something for the better.', 'The collection has room for difficult topics, but after looking at the card hope and a wish to move on should remain.', 'Check the impression of the scene as a whole. If it leaves a sense of a dead end, gloom and heaviness, the image does not fit the collection. One warm detail on its own does not change the overall impression.']] },
  { key: 'topics', guide: 'g-2-5', audio: null,
    ru: ['5. Темы вне коллекции', ['Не подходят политика, война, национализм, ЛГБТ-тематика, феминизм, права меньшинств и другие острые социальные или религиозные темы.', 'Также не подходят шокирующие сцены, изображения насилия и жестокости, работы, которые унижают людей, разжигают ненависть или выражают дискриминацию.', 'Мы не принимаем работу с эротическими сценами и обнажённой натурой.', 'Не подходят и сцены, которые делают привлекательными алкоголь или курение. Люди в баре сами по себе — не причина для отказа.', 'Эти ограничения относятся к изображению. В разговоре человек может делиться любыми чувствами, которые вызвала карта.']],
    en: ['5. Topics outside the collection', ['Politics, war, nationalism, LGBT topics, feminism, minority rights and other sharp social or religious topics do not fit.', 'Shocking scenes, depictions of violence and cruelty, and works that humiliate people, incite hatred or express discrimination do not fit either.', 'We do not accept works with erotic scenes or nudity.', 'Scenes that make alcohol or smoking attractive do not fit either. People in a bar are not, by themselves, a reason to decline.', 'These limits apply to the image. In a conversation a person can share any feelings the card has evoked.']] },
  { key: 'handmade', guide: 'g-2-6', audio: null,
    ru: ['6. Ощущение ручной работы', ['Можно рисовать от руки, в редакторе, использовать AI или сочетать эти способы. Какой бы инструмент вы ни выбрали, важно сохранить ощущение живого рисунка.', 'Фотореализм, 3D, глянец и очевидная AI-генерация для наших целей не подходят. Выбирайте стиль ручной рисовки, который ближе вашему замыслу.']],
    en: ['6. A hand-made feel', ['You can draw by hand, in an editor, use AI or combine these methods. Whatever tool you choose, it is important to keep the feel of a living drawing.', 'Photorealism, 3D, gloss and obvious AI generation do not suit our purposes. Choose a hand-drawn style that is closest to your idea.']] },
  { key: 'composition', guide: 'g-2-7', audio: null,
    ru: ['7. Композиция и детали', ['Расположение персонажей, предметов и других элементов помогает передать замысел.', 'Композиция помогает заметить главное и увидеть связь между деталями. Чем меньше случайных деталей, не несущих смысла, тем сильнее работа.', 'У карт нет обязательной палитры. Цвета и их сочетания должны быть приятны глазу, а цвет, свет и контраст — поддерживать настроение сцены. Формы, цвета и фактуры должны складываться в цельный образ, который хочется рассматривать.', 'Посмотрите на рисунок в размере 70 × 120 мм. Легко ли разглядеть детали, на которых держится смысл?', 'Обычно мы не используем текст на изображениях. Слова на вывеске или название книги можно оставить, если надпись — часть сцены. Учитывайте авторские права.', 'Не размещайте на иллюстрации подпись автора, водяные знаки, логотипы и QR-коды.']],
    en: ['7. Composition and details', ['The placement of characters, objects and other elements helps convey the idea.', 'Composition helps notice what matters and see how details connect. The fewer random details that carry no meaning, the stronger the work.', 'Cards have no required palette. Colours and their combinations should be pleasant to the eye, and colour, light and contrast should support the mood of the scene. Shapes, colours and textures should come together into a whole image you want to look at.', 'Look at the drawing at 70 × 120 mm. Is it easy to make out the details the meaning rests on?', 'We usually do not use text on images. Words on a sign or a book title can stay if the writing is part of the scene. Keep copyright in mind.', 'Do not put the author’s signature, watermarks, logos or QR codes on the illustration.']] },
  { key: 'ai', guide: 'g-2-8', audio: null,
    ru: ['8. Работа с AI и дефекты генерации', ['Рассмотрите работу при увеличении.', 'Исправьте случайные искажения лиц и предметов, лишние части тела, пятна, разводы и повторяющуюся механическую фактуру. Сохраняйте живые мазки и линии, которые подразумевает ваш стиль рисовки.', 'Рисованный характер не означает обязательную небрежность. Осмысленную стилизацию и упрощение обычно визуально можно отличить от ошибок AI.', 'После каждой правки проверяйте, всё ли соответствует изначальному замыслу.']],
    en: ['8. Working with AI and generation defects', ['Look at the work zoomed in.', 'Fix random distortions of faces and objects, extra body parts, stains, smudges and repeating mechanical texture. Keep the living strokes and lines your drawing style implies.', 'A hand-drawn character does not mean it has to be careless. Meaningful stylisation and simplification can usually be told apart from AI errors.', 'After each edit, check that everything still matches your original idea.']] },
  { key: 'steal', guide: 'g-2-9', audio: null,
    ru: ['9. «Кради как художник», или как вдохновляться чужими работами', ['Если вам понравилась чужая работа, попробуйте понять, что именно вас зацепило — композиция, цвет, стиль рисовки, персонаж или идея.', 'Выберите то, что хотите развить по-своему. Если референс выбран ради стиля, не переносите автоматически сюжет и остальные детали.', 'Если вас вдохновила идея чужой работы, подберите свой образ для этой мысли. Создавайте собственную авторскую иллюстрацию с соблюдением авторских прав.', 'Если после изменения одежды или причёски в герое по-прежнему узнаётся исходный персонаж, работа не подходит. Это касается даже персонажа, которого знает только создавший его художник.']],
    en: ['9. “Steal like an artist”, or how to be inspired by other people’s work', ['If you like someone else’s work, try to understand what exactly caught you — the composition, colour, drawing style, character or idea.', 'Choose what you want to develop in your own way. If a reference was chosen for its style, do not automatically carry over the plot and other details.', 'If you were inspired by the idea of someone else’s work, find your own image for that thought. Create your own original illustration, respecting copyright.', 'If the original character is still recognisable in your hero after changing the clothes or hairstyle, the work does not fit. This applies even to a character known only to the artist who created it.']] },
  // 07.12.2026: «Что отправить в онлайн-галерею» → «Технические требования» (ключ 'send' и отметки прочтения прежние);
  // текст сверен с утверждённым PDF-гайдом (раздел «Технические требования для онлайн-галереи»); минимума в пикселях нет.
  // Строка «@profile» — последняя строка раздела, браузер выводит её со ссылкой на профиль.
  { key: 'send', guide: 'g-3-format', audio: null,
    ru: ['Технические требования', ['• Формат карты — вертикальный, 7:12. Если у изображения другие пропорции, при загрузке вы сможете выбрать нужный фрагмент.', '• Формат файла — JPEG или PNG.', '• Вес файла — до 10 МБ.', 'Проверьте, что в кадре остались детали, важные для вашего замысла. Посмотрите, хорошо ли читается иллюстрация в размере карты на экране. При увеличении проверьте, нет ли случайного размытия или других дефектов.', 'Макет для печати команда запросит отдельно, если предложит включить вашу карту в печатную колоду.', '@profile Имя автора под картами берётся из профиля. Его можно изменить в профиле.']],
    en: ['Technical requirements', ['• Card format — vertical, 7:12. If your image has other proportions, you will be able to choose the right part when uploading.', '• File format — JPEG or PNG.', '• File size — up to 10 MB.', 'Check that the details important to your idea stay in the frame. See whether the illustration reads well at card size on screen. Zoom in to check for accidental blur or other defects.', 'The team will ask for a print layout separately if it offers to include your card in a printed deck.', '@profile The author name under the cards comes from your profile. You can change it in your profile.']] },
];
const KEYS = SECTIONS.map((s) => s.key);
const INTRO = { ru: 'Мы создаём эти карты, чтобы людям легче было начать разговор о чём-то настоящем.', en: 'We create these cards to make it easier for people to start a conversation about something real.' };

function sections(lang = 'ru') {
  const L = lang === 'en' ? 'en' : 'ru';
  return SECTIONS.map((s) => ({ key: s.key, title: s[L][0], paragraphs: s[L][1], guide: s.guide, audio: s.audio || null }));
}
const readKeys = (userId) => db.prepare('SELECT section FROM author_criteria_reads WHERE user_id = ?').all(userId).map((r) => r.section).filter((k) => KEYS.includes(k));
/** Уже подававший работы автор ознакомление прошёл (условие действует для первой подачи). */
const hasSubmitted = (userId) => !!db.prepare('SELECT 1 FROM works WHERE artist_id = ? LIMIT 1').get(userId);
function progress(userId) {
  const read = userId ? readKeys(userId) : [];
  const prior = userId ? hasSubmitted(userId) : false;
  return { read, total: KEYS.length, allRead: read.length === KEYS.length, done: read.length === KEYS.length || prior, priorSubmissions: prior };
}
function mark(userId, section, isRead) {
  if (!KEYS.includes(section)) return { error: 'not_found' };
  if (isRead) db.prepare('INSERT OR IGNORE INTO author_criteria_reads (user_id, section) VALUES (?, ?)').run(userId, section);
  else db.prepare('DELETE FROM author_criteria_reads WHERE user_id = ? AND section = ?').run(userId, section);
  return { ok: true, progress: progress(userId) };
}
/** Можно ли подать работу (первая подача — после прочтения всех 10 разделов). */
const canSubmit = (userId) => progress(userId).done;

let guideCache = null;
function fullGuide() {
  if (!guideCache) guideCache = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'author-guide.json'), 'utf8'));
  return guideCache;
}
const DOCX = path.join(__dirname, 'data', 'guide-authors.docx');
const SHIP = path.join(__dirname, 'data', 'guide-authors-ship.jpg');
const PDF = path.join(__dirname, 'data', 'Dialogue_Cards_Author_Guide_RU.pdf'); // утверждённый гайд, 07.12.2026

module.exports = { SECTIONS, KEYS, INTRO, sections, progress, mark, canSubmit, fullGuide, DOCX, PDF, SHIP };
