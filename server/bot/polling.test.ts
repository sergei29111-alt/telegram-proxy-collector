import { Bot } from 'grammy';
import { describe, expect, it } from 'vitest';
import { runPolling } from './polling.js';

const me = { id: 1, is_bot: true, first_name: 'Доска', username: 'team_board_bot' };

function fakeBot(
  handler: (method: string, calls: number, signal?: AbortSignal) => Promise<unknown>,
) {
  const bot = new Bot('1:x', { client: { apiRoot: 'https://relay.example' } });
  const counts: Record<string, number> = {};
  bot.api.config.use(async (_prev, method, _payload, signal) => {
    counts[method] = (counts[method] ?? 0) + 1;
    const result = await handler(method, counts[method], signal as AbortSignal | undefined);
    return { ok: true, result } as never;
  });
  return { bot, counts };
}

const logs: string[] = [];
const log = {
  info: (_: object, m: string) => logs.push(m),
  warn: (_: object, m: string) => logs.push(m),
  error: (_: object, m: string) => logs.push(m),
};

const until = async (cond: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('не дождались');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const idle = (signal?: AbortSignal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve([]), 30);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new Error('aborted'));
    });
  });

describe('long polling с присмотром', () => {
  it('после ошибки на старте бот перезапускается', async () => {
    logs.length = 0;
    const { bot, counts } = fakeBot(async (method, n, signal) => {
      if (method === 'getMe') {
        if (n === 1) throw new Error('нет связи');
        return me;
      }
      if (method === 'deleteWebhook') return true;
      return idle(signal);
    });
    const p = runPolling(bot, log, { restartDelayMs: 10 });
    await until(() => logs.includes('бот запущен'));
    expect(logs[0]).toBe('бот остановлен с ошибкой, перезапуск');
    expect(counts.getMe).toBe(2);
    await p.stop();
  });

  it('зависший getUpdates — сторож перезапускает бота', async () => {
    logs.length = 0;
    const { bot, counts } = fakeBot(async (method, n, signal) => {
      if (method === 'getMe') return me;
      if (method === 'deleteWebhook') return true;
      // Первый запрос висит, пока его не прервут; дальше — обычный опрос.
      if (n === 1) {
        return new Promise((_r, reject) =>
          signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      }
      return idle(signal);
    });
    const p = runPolling(bot, log, { stallMs: 100, checkEveryMs: 20, restartDelayMs: 10 });
    await until(() => (counts.getUpdates ?? 0) >= 3);
    expect(logs).toContain('бот не получает обновления, перезапуск');
    await p.stop();
  });
});
