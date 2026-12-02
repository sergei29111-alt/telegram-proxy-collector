import type { FastifyBaseLogger } from 'fastify';
import type { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import { describe, expect, it } from 'vitest';
import { createBot } from './bot.js';
import { startReply } from './texts.js';

// Для теста достаточно id и username: getMe не вызывается.
const botInfo = {
  id: 1,
  is_bot: true,
  first_name: 'Доска',
  username: 'team_board_bot',
} as unknown as Bot['botInfo'];

const log = { error: () => {} } as unknown as FastifyBaseLogger;

describe('бот', () => {
  it('на /start отвечает «Бот работает»', async () => {
    expect(startReply()).toBe('Бот работает');

    const bot = createBot({ BOT_TOKEN: '1:x', TELEGRAM_API_ROOT: 'https://relay.example' }, log);
    bot.botInfo = botInfo;
    const calls: { method: string; payload: Record<string, unknown> }[] = [];
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      return { ok: true, result: true } as never;
    });

    const update: Update = {
      update_id: 1,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: 42, type: 'private', first_name: 'Кирилл' },
        from: { id: 42, is_bot: false, first_name: 'Кирилл' },
        text: '/start',
        entities: [{ type: 'bot_command', offset: 0, length: 6 }],
      },
    };
    await bot.handleUpdate(update);

    expect(calls).toEqual([
      { method: 'sendMessage', payload: { chat_id: 42, text: 'Бот работает' } },
    ]);
  });
});
