// Long polling с присмотром. Через прокси запрос к Telegram может зависнуть или оборваться:
// тогда бот перезапускается сам, а сайт продолжает работать.
import type { Bot, PollingOptions } from 'grammy';

interface Log {
  info: (obj: object, msg: string) => void;
  warn: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
}

export interface PollingOptionsExt {
  /** Нет ответа от getUpdates дольше этого — перезапуск. */
  stallMs?: number;
  /** Пауза перед перезапуском после ошибки. */
  restartDelayMs?: number;
  checkEveryMs?: number;
  start?: PollingOptions;
  /** Вызывается после каждого успешного запуска бота. */
  onStart?: () => void;
}

export interface Polling {
  stop: () => Promise<void>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function runPolling(bot: Bot, log: Log, opts: PollingOptionsExt = {}): Polling {
  const stallMs = opts.stallMs ?? 3 * 60_000;
  const restartDelayMs = opts.restartDelayMs ?? 10_000;
  let stopping = false;
  let lastOk = Date.now();

  // Каждый ответ getUpdates (даже пустой, раз в 30 секунд) — признак живого бота.
  bot.api.config.use(async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal);
    if (method === 'getUpdates') lastOk = Date.now();
    return res;
  });

  const loop = (async () => {
    while (!stopping) {
      lastOk = Date.now();
      try {
        await bot.start({
          ...opts.start,
          onStart: (me) => {
            lastOk = Date.now();
            log.info({ bot: me.username }, 'бот запущен');
            opts.onStart?.();
          },
        });
        if (!stopping) log.warn({}, 'бот остановился, перезапуск');
      } catch (err) {
        if (stopping) break;
        log.error(
          { message: err instanceof Error ? err.message : String(err) },
          'бот остановлен с ошибкой, перезапуск',
        );
      }
      if (!stopping) await sleep(restartDelayMs);
    }
  })();

  const watchdog = setInterval(() => {
    if (stopping || !bot.isRunning()) return;
    if (Date.now() - lastOk > stallMs) {
      log.warn(
        { silentSec: Math.round((Date.now() - lastOk) / 1000) },
        'бот не получает обновления, перезапуск',
      );
      lastOk = Date.now();
      void bot.stop().catch(() => {});
    }
  }, opts.checkEveryMs ?? 30_000);
  watchdog.unref();

  return {
    async stop() {
      stopping = true;
      clearInterval(watchdog);
      await bot.stop().catch(() => {});
      await Promise.race([loop, sleep(5000)]);
    },
  };
}
