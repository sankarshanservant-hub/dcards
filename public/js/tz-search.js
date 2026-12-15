// Поиск часового пояса в форме онлайн-встречи (15.12.2026): одно поле находит пояс по городу (по-русски и по-английски)
// и по идентификатору («Бангкок», «Bangkok», «Asia/Bangkok» — один и тот же пояс). Сам выбор остаётся в <select name="timezone">:
// он хранит идентификатор пояса, автоопределение, частые и полный список; поиск только ставит его значение и шлёт change.
import { esc, tt } from './util.js';

// Русские названия городов поясов (именительный падеж) — для поиска; остальное находится по английскому названию и идентификатору.
const RU = {
  'Europe/Moscow': 'Москва', 'Europe/Kaliningrad': 'Калининград', 'Europe/Samara': 'Самара', 'Europe/Volgograd': 'Волгоград', 'Europe/Saratov': 'Саратов',
  'Europe/Ulyanovsk': 'Ульяновск', 'Europe/Astrakhan': 'Астрахань', 'Europe/Kirov': 'Киров', 'Asia/Yekaterinburg': 'Екатеринбург', 'Asia/Omsk': 'Омск',
  'Asia/Novosibirsk': 'Новосибирск', 'Asia/Barnaul': 'Барнаул', 'Asia/Tomsk': 'Томск', 'Asia/Novokuznetsk': 'Новокузнецк', 'Asia/Krasnoyarsk': 'Красноярск',
  'Asia/Irkutsk': 'Иркутск', 'Asia/Chita': 'Чита', 'Asia/Yakutsk': 'Якутск', 'Asia/Vladivostok': 'Владивосток', 'Asia/Magadan': 'Магадан',
  'Asia/Sakhalin': 'Сахалин', 'Asia/Kamchatka': 'Камчатка', 'Europe/Kyiv': 'Киев', 'Europe/Kiev': 'Киев', 'Europe/Minsk': 'Минск', 'Europe/Riga': 'Рига',
  'Europe/Vilnius': 'Вильнюс', 'Europe/Tallinn': 'Таллин', 'Europe/Chisinau': 'Кишинёв', 'Asia/Almaty': 'Алматы', 'Asia/Tashkent': 'Ташкент',
  'Asia/Bishkek': 'Бишкек', 'Asia/Dushanbe': 'Душанбе', 'Asia/Ashgabat': 'Ашхабад', 'Asia/Baku': 'Баку', 'Asia/Tbilisi': 'Тбилиси', 'Asia/Yerevan': 'Ереван',
  'Europe/Istanbul': 'Стамбул', 'Asia/Dubai': 'Дубай', 'Asia/Kolkata': 'Калькутта Индия Дели Мумбаи', 'Asia/Kathmandu': 'Катманду', 'Asia/Colombo': 'Коломбо',
  'Asia/Bangkok': 'Бангкок', 'Asia/Ho_Chi_Minh': 'Хошимин', 'Asia/Jakarta': 'Джакарта', 'Asia/Makassar': 'Макасар Бали', 'Asia/Singapore': 'Сингапур',
  'Asia/Kuala_Lumpur': 'Куала-Лумпур', 'Asia/Shanghai': 'Шанхай Пекин Китай', 'Asia/Hong_Kong': 'Гонконг', 'Asia/Tokyo': 'Токио', 'Asia/Seoul': 'Сеул',
  'Asia/Jerusalem': 'Иерусалим', 'Asia/Tel_Aviv': 'Тель-Авив', 'Europe/Berlin': 'Берлин', 'Europe/Paris': 'Париж', 'Europe/London': 'Лондон',
  'Europe/Madrid': 'Мадрид', 'Europe/Rome': 'Рим', 'Europe/Vienna': 'Вена', 'Europe/Prague': 'Прага', 'Europe/Warsaw': 'Варшава', 'Europe/Belgrade': 'Белград',
  'Europe/Athens': 'Афины', 'Europe/Helsinki': 'Хельсинки', 'Europe/Amsterdam': 'Амстердам', 'Europe/Brussels': 'Брюссель', 'Europe/Zurich': 'Цюрих',
  'Europe/Stockholm': 'Стокгольм', 'Europe/Oslo': 'Осло', 'Europe/Copenhagen': 'Копенгаген', 'Europe/Lisbon': 'Лиссабон', 'Europe/Dublin': 'Дублин',
  'Europe/Bucharest': 'Бухарест', 'Europe/Sofia': 'София', 'Europe/Budapest': 'Будапешт', 'Africa/Cairo': 'Каир', 'Africa/Johannesburg': 'Йоханнесбург',
  'America/New_York': 'Нью-Йорк', 'America/Chicago': 'Чикаго', 'America/Denver': 'Денвер', 'America/Los_Angeles': 'Лос-Анджелес', 'America/Toronto': 'Торонто',
  'America/Vancouver': 'Ванкувер', 'America/Mexico_City': 'Мехико', 'America/Sao_Paulo': 'Сан-Паулу', 'America/Argentina/Buenos_Aires': 'Буэнос-Айрес',
  'Australia/Sydney': 'Сидней', 'Australia/Melbourne': 'Мельбурн', 'Pacific/Auckland': 'Окленд', UTC: 'UTC Гринвич',
};
const norm = (s) => String(s).toLowerCase().replace(/ё/g, 'е').replace(/[_\-/]+/g, ' ').replace(/\s+/g, ' ').trim();
const city = (z) => String(z).split('/').pop().replace(/_/g, ' ');

/** Подключить поиск к select: box — обёртка с [data-tz-q], [data-tz-clear], [data-tz-res]. */
export function wireTzSearch(box, select) {
  const q = box.querySelector('[data-tz-q]'); const clear = box.querySelector('[data-tz-clear]'); const res = box.querySelector('[data-tz-res]');
  const zones = [...new Set([...select.options].map((o) => o.value).filter(Boolean))];
  const index = zones.map((z) => ({ z, hay: norm(`${z} ${city(z)} ${RU[z] || ''}`), label: RU[z] ? `${RU[z].split(' ')[0]} · ${z}` : z }));
  let hits = []; let act = -1;
  const close = () => { res.hidden = true; res.innerHTML = ''; hits = []; act = -1; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant'); };
  const mark = () => {
    res.querySelectorAll('[role=option]').forEach((li, i) => { li.classList.toggle('on', i === act); li.setAttribute('aria-selected', String(i === act)); });
    if (act >= 0) { q.setAttribute('aria-activedescendant', `tzo-${act}`); const li = res.children[act]; if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' }); } else q.removeAttribute('aria-activedescendant');
  };
  const draw = () => {
    const s = norm(q.value); clear.hidden = !q.value;
    if (!s) return close();
    const words = s.split(' ');
    hits = index.filter((x) => words.every((w) => x.hay.includes(w)))
      .sort((a, b) => (norm(city(b.z)).startsWith(s) || norm(RU[b.z] || '').startsWith(s)) - (norm(city(a.z)).startsWith(s) || norm(RU[a.z] || '').startsWith(s)))
      .slice(0, 12);
    act = hits.length ? 0 : -1;
    res.innerHTML = hits.length ? hits.map((x, i) => `<li role="option" id="tzo-${i}" data-z="${esc(x.z)}" aria-selected="false">${esc(x.label)}</li>`).join('')
      : `<li class="tz-none" role="presentation">${esc(tt('Ничего не нашлось', 'Nothing found'))}</li>`;
    res.hidden = false; q.setAttribute('aria-expanded', 'true'); mark();
  };
  const pick = (z) => {
    if (!z) return;
    select.value = z; select.dispatchEvent(new Event('change', { bubbles: true }));
    q.value = ''; clear.hidden = true; close();
    select.focus();
  };
  q.addEventListener('input', draw);
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && hits.length) { e.preventDefault(); act = (act + 1) % hits.length; mark(); }
    else if (e.key === 'ArrowUp' && hits.length) { e.preventDefault(); act = (act - 1 + hits.length) % hits.length; mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (act >= 0 && hits[act]) pick(hits[act].z); }
    else if (e.key === 'Escape' && (q.value || !res.hidden)) { e.preventDefault(); e.stopPropagation(); q.value = ''; clear.hidden = true; close(); }
  });
  res.addEventListener('mousedown', (e) => e.preventDefault()); // не терять фокус поля до выбора
  res.addEventListener('click', (e) => { const li = e.target.closest('[data-z]'); if (li) pick(li.dataset.z); });
  clear.addEventListener('click', () => { q.value = ''; clear.hidden = true; close(); q.focus(); });
  q.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== q) close(); }, 150));
}

export const tzSearchHtml = () => `<div class="tz-search" data-tz-search>
    <div class="tz-q-row"><input type="search" data-tz-q role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="tz-res" autocomplete="off" enterkeyhint="search"
      placeholder="${esc(tt('Найти: город или пояс', 'Find: city or zone'))}" aria-label="${esc(tt('Найти часовой пояс по городу или обозначению', 'Find a time zone by city or zone name'))}">
    <button class="tz-clear" type="button" data-tz-clear hidden aria-label="${esc(tt('Очистить поиск', 'Clear search'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <ul class="tz-res" id="tz-res" data-tz-res role="listbox" aria-label="${esc(tt('Найденные часовые пояса', 'Matching time zones'))}" hidden></ul></div>`;
