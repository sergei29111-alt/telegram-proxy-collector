// Общий старт для сервера и ручных заданий: .env → конфиг → база (копия перед миграцией,
// миграции, сид) → контекст.
import { existsSync } from 'node:fs';
import { type Config, ConfigError, loadConfig } from './config.js';
import { type AppContext, createContext } from './context.js';
import { hasPendingMigrations, openDb, runMigrations } from './db/client.js';
import { seed } from './db/seed.js';
import { preMigrationBackup } from './services/backup.js';

export function loadConfigOrExit(): Config {
  // В разработке переменные берутся из .env; в Docker их передаёт env_file.
  if (existsSync('.env')) process.loadEnvFile('.env');
  try {
    return loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}

export async function openContext(
  config: Config,
  log: { info: (obj: object, msg: string) => void },
): Promise<AppContext> {
  const handle = openDb(config.DATABASE_PATH);
  if (hasPendingMigrations(handle.sqlite)) {
    const hasData = handle.sqlite
      .prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'")
      .get() as { n: number };
    if (hasData.n > 0) {
      const file = await preMigrationBackup(handle.sqlite, config.BACKUP_DIR);
      log.info({ file }, 'копия базы перед миграцией');
    }
    runMigrations(handle);
    log.info({}, 'миграции применены');
  }
  seed(handle.db, {
    ownerTgId: Number(config.OWNER_TG_ID),
    groupChatId: config.GROUP_CHAT_ID ? Number(config.GROUP_CHAT_ID) : null,
  });
  return createContext(handle, config);
}
