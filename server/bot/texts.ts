// Тексты бота собираются чистыми функциями (правило из CLAUDE.md).

export function startReply(): string {
  return 'Бот работает';
}

export function loginConfirmText(device: string): string {
  return [
    `Вход в доску задач с устройства: ${device}.`,
    '',
    'Если это вы только что нажали «Войти» — подтвердите.',
  ].join('\n');
}

export const LOGIN_BUTTON_OK = 'Войти';
export const LOGIN_BUTTON_NO = 'Это не я';

export function loginResultText(
  result: 'approved' | 'no_access' | 'denied' | 'expired',
  tgUserId: number,
): string {
  switch (result) {
    case 'approved':
      return 'Вход подтверждён. Вернитесь в браузер — доска откроется сама.';
    case 'no_access':
      return `Доступа пока нет, запрос отправлен владельцу.\nВаш Telegram ID: ${tgUserId}`;
    case 'denied':
      return 'Вход отменён. Если это были не вы — просто не обращайте внимания.';
    case 'expired':
      return 'Ссылка для входа устарела. Нажмите «Войти через Telegram» на сайте ещё раз.';
  }
}

/** Приветствие после включения уведомлений в Mini App (проверка, что бот может писать в личку). */
export function dmWelcomeText(): string {
  return [
    'Уведомления включены.',
    '',
    'Сюда придут задачи, которые вам назначили, возвраты с проверки и напоминания о сроках. Что присылать, можно выбрать в настройках доски.',
  ].join('\n');
}

export function boardButtonText(): string {
  return 'Доска задач команды';
}

export const OPEN_BOARD_BUTTON = 'Открыть доску';
