// Дайджест и недельная сводка: выборка из базы и отправка в топики группы.
import { and, eq, gte, isNull, lte, ne } from 'drizzle-orm';
import { InlineKeyboard } from 'grammy';
import { mskMidnightUtc, mskTime, todayMsk } from '../../shared/dates.js';
import { boardLink } from '../bot/links.js';
import { digestParts, type ReportTask, weeklyParts, weekStartOf } from '../bot/reports.js';
import { OPEN_BOARD_BUTTON } from '../bot/texts.js';
import type { AppContext } from '../context.js';
import { members, tasks } from '../db/schema.js';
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
