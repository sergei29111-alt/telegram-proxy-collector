import type { FastifyBaseLogger } from 'fastify';
import type { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import { describe, expect, it } from 'vitest';
import { testContext } from '../test-utils.js';
import { setupBot } from './board.js';
import { createBot } from './bot.js';

const botInfo = {
  id: 1,
  is_bot: true,
  first_name: 'Доска',
  username: 'team_board_bot',
} as unknown as Bot['botInfo'];
const log = { error: () => {} } as unknown as FastifyBaseLogger;
const GROUP = -1001234567890;

function setup(publicUrl: string | undefined = 'https://board.example.ru') {
  const ctx = testContext();
  ctx.config = { ...ctx.config, PUBLIC_URL: publicUrl };
  const bot = createBot(
    { BOT_TOKEN: '1:x', TELEGRAM_API_ROOT: 'https://relay.example', TELEGRAM_PROXY: undefined },
    log,
    ctx,
  );
  bot.botInfo = botInfo;
  const calls: { method: string; payload: Record<string, unknown> }[] = [];
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: true } as never;
  });
  return { bot, calls, ctx };
}

const command = (chat: Update['message'] extends infer M ? M : never, extra = {}): Update =>
  ({
    update_id: 1,
    message: {
      message_id: 10,
      date: 0,
      from: { id: 201, is_bot: false, first_name: 'Алиса' },
      text: '/board',
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
      ...(chat as object),
      ...extra,
    },
  }) as Update;

describe('/board и кнопка меню', () => {
  it('в группе — URL-кнопка с прямой ссылкой на Mini App в том же топике', async () => {
    const { bot, calls } = setup();
    await bot.handleUpdate(
      command(
        { chat: { id: GROUP, type: 'supergroup', title: 'Команда', is_forum: true } } as never,
        {
          message_thread_id: 646,
          is_topic_message: true,
        },
      ),
    );
    expect(calls).toHaveLength(1);
    const p = calls[0]?.payload as {
      message_thread_id?: number;
      reply_markup: { inline_keyboard: { text: string; url?: string }[][] };
    };
    expect(p.message_thread_id).toBe(646);
    expect(p.reply_markup.inline_keyboard[0]?.[0]).toEqual({
      text: 'Открыть доску',
      url: 'https://t.me/team_board_bot?startapp',
    });
  });

  it('в чужой группе молчит', async () => {
    const { bot, calls } = setup();
    await bot.handleUpdate(
      command({ chat: { id: -100999, type: 'supergroup', title: 'X' } } as never),
    );
    expect(calls).toHaveLength(0);
  });

  it('в личке — web_app-кнопка', async () => {
    const { bot, calls } = setup();
    await bot.handleUpdate(
      command({ chat: { id: 201, type: 'private', first_name: 'Алиса' } } as never),
    );
    const p = calls[0]?.payload as {
      reply_markup: { inline_keyboard: { web_app?: { url: string } }[][] };
    };
    expect(p.reply_markup.inline_keyboard[0]?.[0]?.web_app?.url).toBe('https://board.example.ru/');
  });

  it('setupBot ставит команды и кнопку меню', async () => {
    const { bot, calls, ctx } = setup();
    await setupBot(bot.api, ctx.config);
    expect(calls.map((c) => c.method)).toEqual([
      'setMyCommands',
      'setMyCommands',
      'setChatMenuButton',
    ]);
    expect(calls[2]?.payload).toEqual({
      menu_button: {
        type: 'web_app',
        text: 'Доска',
        web_app: { url: 'https://board.example.ru/' },
      },
    });
  });
});
