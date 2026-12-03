// Режим Telegram Mini App (раздел 9 плана). SDK — локальная копия /telegram-web-app.js,
// подключена в index.html до бандла. initDataUnsafe не используется: всё нужное берём
// из строки initData, которую сервер проверяет по подписи.
import { useEffect, useRef } from 'react';

const webApp = typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;

/** Строка initData: от Telegram или, в разработке, из VITE_DEV_INIT_DATA. */
export const initData: string =
  webApp?.initData || (import.meta.env.DEV ? (import.meta.env.VITE_DEV_INIT_DATA ?? '') : '');

export const isMiniApp = initData !== '';

/** Telegram-клиент, если доска открыта внутри него (не в режиме разработки). */
export const tg = webApp?.initData ? webApp : undefined;

const atLeast = (v: string) => !!tg?.isVersionAtLeast(v);

function applyTheme() {
  if (!tg) return;
  const root = document.documentElement;
  root.classList.add('tg');
  root.dataset.scheme = tg.colorScheme;
  if (atLeast('6.1')) {
    tg.setHeaderColor('secondary_bg_color');
    tg.setBackgroundColor('secondary_bg_color');
  }
}

/** Вызывается один раз до рендера. */
export function initTelegram(): void {
  if (!isMiniApp) return;
  document.documentElement.classList.add('miniapp');
  if (!tg) return;
  applyTheme();
  tg.onEvent('themeChanged', applyTheme);
  tg.ready();
  tg.expand();
  // Без этого прокрутка длинной колонки сворачивает приложение.
  if (atLeast('7.7')) tg.disableVerticalSwipes();

  // Ссылки t.me открываем через Telegram: доска остаётся открытой.
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]');
    const href = a?.getAttribute('href') ?? '';
    if (/^https:\/\/t\.me\//.test(href)) {
      e.preventDefault();
      tg.openTelegramLink(href);
    }
  });
}

/** start_param из подписанной строки: task_<id> → id задачи. */
export function startTaskId(): number | null {
  const param = new URLSearchParams(initData).get('start_param') ?? '';
  const m = /^task_(\d+)$/.exec(param);
  return m ? Number(m[1]) : null;
}

// Системная кнопка «Назад»: стек обработчиков, срабатывает верхний (форма поверх карточки).
const backStack: { current: () => void }[] = [];
let backBound = false;

function syncBack() {
  if (!tg || !atLeast('6.1')) return;
  if (!backBound) {
    tg.BackButton.onClick(() => backStack.at(-1)?.current());
    backBound = true;
  }
  if (backStack.length > 0) tg.BackButton.show();
  else tg.BackButton.hide();
}

/** Пока active, кнопка «Назад» видна и вызывает onBack. */
export function useTelegramBack(active: boolean, onBack: () => void): void {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    if (!active || !tg) return;
    const entry = { current: () => ref.current() };
    backStack.push(entry);
    syncBack();
    return () => {
      const i = backStack.indexOf(entry);
      if (i >= 0) backStack.splice(i, 1);
      syncBack();
    };
  }, [active]);
}

/** Подтверждение закрытия Mini App, пока в форме есть несохранённые изменения. */
export function useClosingConfirmation(dirty: boolean): void {
  useEffect(() => {
    if (!dirty || !tg || !atLeast('6.2')) return;
    tg.enableClosingConfirmation();
    return () => tg.disableClosingConfirmation();
  }, [dirty]);
}

/** Системный запрос «Разрешить боту писать вам». */
export function requestWriteAccess(): Promise<boolean> {
  return new Promise((resolve) => {
    if (!tg || !atLeast('6.9')) return resolve(false);
    tg.requestWriteAccess((ok) => resolve(ok));
  });
}

/** Вопрос «да/нет» системным окном Telegram (в браузере — обычный confirm). */
export function askConfirm(text: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (tg && atLeast('6.2')) tg.showConfirm(text, (ok) => resolve(ok));
    else resolve(window.confirm(text));
  });
}
