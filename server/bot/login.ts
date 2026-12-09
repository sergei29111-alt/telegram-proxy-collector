// Подтверждение входа в браузере: /start login_<id> в личке → кнопки [Войти] [Это не я].
import { type Bot, InlineKeyboard } from 'grammy';
import { confirmLogin, loginPrompt } from '../auth/bot-login.js';
import type { AppContext } from '../context.js';
import { hasPendingRequest, notifyOwnersAboutAccess } from './access.js';
import { LOGIN_BUTTON_NO, LOGIN_BUTTON_OK, loginConfirmText, loginResultText } from './texts.js';

const START_LOGIN = /^login_([\w-]{8,40})$/;
const CALLBACK = /^login:(ok|no):([\w-]{8,40})$/;

export function registerLogin(bot: Bot, ctx: AppContext): void {
  const pm = bot.chatType('private');

  pm.command('start', async (c, next) => {
    const m = START_LOGIN.exec(c.match.trim());
    if (!m?.[1]) return next();
    const id = m[1];
    const prompt = loginPrompt(ctx, id);
    if (prompt.kind !== 'confirm') {
      await c.reply(loginResultText('expired', c.from.id));
      return;
    }
    await c.reply(loginConfirmText(prompt.device), {
      reply_markup: new InlineKeyboard()
        .text(LOGIN_BUTTON_OK, `login:ok:${id}`)
        .text(LOGIN_BUTTON_NO, `login:no:${id}`),
    });
  });

  bot.callbackQuery(CALLBACK, async (c) => {
    const [, action, id] = c.match as RegExpExecArray;
    if (!id || c.chat?.type !== 'private') {
      await c.answerCallbackQuery();
      return;
    }
    const hadRequest = hasPendingRequest(ctx, c.from.id);
    const result = confirmLogin(ctx, id, c.from, action === 'ok');
    await c.answerCallbackQuery();
    await c.editMessageText(loginResultText(result, c.from.id));
    // Посторонний впервые попросил доступ — владельцы получают кнопки [Дать доступ] [Отклонить].
    if (result === 'no_access' && !hadRequest && hasPendingRequest(ctx, c.from.id)) {
      await notifyOwnersAboutAccess(ctx, {
        id: c.from.id,
        firstName: c.from.first_name,
        lastName: c.from.last_name ?? null,
        username: c.from.username ?? null,
      });
    }
  });
}
