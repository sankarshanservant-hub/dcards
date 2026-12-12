// Состояние подачи работы между страницами (07.12.2026): из шага 2 можно открыть полный гайд или профиль
// и вернуться на то же место — шаг, принятое условие. Только в этой вкладке (sessionStorage), без файлов, на 3 часа.
// Выбранные файлы живут в памяти страницы (artist.js, keepFiles) — возврат стрелкой «Назад» их не теряет (12.12.2026).
// Кнопки «Вернуться к подаче» больше нет (12.12.2026): к подаче возвращает стрелка «Назад».
import { session } from './ui.js';

const KEY = 'dc_submit';
const TTL = 3 * 3600 * 1000;
export function loadSubmit() {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (!s || !session.user || s.uid !== session.user.id || Date.now() - s.t > TTL) return null;
    return s;
  } catch { return null; }
}
export function saveSubmit(s) { try { sessionStorage.setItem(KEY, JSON.stringify({ ...s, uid: session.user && session.user.id, t: Date.now() })); } catch { /* приватный режим */ } }
export function clearSubmit() { try { sessionStorage.removeItem(KEY); } catch { /* */ } }
