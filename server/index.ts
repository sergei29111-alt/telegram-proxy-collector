import { existsSync } from 'node:fs';
import { buildApp } from './app.js';
import { createBot } from './bot/bot.js';
import { ConfigError, loadConfig } from './config.js';

// В разработке переменные берутся из .env; в Docker их передаёт env_file.
if (existsSync('.env')) process.loadEnvFile('.env');

let config: ReturnType<typeof loadConfig>;
try {
  config = loadConfig();
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}

const app = await buildApp({ config });
const bot = createBot(config, app.log);

await app.listen({ host: config.HOST, port: config.PORT });

let stopping = false;

// Long polling в том же процессе. Ошибка запуска (например, нет связи с Telegram)
// не роняет сайт: она пишется в лог, а grammY сам повторяет запросы.
// В логе только хост: путь ретранслятора — секрет.
const apiHost = new URL(config.TELEGRAM_API_ROOT).host;
app.log.info({ apiHost }, 'бот: подключение к Telegram');
bot
  .start({
    drop_pending_updates: false,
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
  // Сначала бот: он подтверждает последний апдейт и прекращает getUpdates,
  // поэтому новый контейнер не получает 409 Conflict.
  await bot.stop().catch(() => {});
  await app.close();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
