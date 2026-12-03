// Планировщик в процессе приложения, время — Europe/Moscow.
// Этап 1: ночной бэкап и уборка просроченных сессий. Сводки и напоминания — этап 3.
import { Cron } from 'croner';
import type { FastifyBaseLogger } from 'fastify';
import { TIMEZONE } from '../../shared/dates.js';
import { cleanupExpired } from '../auth/sessions.js';
import type { AppContext } from '../context.js';
import { dailyBackup } from '../services/backup.js';

export interface JobDeps {
  ctx: AppContext;
  backupDir: string;
  log: Pick<FastifyBaseLogger, 'info' | 'error'>;
  /** Сообщение владельцу в личку; ошибки отправки не роняют задание. */
  notifyOwner: (text: string) => Promise<unknown>;
}

export const JOBS = {
  async backup({ ctx, backupDir, log, notifyOwner }: JobDeps) {
    try {
      const { file, removed } = await dailyBackup(ctx.sqlite, backupDir, ctx.now());
      log.info({ file, removed: removed.length }, 'бэкап готов');
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      log.error({ message }, 'бэкап не удался');
      await notifyOwner(`⚠️ Бэкап доски не удался: ${message}`).catch(() => {});
      throw e;
    }
  },
  async cleanup({ ctx, log }: JobDeps) {
    log.info(cleanupExpired(ctx), 'уборка: удалены просроченные сессии и запросы входа');
  },
} satisfies Record<string, (deps: JobDeps) => Promise<void>>;

export type JobName = keyof typeof JOBS;

export function startScheduler(deps: JobDeps): Cron[] {
  const run = (name: JobName) => () => {
    JOBS[name](deps).catch(() => {});
  };
  return [
    new Cron('30 3 * * *', { timezone: TIMEZONE, protect: true }, run('backup')),
    new Cron('15 4 * * *', { timezone: TIMEZONE, protect: true }, run('cleanup')),
  ];
}
