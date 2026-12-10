// Дайджест, вечерний список, оповещения о просрочке, «срок завтра» и недельная сводка: выборка
// из базы и отправка в топики группы.
import { and, eq, gte, inArray, isNotNull, isNull, lte, ne } from 'drizzle-orm';
import { InlineKeyboard } from 'grammy';
import { addDays, mskMidnightUtc, mskMoment, mskTime, todayMsk } from '../../shared/dates.js';
import { boardLink } from '../bot/links.js';
import {
  digestParts,
  dueTomorrowParts,
  eveningParts,
  overdueAlertParts,
  type ReportTask,
  weeklyParts,
  weekStartOf,
} from '../bot/reports.js';
import { OPEN_BOARD_BUTTON } from '../bot/texts.js';
import type { AppContext } from '../context.js';
import { members, tasks } from '../db/schema.js';
import { claimSent, isQuiet, releaseSent } from './notify.js';
import { getSettings } from './settings.js';
import { activeDirections } from './task-info.js';

/** Открытые задачи с именами исполнителей. */
export function openReportTasks(ctx: AppContext): ReportTask[] {
  return ctx.db
    .select({
      id: tasks.id,
      title: tasks.title,
      directionId: tasks.directionId,
      assignee: members.displayName,
      assigneeId: tasks.assigneeId,
      assigneeUsername: members.username,
      dueDate: tasks.dueDate,
      dueTime: tasks.dueTime,
      status: tasks.status,
      isBlocked: tasks.isBlocked,
      blockedReason: tasks.blockedReason,
    })
    .from(tasks)
    .leftJoin(members, eq(members.id, tasks.assigneeId))
    .where(and(isNull(tasks.deletedAt), ne(tasks.status, 'done')))
    .orderBy(tasks.id)
    .all();
}

export function buildDigest(ctx: AppContext): string[] {
  const now = ctx.now();
  return digestParts(openReportTasks(ctx), todayMsk(now), ctx.config.BOT_USERNAME, mskTime(now));
}

export function buildEvening(ctx: AppContext): string[] {
  const now = ctx.now();
  return eveningParts(openReportTasks(ctx), todayMsk(now), ctx.config.BOT_USERNAME, mskTime(now));
}

export function buildWeekly(ctx: AppContext): string[] {
  const now = ctx.now();
  const today = todayMsk(now);
  const done = ctx.db
    .select({ directionId: tasks.directionId })
    .from(tasks)
    .where(
      and(
        isNull(tasks.deletedAt),
        eq(tasks.status, 'done'),
        gte(tasks.doneAt, mskMidnightUtc(weekStartOf(today))),
        lte(tasks.doneAt, now.toISOString()),
      ),
    )
    .all();
  return weeklyParts({
    today,
    time: mskTime(now),
    directions: activeDirections(ctx),
    done,
    open: openReportTasks(ctx),
    bot: ctx.config.BOT_USERNAME,
  });
}

/** Ошибка отправки после части сообщений: сколько частей уже ушло. */
export class PartialSendError extends Error {
  constructor(
    readonly sentParts: number,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

async function send(
  telegram: NonNullable<AppContext['telegram']>,
  chatId: number,
  text: string,
  sentParts: number,
  other: object,
) {
  try {
    await telegram.sendMessage(chatId, text, other);
  } catch (e) {
    throw new PartialSendError(sentParts, e);
  }
}

/**
 * Отправить части в топик группы. General (1) — без message_thread_id.
 * Возвращает число отправленных частей. Ошибка — PartialSendError с числом уже отправленных.
 */
export async function sendToTopic(
  ctx: AppContext,
  topicId: number | null,
  parts: string[],
  withBoardButton: boolean,
  silent = false,
): Promise<number> {
  if (!ctx.telegram) throw new Error('бот не подключён');
  const chatId = Number(ctx.config.GROUP_CHAT_ID);
  if (!chatId) throw new Error('не задан GROUP_CHAT_ID');
  let sent = 0;
  for (const [i, text] of parts.entries()) {
    const last = i === parts.length - 1;
    await send(ctx.telegram, chatId, text, sent, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(silent && { disable_notification: true }),
      ...(topicId !== null && topicId !== 1 && { message_thread_id: topicId }),
      ...(last &&
        withBoardButton && {
          reply_markup: new InlineKeyboard().url(
            OPEN_BOARD_BUTTON,
            boardLink(ctx.config.BOT_USERNAME),
          ),
        }),
    });
    sent++;
  }
  return sent;
}

export async function sendDigest(ctx: AppContext): Promise<number> {
  return sendToTopic(ctx, getSettings(ctx).digest_topic_id, buildDigest(ctx), true);
}

export async function sendWeekly(ctx: AppContext): Promise<number> {
  return sendToTopic(ctx, getSettings(ctx).weekly_topic_id, buildWeekly(ctx), false);
}

export async function sendEvening(ctx: AppContext): Promise<number> {
  return sendToTopic(ctx, getSettings(ctx).digest_topic_id, buildEvening(ctx), true);
}

/**
 * Оповещение о просрочке: задачи со временем срока, у которых оно прошло не больше
 * `windowMs` назад, — одним сообщением в топик дайджеста. Каждая задача и срок — один раз
 * (ключ `overdue:<id>:<дата>T<время>` в sent_log). Задачи без времени попадают в утренний
 * дайджест. Задачу, созданную уже после срока, не объявляем.
 */
export async function sendOverdueAlerts(ctx: AppContext, windowMs: number): Promise<number> {
  const now = ctx.now();
  const today = todayMsk(now);
  const candidates = ctx.db
    .select({
      id: tasks.id,
      dueDate: tasks.dueDate,
      dueTime: tasks.dueTime,
      createdAt: tasks.createdAt,
    })
    .from(tasks)
    .where(
      and(
        isNull(tasks.deletedAt),
        ne(tasks.status, 'done'),
        isNotNull(tasks.dueTime),
        inArray(tasks.dueDate, [addDays(today, -1), today]),
      ),
    )
    .all()
    .filter((t) => {
      const at = mskMoment(t.dueDate ?? '', t.dueTime ?? '').getTime();
      return at <= now.getTime() && now.getTime() - at < windowMs && Date.parse(t.createdAt) <= at;
    });
  if (candidates.length === 0) return 0;

  const claimed = new Map<number, string>();
  for (const t of candidates) {
    const key = `overdue:${t.id}:${t.dueDate}T${t.dueTime}`;
    if (claimSent(ctx, key)) claimed.set(t.id, key);
  }
  if (claimed.size === 0) return 0;

  const list = openReportTasks(ctx).filter((t) => claimed.has(t.id));
  try {
    await sendToTopic(
      ctx,
      getSettings(ctx).digest_topic_id,
      overdueAlertParts(list, today, ctx.config.BOT_USERNAME),
      false,
      isQuiet(ctx),
    );
  } catch (e) {
    if (!(e instanceof PartialSendError && e.sentParts > 0)) {
      for (const key of claimed.values()) releaseSent(ctx, key);
    }
    throw e;
  }
  return claimed.size;
}

/**
 * «Срок завтра» — одним сообщением в топик дайджеста, с упоминанием исполнителей (решение
 * владельца 10.12: всё о задачах — в группу). Каждая задача и дата — один раз (ключ
 * `due:<id>:<дата>`). Сетевая ошибка до первой части освобождает ключи, чтобы следующий запуск
 * попробовал снова.
 */
export async function sendDueReminders(ctx: AppContext): Promise<{ sent: number; failed: number }> {
  const now = ctx.now();
  const tomorrow = addDays(todayMsk(now), 1);
  const list = openReportTasks(ctx).filter(
    (t) => t.dueDate === tomorrow && t.assigneeId !== null && t.assigneeId !== undefined,
  );
  if (list.length === 0) return { sent: 0, failed: 0 };
  const flags = new Map(
    ctx.db
      .select({ id: members.id, notifyDue: members.notifyDue, isActive: members.isActive })
      .from(members)
      .where(
        inArray(
          members.id,
          list.map((t) => t.assigneeId ?? 0),
        ),
      )
      .all()
      .map((m) => [m.id, m.isActive && m.notifyDue]),
  );
  const claimed = new Map<number, string>();
  for (const t of list) {
    const key = `due:${t.id}:${tomorrow}`;
    if (claimSent(ctx, key)) claimed.set(t.id, key);
  }
  if (claimed.size === 0) return { sent: 0, failed: 0 };

  const tasks = list
    .filter((t) => claimed.has(t.id))
    .map((t) => ({ ...t, ping: flags.get(t.assigneeId ?? 0) ?? false }))
    .sort((a, b) => (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99') || a.id - b.id);
  try {
    await sendToTopic(
      ctx,
      getSettings(ctx).digest_topic_id,
      dueTomorrowParts(tasks, tomorrow, ctx.config.BOT_USERNAME),
      false,
      isQuiet(ctx),
    );
  } catch (e) {
    if (e instanceof PartialSendError && e.sentParts > 0) {
      return { sent: tasks.length, failed: 0 };
    }
    for (const key of claimed.values()) releaseSent(ctx, key);
    return { sent: 0, failed: tasks.length };
  }
  return { sent: tasks.length, failed: 0 };
}
