// Планировщик в процессе приложения, время — Europe/Moscow (раздел 8 плана, «Расписание»).
//
// Бэкап и уборка — обычные cron-задания. Дайджест, вечерний список, сводка и «срок завтра»
// проверяются раз в минуту: время берётся из настроек, каждая отправка помечается в sent_log
// и не повторяется. После перезапуска пропущенная отправка уходит, если с назначенного времени
// прошло меньше 3 часов. Там же раз в минуту — регулярные задачи по расписанию и оповещения
// о задачах, у которых прошло время срока.
import { Cron } from 'croner';
import type { FastifyBaseLogger } from 'fastify';
import { addDays, TIMEZONE, todayMsk, weekdayOf } from '../../shared/dates.js';
import type { Settings } from '../../shared/types.js';
import { cleanupExpired } from '../auth/sessions.js';
import type { AppContext } from '../context.js';
import { dailyBackup } from '../services/backup.js';
import { claimSent, releaseSent } from '../services/notify.js';
import { runRecurring } from '../services/recurring.js';
import {
  PartialSendError,
  sendDigest,
  sendDueReminders,
  sendEvening,
  sendOverdueAlerts,
  sendWeekly,
} from '../services/reports.js';
import { getSettings } from '../services/settings.js';

export interface JobDeps {
  ctx: AppContext;
  backupDir: string;
  log: Pick<FastifyBaseLogger, 'info' | 'error'>;
  /** Сообщение владельцу в личку; ошибки отправки не роняют задание. */
  notifyOwner: (text: string) => Promise<unknown>;
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Задания для ручного запуска: npm run job -- <имя>. Дайджест и сводка уходят без проверки sent_log. */
export const JOBS = {
  async backup({ ctx, backupDir, log, notifyOwner }: JobDeps) {
    try {
      const { file, removed } = await dailyBackup(ctx.sqlite, backupDir, ctx.now());
      log.info({ file, removed: removed.length }, 'бэкап готов');
    } catch (e) {
      const message = errorMessage(e);
      log.error({ message }, 'бэкап не удался');
      await notifyOwner(`⚠️ Бэкап доски не удался: ${message}`).catch(() => {});
      throw e;
    }
  },
  async cleanup({ ctx, log }: JobDeps) {
    log.info(cleanupExpired(ctx), 'уборка: удалены просроченные сессии и запросы входа');
  },
  async digest({ ctx, log }: JobDeps) {
    log.info({ parts: await sendDigest(ctx) }, 'дайджест отправлен');
  },
  async evening({ ctx, log }: JobDeps) {
    log.info({ parts: await sendEvening(ctx) }, 'вечерний список отправлен');
  },
  async recurring({ ctx, log, notifyOwner }: JobDeps) {
    const { created, failed } = runRecurring(ctx, CATCH_UP_MS);
    if (created.length > 0) log.info({ tasks: created }, 'созданы регулярные задачи');
    for (const f of failed) {
      log.error({ recurringId: f.recurringId, message: f.message }, 'регулярная задача не создана');
      await notifyOwner(`⚠️ Регулярная задача «${f.title}» не создана: ${f.message}`).catch(
        () => {},
      );
    }
  },
  async overdue({ ctx, log }: JobDeps) {
    const tasks = await sendOverdueAlerts(ctx, CATCH_UP_MS);
    if (tasks > 0) log.info({ tasks }, 'оповещение о просрочке отправлено');
  },
  async weekly({ ctx, log }: JobDeps) {
    log.info({ parts: await sendWeekly(ctx) }, 'недельная сводка отправлена');
  },
  async due({ ctx, log }: JobDeps) {
    const result = await sendDueReminders(ctx);
    log.info(result, 'напоминания «срок завтра»');
    if (result.failed > 0) throw new Error(`не отправлено напоминаний: ${result.failed}`);
  },
} satisfies Record<string, (deps: JobDeps) => Promise<void>>;

export type JobName = keyof typeof JOBS;

export const CATCH_UP_MS = 3 * 60 * 60 * 1000;

type ScheduledJob = 'digest' | 'evening' | 'weekly' | 'due';

export interface Slot {
  job: ScheduledJob;
  /** Дата по Москве, 'YYYY-MM-DD'. */
  date: string;
  at: Date;
}

/** Отправки, чьё время наступило не больше 3 часов назад. Вчерашние — на случай окна через полночь. */
export function slotsToRun(settings: Settings, now: Date): Slot[] {
  const today = todayMsk(now);
  const slots: Slot[] = [];
  for (const date of [addDays(today, -1), today]) {
    const day = weekdayOf(date);
    const at = (time: string) => new Date(`${date}T${time}:00+03:00`);
    if (day >= 1 && day <= 5) {
      slots.push({ job: 'digest', date, at: at(settings.digest_time) });
      slots.push({ job: 'evening', date, at: at(settings.evening_time) });
    }
    if (day === 5) slots.push({ job: 'weekly', date, at: at(settings.weekly_time) });
    slots.push({ job: 'due', date, at: at(settings.due_reminder_time) });
  }
  const t = now.getTime();
  return slots.filter((s) => s.at.getTime() <= t && t - s.at.getTime() < CATCH_UP_MS);
}

/**
 * Проверка раз в минуту. Ключ в sent_log ставится до отправки: две проверки не отправят
 * дважды. Ошибка до первой отправленной части снимает ключ — следующая минута попробует снова.
 */
export async function runScheduled(deps: JobDeps): Promise<void> {
  const { ctx, log } = deps;
  for (const slot of slotsToRun(getSettings(ctx), ctx.now())) {
    const key = `${slot.job}:${slot.date}`;
    if (!claimSent(ctx, key)) continue;
    try {
      await JOBS[slot.job](deps);
    } catch (e) {
      const partial = e instanceof PartialSendError && e.sentParts > 0;
      if (!partial) releaseSent(ctx, key);
      log.error({ job: slot.job, message: errorMessage(e), partial }, 'отправка не удалась');
    }
  }
  for (const job of ['recurring', 'overdue'] as const) {
    try {
      await JOBS[job](deps);
    } catch (e) {
      log.error({ job, message: errorMessage(e) }, 'отправка не удалась');
    }
  }
}

export function startScheduler(deps: JobDeps): Cron[] {
  const run = (name: JobName) => () => {
    JOBS[name](deps).catch(() => {});
  };
  return [
    new Cron('* * * * *', { timezone: TIMEZONE, protect: true }, () =>
      runScheduled(deps).catch((e: unknown) =>
        deps.log.error({ message: errorMessage(e) }, 'планировщик: ошибка проверки'),
      ),
    ),
    new Cron('30 3 * * *', { timezone: TIMEZONE, protect: true }, run('backup')),
    new Cron('15 4 * * *', { timezone: TIMEZONE, protect: true }, run('cleanup')),
  ];
}
