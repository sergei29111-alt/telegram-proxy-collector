// Кнопки запуска доски (раздел 8 плана): /board, кнопка меню и список команд.
import { type Api, type Bot, InlineKeyboard } from 'grammy';
import type { AppContext } from '../context.js';
import { boardLink } from './links.js';
import { boardButtonText, OPEN_BOARD_BUTTON } from './texts.js';

type BoardConfig = Pick<AppContext['config'], 'BOT_USERNAME' | 'PUBLIC_URL' | 'GROUP_CHAT_ID'>;

/** Адрес Mini App для web_app-кнопок; только https. */
export function webAppUrl(config: Pick<BoardConfig, 'PUBLIC_URL'>): string | null {
  const url = config.PUBLIC_URL;
  return url?.startsWith('https://') ? `${url.replace(/\/+$/, '')}/` : null;
}

/**
 * Кнопка доски. web_app-кнопка работает только в личке; в группе — URL-кнопка с прямой ссылкой
 * на Mini App, она откроет доску прямо в текущем чате.
 */
export function boardKeyboard(config: BoardConfig, chatType: string): InlineKeyboard {
  const url = webAppUrl(config);
  if (chatType === 'private' && url) {
    return new InlineKeyboard().webApp(OPEN_BOARD_BUTTON, url);
  }
  return new InlineKeyboard().url(OPEN_BOARD_BUTTON, boardLink(config.BOT_USERNAME));
}

export function registerBoard(bot: Bot, config: BoardConfig): void {
  bot.command('board', async (c) => {
    const type = c.chat.type;
    // В группах бот отвечает только в группе команды.
    if (type !== 'private' && String(c.chat.id) !== config.GROUP_CHAT_ID) return;
    await c.reply(boardButtonText(), { reply_markup: boardKeyboard(config, type) });
  });
}

/** Команды и кнопка меню в личке. Повторный вызов ничего не ломает. */
export async function setupBot(api: Api, config: BoardConfig): Promise<void> {
  await api.setMyCommands(
    [
      { command: 'task', description: 'Создать задачу (ответом на сообщение)' },
      { command: 'board', description: 'Открыть доску' },
    ],
    { scope: { type: 'all_group_chats' } },
  );
  await api.setMyCommands(
    [
      { command: 'start', description: 'Начать' },
      { command: 'board', description: 'Открыть доску' },
      { command: 'settings', description: 'Настроить уведомления' },
    ],
    { scope: { type: 'all_private_chats' } },
  );
  const url = webAppUrl(config);
  if (url) {
    await api.setChatMenuButton({
      menu_button: { type: 'web_app', text: 'Доска', web_app: { url } },
    });
  }
}
