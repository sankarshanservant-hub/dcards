// Часовые пояса встречи (UX-аудит 12.12.2026, п.5): смещение GMT считается на момент самой встречи, а не на сегодня —
// иначе летом Лондон подписан «GMT+0», а Нью-Йорк «GMT−5». Без зависимостей от DOM — проверяется в node --test (test/tz.test.js).

/** Подпись смещения пояса tz в момент at: «GMT+1», «GMT-4», «GMT+0» (движки пишут нулевое по-разному — «GMT» или «GMT+0»,
 *  приводим к одному виду). Пустая строка — неизвестный пояс. */
export const tzOffset = (tz, at = new Date()) => {
  try { const v = (new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(at).find((x) => x.type === 'timeZoneName') || {}).value || ''; return v === 'GMT' ? 'GMT+0' : v; } catch { return ''; }
};

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/** Местное «ГГГГ-ММ-ДДTЧЧ:ММ» в поясе tz → момент времени (Date) или null. Так же считает сервер (server/meetings.js zonedToUtc). */
export const zonedToDate = (local, tz) => {
  const m = LOCAL_RE.exec(local || ''); if (!m) return null;
  const want = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = want;
  try {
    for (let i = 0; i < 2; i++) {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).map((x) => [x.type, x.value]));
      t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    }
  } catch { return null; }
  return new Date(t);
};

/** Местное время той же встречи через n недель: тот же час по часам организатора, даже если между датами перевод часов. */
export const addWeeksLocal = (local, n) => {
  const m = LOCAL_RE.exec(local || ''); if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + 7 * n));
  return `${d.toISOString().slice(0, 10)}T${m[4]}:${m[5]}`;
};

/** Смещение пояса tz на местное время встречи local (в этом же поясе); без даты — ''. */
export const tzOffsetAtLocal = (tz, local) => { const at = zonedToDate(local, tz); return at ? tzOffset(tz, at) : ''; };
