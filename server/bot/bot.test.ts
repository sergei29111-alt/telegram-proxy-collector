import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyBaseLogger } from 'fastify';
import { type Bot, HttpError } from 'grammy';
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

    const bot = createBot(
      { BOT_TOKEN: '1:x', TELEGRAM_API_ROOT: 'https://relay.example', TELEGRAM_PROXY: undefined },
      log,
    );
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

  it('с TELEGRAM_PROXY ходит в Telegram через прокси', async () => {
    let seen: (target: string) => void = () => {};
    const connected = new Promise<string>((r) => {
      seen = r;
    });
    const proxy = createServer();
    proxy.on('connect', (req, socket) => {
      seen(String(req.url));
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    const { port } = proxy.address() as AddressInfo;

    const bot = createBot(
      {
        BOT_TOKEN: '1:x',
        TELEGRAM_API_ROOT: 'https://api.telegram.org',
        TELEGRAM_PROXY: `http://127.0.0.1:${port}`,
      },
      log,
    );
    const request = bot.api.getMe().catch(() => {});
    const target = await connected;
    await request;
    proxy.close();

    expect(target).toBe('api.telegram.org:443');
  });

  it('при сетевой ошибке отправка падает, а не повторяется бесконечно', async () => {
    let connects = 0;
    const proxy = createServer();
    proxy.on('connect', (_req, socket) => {
      connects += 1;
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    });
    await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
    const { port } = proxy.address() as AddressInfo;

    const bot = createBot(
      {
        BOT_TOKEN: '1:x',
        TELEGRAM_API_ROOT: 'https://api.telegram.org',
        TELEGRAM_PROXY: `http://127.0.0.1:${port}`,
      },
      log,
    );
    const error = await bot.api.sendMessage(42, 'тест').catch((e: unknown) => e);
    proxy.close();

    expect(error).toBeInstanceOf(HttpError);
    expect(connects).toBe(1);
  }, 10_000);
});
