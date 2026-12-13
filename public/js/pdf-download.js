// Скачивание PDF так, чтобы с iPhone можно было вернуться в приложение (11.12.2026).
// Проблема: в установленном приложении (PWA на iPhone) переход по ссылке на PDF открывает документ в окне приложения —
// без «Назад», сохранить нельзя, помогает только перезапуск. Поэтому:
//   • iPhone/iPad, установленное приложение — системное меню «Поделиться» с файлом (там «Сохранить в Файлы»);
//     файл подгружается заранее, чтобы меню открылось сразу по нажатию (иначе iOS теряет «жест пользователя»);
//     нет меню «Поделиться» — документ открывается в отдельном окне Safari с кнопкой «Готово» (возврат в приложение);
//   • Safari и остальные браузеры — обычная загрузка (сервер отдаёт Content-Disposition: attachment), страница остаётся на месте.
import { esc, tt, actNote } from './util.js';

const isIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
/** Нужен ли особый путь (меню «Поделиться») — только установленное приложение на iPhone/iPad. */
export const needsShareSheet = () => isIos() && isStandalone();

/** Кнопка «Скачать PDF». url — уже с базовым путём (u(...)). cls — классы кнопки. */
export function pdfDownloadHtml(url, filename, label = tt('Скачать PDF', 'Download PDF'), cls = 'btn y-line sm') {
  return `<a class="${esc(cls)}" href="${esc(url)}" download="${esc(filename)}" data-pdf-dl data-pdf-name="${esc(filename)}">${esc(label)}</a>`;
}

const cache = new Map(); // url → Promise<File>
function loadFile(url, name) {
  if (!cache.has(url)) {
    cache.set(url, fetch(url, { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error('http_' + r.status); return r.blob(); })
      .then((b) => new File([b], name, { type: 'application/pdf' })).catch((e) => { cache.delete(url); throw e; }));
  }
  return cache.get(url);
}

/** Подключить кнопки [data-pdf-dl] внутри root. Повторный вызов безопасен. */
export function wirePdfDownloads(root) {
  if (!root) return;
  const special = needsShareSheet();
  root.querySelectorAll('[data-pdf-dl]').forEach((a) => {
    if (a.dataset.pdfWired) return; a.dataset.pdfWired = '1';
    if (!special) return; // обычная загрузка по ссылке
    const url = a.getAttribute('href'); const name = a.dataset.pdfName || 'document.pdf';
    let file = null; loadFile(url, name).then((f) => { file = f; }).catch(() => {});
    a.addEventListener('click', async (e) => {
      e.preventDefault();
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name }); return; } catch (x) { if (x && x.name === 'AbortError') return; }
      }
      // нет меню «Поделиться» или файл ещё не загрузился — отдельное окно Safari (кнопка «Готово» возвращает в приложение)
      const w = window.open(url, '_blank'); // свой адрес; с 'noopener' браузер возвращает null и ошибку не отличить
      if (!w) actNote(tt('Не получилось открыть файл. Попробуйте ещё раз.', 'Could not open the file. Please try again.'));
    });
  });
}
