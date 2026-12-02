import { autoRetry } from '@grammyjs/auto-retry';
import type { FastifyBaseLogger } from 'fastify';
import { Bot, GrammyError, HttpError } from 'grammy';
import type { Config } from '../config.js';
import { startReply } from './texts.js';

export function createBot(
  config: Pick<Config, 'BOT_TOKEN' | 'TELEGRAM_API_ROOT'>,
  log: FastifyBaseLogger,
): Bot {
  const bot = new Bot(config.BOT_TOKEN, { client: { apiRoot: config.TELEGRAM_API_ROOT } });

  bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60 }));

  bot.command('start', (ctx) => ctx.reply(startReply()));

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
