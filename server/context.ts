// Общие зависимости сервера, бота и планировщика.
import type { Config } from './config.js';
import type { Db, DbHandle } from './db/client.js';
import { PresenceStore } from './services/presence.js';
import { BoardVersion } from './services/version.js';

export type AppConfig = Pick<
  Config,
  | 'NODE_ENV'
  | 'LOG_LEVEL'
  | 'BOT_TOKEN'
  | 'BOT_USERNAME'
  | 'OWNER_TG_ID'
  | 'GROUP_CHAT_ID'
  | 'PUBLIC_URL'
>;

/** Отправка сообщений ботом. Подключается после создания бота; в тестах — подделка. */
export interface TelegramSender {
  sendMessage: (chatId: number, text: string, other?: object) => Promise<unknown>;
  /** Есть у настоящего бота; в части тестов не нужна. */
  editMessageText?: (
    chatId: number,
    messageId: number,
    text: string,
    other?: object,
  ) => Promise<unknown>;
}

export interface AppContext {
  db: Db;
  sqlite: DbHandle['sqlite'];
  config: AppConfig;
  version: BoardVersion;
  /** Кто сейчас на доске (добавлено 14.12). */
  presence: PresenceStore;
  now: () => Date;
  telegram?: TelegramSender;
}

export function createContext(
  handle: DbHandle,
  config: AppConfig,
  opts: { now?: () => Date; version?: BoardVersion } = {},
): AppContext {
  return {
    db: handle.db,
    sqlite: handle.sqlite,
    config,
    version: opts.version ?? new BoardVersion(),
    presence: new PresenceStore(),
    now: opts.now ?? (() => new Date()),
  };
}
