// Город встречи → часовой пояс. Справочник: GeoNames cities15000 (CC BY 4.0), собирается scripts/build-cities.js.
// Фасилитатор указывает город (и при необходимости страну); пояс определяется здесь, на сервере, вручную не выбирается.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { cityKey } = require('./places-key');

// Привычные русские названия, которых нет в справочнике или которые там записаны иначе.
const ALIASES = [
  { key: 'маяпур', ru: 'Маяпур', cc: 'IN', tz: 'Asia/Kolkata' },
  { key: 'шридхамамаяпур', ru: 'Маяпур', cc: 'IN', tz: 'Asia/Kolkata' },
  { key: 'вриндаван', ru: 'Вриндаван', cc: 'IN', tz: 'Asia/Kolkata' },
  { key: 'вриндавана', ru: 'Вриндаван', cc: 'IN', tz: 'Asia/Kolkata' },
  { key: 'гоа', ru: 'Гоа', cc: 'IN', tz: 'Asia/Kolkata' },
  { key: 'бали', ru: 'Бали', cc: 'ID', tz: 'Asia/Makassar' },
  { key: 'питер', ru: 'Санкт-Петербург', cc: 'RU', tz: 'Europe/Moscow' },
  { key: 'спб', ru: 'Санкт-Петербург', cc: 'RU', tz: 'Europe/Moscow' },
  { key: 'мск', ru: 'Москва', cc: 'RU', tz: 'Europe/Moscow' },
  // частое русское написание Чиангмая (03.12.2026: «Чангмай» не находился)
  { key: 'чангмай', ru: 'Чиангмай', cc: 'TH', tz: 'Asia/Bangkok' },
  { key: 'чиангмай', ru: 'Чиангмай', cc: 'TH', tz: 'Asia/Bangkok' },
];
const COUNTRY_ALIASES = { сша: 'US', usa: 'US', us: 'US', америка: 'US', англия: 'GB', uk: 'GB', британия: 'GB', оаэ: 'AE', uae: 'AE', корея: 'KR', южнаякорея: 'KR', тайланд: 'TH', киргизия: 'KG', молдавия: 'MD', белоруссия: 'BY', чехия: 'CZ' };

let data = null;
function load() {
  if (data) return data;
  const file = path.join(__dirname, 'data', 'cities.json.gz');
  const rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  const entries = rows.map(([id, ru, en, cc, tz, pop, keys, lat, lng]) => ({ id: String(id), ru, en, cc, tz, pop, keys: keys.split('|'), lat, lng }));
  const byKey = new Map(); const byId = new Map(); const zones = new Map();
  for (const e of entries) {
    byId.set(e.id, e);
    for (const k of e.keys) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(e); }
    if (!zones.has(e.cc)) zones.set(e.cc, new Set());
    zones.get(e.cc).add(e.tz);
  }
  ALIASES.forEach((a, i) => {
    const e = { id: 'a' + i, ru: a.ru, en: a.ru, cc: a.cc, tz: a.tz, pop: 0, keys: [a.key], alias: true };
    byId.set(e.id, e);
    if (!byKey.has(a.key)) byKey.set(a.key, []);
    byKey.get(a.key).push(e);
  });
  // Названия стран по-русски и по-английски (Intl), плюс разговорные варианты.
  const ru = new Intl.DisplayNames(['ru'], { type: 'region' }); const en = new Intl.DisplayNames(['en'], { type: 'region' });
  const countries = new Map();
  for (const cc of zones.keys()) {
    for (const n of [ru.of(cc), en.of(cc), cc]) if (n) countries.set(cityKey(n), cc);
  }
  for (const [k, cc] of Object.entries(COUNTRY_ALIASES)) countries.set(cityKey(k), cc);
  const SHORT = { US: 'США', GB: 'Великобритания', AE: 'ОАЭ', KR: 'Южная Корея' };
  data = { entries, byKey, byId, zones, countries, ruName: (cc) => SHORT[cc] || ru.of(cc) || cc };
  return data;
}

/** Код страны по названию; '' — страна не указана; null — не узнали. */
function countryCode(country) {
  const k = cityKey(country);
  if (!k) return '';
  return load().countries.get(k) || null;
}

const option = (e, typed) => {
  const d = load();
  const sameKey = typed && e.keys.includes(cityKey(typed));
  return { placeId: e.id, city: sameKey ? tidy(typed) : shown(e), country: d.ruName(e.cc), cc: e.cc, timezone: e.tz, population: e.pop, lat: e.lat ?? null, lng: e.lng ?? null };
};
const tidy = (s) => { const t = String(s).trim().replace(/\s+/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

/**
 * Определить город и его часовой пояс.
 * → { status: 'ok', place } | { status: 'ambiguous', options } (уточните город и страну) | { status: 'not_found', options? } | { status: 'empty' }
 */
function resolve({ city, country, placeId } = {}) {
  const d = load();
  if (placeId && d.byId.has(String(placeId))) {
    const e = d.byId.get(String(placeId));
    return { status: 'ok', place: option(e, city) };
  }
  const k = cityKey(city);
  if (!k) return { status: 'empty' };
  const cc = countryCode(country);
  if (cc === null) return { status: 'not_found', reason: 'country', options: [] };
  let list = (d.byKey.get(k) || []).filter((e) => !cc || e.cc === cc);
  list = [...list].sort((a, b) => b.pop - a.pop);
  if (!list.length) {
    // Небольшой город в стране с одним часовым поясом — пояс страны.
    if (cc && d.zones.get(cc) && d.zones.get(cc).size === 1) {
      const tz = [...d.zones.get(cc)][0];
      return { status: 'ok', place: { placeId: '', city: tidy(city), country: d.ruName(cc), cc, timezone: tz, population: 0 } };
    }
    return { status: 'not_found', options: suggest(k, cc) };
  }
  const first = list[0];
  const other = list.find((e) => e.tz !== first.tz);
  // Однозначно: у всех совпадений один пояс, или самый крупный город намного больше остальных (Москва, а не Moscow в Айдахо).
  if (!other || (first.pop && first.pop >= 20 * other.pop)) return { status: 'ok', place: option(first, city) };
  const seen = new Set();
  const options = list.filter((e) => { const key = e.cc + e.tz; if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 6).map((e) => option(e, city));
  return { status: 'ambiguous', options };
}

/** Подсказки по началу названия (для «не нашли — может быть, …»). */
function suggest(k, cc) {
  if (k.length < 3) return [];
  const d = load();
  const out = []; const seen = new Set();
  for (const e of d.entries) {
    if (cc && e.cc !== cc) continue;
    if (!e.keys.some((x) => x.startsWith(k))) continue;
    if (seen.has(e.id)) continue;
    seen.add(e.id); out.push(option(e));
    if (out.length >= 6) break;
  }
  return out;
}

// Русские названия, которые в справочнике записаны устаревшими или разговорными (по id GeoNames).
const NAME_FIX = { 524901: 'Москва', 520555: 'Нижний Новгород', 551487: 'Казань' };
const shown = (e) => NAME_FIX[e.id] || e.ru || e.en;
/**
 * Подсказки при вводе города (03.12.2026): по началу названия во всём справочнике, крупные города первыми.
 * Название — то, что совпало с вводом (русское или английское); иначе — русское из справочника.
 * → [{ city, country }] без повторов, не больше limit.
 */
function suggest(q, limit = 6) {
  const k = cityKey(q); if (!k || k.length < 2) return [];
  const d = load(); const hits = []; const seen = new Set();
  const extra = [...d.byId.values()].filter((e) => e.alias);
  for (const e of [...extra, ...d.entries]) { if (seen.has(e.id) || !e.keys.some((x) => x.startsWith(k))) continue; seen.add(e.id); hits.push(e); }
  hits.sort((a, b) => (Number(!!b.alias) - Number(!!a.alias)) || (b.keys.includes(k) - a.keys.includes(k)) || (b.pop - a.pop));
  const out = []; const names = new Set();
  for (const e of hits) {
    const fixed = NAME_FIX[e.id];
    // справочник местами хранит устаревшее русское имя («Кастрама»): если совпал другой ключ — показываем его
    // (полностью введённое название — как ввёл человек; однословное — ключ с заглавной буквы)
    const hit = e.keys.find((x) => x.startsWith(k));
    const fromKey = hit === k ? tidy(q) : hit && /^[а-яё]+$/.test(hit) && !/[\s-]/.test(e.en || e.ru || '') ? hit.charAt(0).toUpperCase() + hit.slice(1) : '';
    const city = fixed && cityKey(fixed).startsWith(k) ? fixed : cityKey(e.ru || '').startsWith(k) ? e.ru : cityKey(e.en || '').startsWith(k) ? e.en : fromKey || shown(e);
    const item = { city, country: d.ruName(e.cc) }; const key = cityKey(item.city) + '|' + item.country;
    if (names.has(key)) continue; names.add(key); out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}
/**
 * Город для подписки «сообщить о встрече в моём городе» — во всём справочнике, а не только среди городов со встречами.
 * Название — как ввёл человек (справочник местами хранит устаревшие русские имена); страна — из справочника.
 * → [{ city, country }] (несколько — если такой город есть в разных странах).
 */
function search(city, country = '') {
  const r = resolve({ city, country });
  const list = r.status === 'ok' ? [r.place] : (r.options || []);
  const seen = new Set();
  return list.map((p) => ({ city: p.city, country: p.country })).filter((p) => { const k = p.city + '|' + p.country; if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * Один ли это город (03.12.2026): «Чиангмай», «Чианг-Май» и «Chiang Mai» — один город. Сначала сравнение написаний,
 * затем — по записи справочника (тот же id GeoNames). Нужен фильтру встреч и подпискам на город.
 */
const placeIdOf = (city) => { const r = resolve({ city }); return r.status === 'ok' && r.place.placeId ? r.place.placeId : null; };
function sameCity(a, b) {
  const ka = cityKey(a); const kb = cityKey(b);
  if (!ka || !kb) return false;
  if (ka === kb) return true;
  const ia = placeIdOf(a); const ib = placeIdOf(b);
  return !!ia && ia === ib;
}

module.exports = { resolve, countryCode, load, search, suggest, sameCity };
