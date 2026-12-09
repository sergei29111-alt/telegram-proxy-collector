// Бот для тестов: апдейты подаются через handleUpdate, исходящие вызовы перехватываются.
import type { FastifyBaseLogger } from 'fastify';
import type { Bot } from 'grammy';
import type { Message, Update } from 'grammy/types';
import type { AppContext } from '../context.js';
import { testContext } from '../test-utils.js';
import { createBot } from './bot.js';

export const GROUP = -1001234567890;
export const BOT_USERNAME = 'team_board_bot';

const botInfo = {
  id: 1,
  is_bot: true,
  first_name: 'Доска',
  username: BOT_USERNAME,
} as unknown as Bot['botInfo'];

export interface Call {
  method: string;
  payload: Record<string, unknown>;
}

export function testBot(opts: { ctx?: AppContext; publicUrl?: string; now?: () => Date } = {}) {
  const ctx = opts.ctx ?? testContext({ now: opts.now });
  ctx.config = { ...ctx.config, PUBLIC_URL: opts.publicUrl ?? 'https://board.example.ru' };
  /** Всё, что бот записал в лог. */
  const logged: unknown[][] = [];
  const record = (...args: unknown[]) => {
    logged.push(args);
  };
  const log = { error: record, info: record, warn: record, debug: record };
  const bot = createBot(
    { BOT_TOKEN: '1:x', TELEGRAM_API_ROOT: 'https://relay.example', TELEGRAM_PROXY: undefined },
    log as unknown as FastifyBaseLogger,
    ctx,
  );
  bot.botInfo = botInfo;
  const calls: Call[] = [];
  /** Ответ Telegram на вызов; по умолчанию — успех. */
  let respond: (call: Call) => unknown = () => undefined;
  let nextId = 1000;
  bot.api.config.use(async (_prev, method, payload) => {
    const call = { method, payload: payload as Record<string, unknown> };
    calls.push(call);
    const custom = respond(call);
    if (custom) return custom as never;
    if (method === 'sendMessage') {
      const p = call.payload;
      const result = { message_id: nextId++, date: 0, chat: { id: p.chat_id }, text: p.text };
      return { ok: true, result } as never;
    }
    return { ok: true, result: true } as never;
  });
  ctx.telegram = bot.api;

  let updateId = 1;
  let messageId = 10;
  /** Сообщение в группе; topic — номер топика или undefined для General. */
  const groupMessage = (
    text: string,
    p: { from?: number; topic?: number; extra?: Partial<Message>; caption?: boolean } = {},
  ): Update => {
    const m: Record<string, unknown> = {
      message_id: messageId++,
      date: 0,
      chat: { id: GROUP, type: 'supergroup', title: 'Команда', is_forum: true },
      from: { id: p.from ?? 201, is_bot: false, first_name: 'Алиса' },
      ...(p.topic ? { message_thread_id: p.topic, is_topic_message: true } : {}),
      ...(p.caption ? { caption: text, photo: [] } : { text }),
      ...p.extra,
    };
    const cmd = /^\/\w+(@\w+)?/.exec(text);
    if (cmd)
      m[p.caption ? 'caption_entities' : 'entities'] = [
        { type: 'bot_command', offset: 0, length: cmd[0].length },
      ];
    return { update_id: updateId++, message: m } as unknown as Update;
  };

  const privateMessage = (
    text: string,
    from = 201,
    extra: Record<string, unknown> = {},
  ): Update => {
    const m: Record<string, unknown> = {
      message_id: messageId++,
      date: 0,
      chat: { id: from, type: 'private', first_name: 'Алиса' },
      from: { id: from, is_bot: false, first_name: 'Алиса', ...extra },
      text,
    };
    const cmd = /^\/\w+/.exec(text);
    if (cmd) m.entities = [{ type: 'bot_command', offset: 0, length: cmd[0].length }];
    return { update_id: updateId++, message: m } as unknown as Update;
  };

  const callback = (
    data: string,
    p: { from?: number; chatId?: number; messageId?: number; text?: string } = {},
  ): Update =>
    ({
      update_id: updateId++,
      callback_query: {
        id: `cb${updateId}`,
        chat_instance: '1',
        from: { id: p.from ?? 201, is_bot: false, first_name: 'Алиса' },
        data,
        message: {
          message_id: p.messageId ?? 1000,
          date: 0,
          chat:
            (p.chatId ?? GROUP) < 0
              ? { id: p.chatId ?? GROUP, type: 'supergroup', title: 'Команда' }
              : { id: p.chatId, type: 'private', first_name: 'Алиса' },
          text: p.text ?? '',
        },
      },
    }) as unknown as Update;

  const sent = (method = 'sendMessage') => calls.filter((c) => c.method === method);

  return {
    ctx,
    bot,
    calls,
    logged,
    sent,
    groupMessage,
    privateMessage,
    callback,
    respondWith: (fn: (call: Call) => unknown) => {
      respond = fn;
    },
  };
}
