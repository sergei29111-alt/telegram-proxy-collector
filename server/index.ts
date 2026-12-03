import { buildApp } from './app.js';
import { loadConfigOrExit, openContext } from './bootstrap.js';
import { createBot } from './bot/bot.js';
import { startScheduler } from './jobs/scheduler.js';

const config = loadConfigOrExit();

// До старта Fastify пишем в stdout тем же JSON-форматом.
const earlyLog = {
  info: (obj: object, msg: string) =>
    console.log(JSON.stringify({ level: 30, time: Date.now(), ...obj, msg })),
};
const ctx = await openContext(config, earlyLog);

const app = await buildApp({ ctx });
const bot = createBot(config, app.log, ctx);

await app.listen({ host: config.HOST, port: config.PORT });

const crons = startScheduler({
  ctx,
  backupDir: config.BACKUP_DIR,
  log: app.log,
  notifyOwner: (text) => bot.api.sendMessage(Number(config.OWNER_TG_ID), text),
});

let stopping = false;

// Long polling в том же процессе. Ошибка запуска (например, нет связи с Telegram)
// не роняет сайт: она пишется в лог, а grammY сам повторяет запросы.
// В логе только хост: путь ретранслятора — секрет.
const apiHost = new URL(config.TELEGRAM_API_ROOT).host;
app.log.info({ apiHost }, 'бот: подключение к Telegram');
bot
  .start({
    drop_pending_updates: false,
    allowed_updates: ['message', 'callback_query'],
    onStart: (me) => app.log.info({ bot: me.username, apiHost }, 'бот запущен'),
  })
  .catch((err: unknown) => {
    if (stopping) return;
    app.log.error(
      { message: err instanceof Error ? err.message : String(err) },
      'бот остановлен с ошибкой',
    );
  });

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'остановка');
  // Если Telegram недоступен, остановка бота может зависнуть — не ждём дольше 15 секунд.
  setTimeout(() => process.exit(0), 15_000).unref();
  for (const c of crons) c.stop();
  // Сначала бот: он подтверждает последний апдейт и прекращает getUpdates,
  // поэтому новый контейнер не получает 409 Conflict.
  await bot.stop().catch(() => {});
  await app.close();
  ctx.sqlite.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
