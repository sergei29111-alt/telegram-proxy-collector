import { autoRetry } from '@grammyjs/auto-retry';
import type { FastifyBaseLogger } from 'fastify';
import { Bot, GrammyError, HttpError } from 'grammy';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { Config } from '../config.js';
import type { AppContext } from '../context.js';
import { registerAccess } from './access.js';
import { registerAttachments } from './attachments.js';
import { registerBoard } from './board.js';
import { registerCommands } from './commands.js';
import { registerDueRequests } from './due-requests.js';
import { registerForwards } from './forwards.js';
import { registerGroupTasks } from './group-tasks.js';
import { registerLogin } from './login.js';
import { registerSolutions } from './solutions.js';
import { registerTaskButtons } from './task-buttons.js';
import { startReply } from './texts.js';

export function createBot(
  config: Pick<Config, 'BOT_TOKEN' | 'TELEGRAM_API_ROOT' | 'TELEGRAM_PROXY'>,
  log: FastifyBaseLogger,
  ctx?: AppContext,
): Bot {
  const bot = new Bot(config.BOT_TOKEN, {
    client: {
      apiRoot: config.TELEGRAM_API_ROOT,
      // Через прокси запрос может зависнуть. Больше 30 секунд long polling, но не 500 по умолчанию.
      timeoutSeconds: 75,
      // grammY на Node ходит через node-fetch, ему можно передать agent.
      ...(config.TELEGRAM_PROXY && {
        baseFetchConfig: {
          agent: new HttpsProxyAgent(config.TELEGRAM_PROXY),
          compress: true,
        } as never,
      }),
    },
  });

  // Сетевые ошибки не повторяем: по умолчанию auto-retry повторяет их бесконечно, и одна
  // зависшая отправка держит планировщик (protect: true) и очередь сообщений в группу.
  // Плановые рассылки сами повторятся через минуту, long polling перезапускает grammY.
  bot.api.config.use(
    autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60, rethrowHttpErrors: true }),
  );

  if (ctx) {
    registerLogin(bot, ctx);
    registerBoard(bot, ctx.config);
    registerGroupTasks(bot, ctx);
    registerSolutions(bot, ctx);
    registerDueRequests(bot, ctx);
    registerAttachments(bot, ctx);
    registerTaskButtons(bot, ctx);
    registerAccess(bot, ctx);
    registerCommands(bot, ctx);
    registerForwards(bot, ctx);
  } else {
    // Без базы (ручной запуск заданий) бот только отвечает, что работает.
    bot.command('start', (c) => c.reply(startReply()));
  }

  // В лог — только тип ошибки и id апдейта, без текстов сообщений.
  bot.catch((err) => {
    const e = err.error;
    const detail =
      e instanceof GrammyError
        ? { kind: 'telegram', code: e.error_code, description: e.description, method: e.method }
        : e instanceof HttpError
          ? { kind: 'network', message: e.message }
          : { kind: 'handler', message: e instanceof Error ? e.message : String(e) };
    log.error({ updateId: err.ctx.update.update_id, ...detail }, 'ошибка обработки апдейта');
  });

  return bot;
}
