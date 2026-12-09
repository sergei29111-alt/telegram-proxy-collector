// Личные уведомления (раздел 8 плана). Ответ 403 (бота заблокировали или не запускали) →
// can_dm = 0, удачная отправка → can_dm = 1: плашка «Включите уведомления» на доске
// пропадает сама.
import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { InlineKeyboard } from 'grammy';
import { addDays, inTimeRange, mskTime, todayMsk } from '../../shared/dates.js';
import type { Task } from '../../shared/types.js';
import { webAppUrl } from '../bot/board.js';
import { taskAppLink } from '../bot/links.js';
import {
  assignedText,
  dueTomorrowText,
  OPEN_TASK_BUTTON,
  returnedText,
  reviewText,
} from '../bot/texts.js';
import type { AppContext } from '../context.js';
import { type MemberRow, members, sentLog, tasks } from '../db/schema.js';
import { getSettings } from './settings.js';
import { cardInfo, findMember } from './task-info.js';

export type DmResult = 'sent' | 'blocked' | 'failed';

export async function sendDm(
  ctx: AppContext,
  memberId: number,
  text: string,
  other?: object,
): Promise<DmResult> {
  if (!ctx.telegram) return 'failed';
  try {
    await ctx.telegram.sendMessage(memberId, text, other);
    setCanDm(ctx, memberId, true);
    return 'sent';
  } catch (e) {
    const code = (e as { error_code?: number }).error_code;
    // 400 «chat not found» — человек ни разу не открывал бота.
    if (code === 403 || code === 400) {
      setCanDm(ctx, memberId, false);
      return 'blocked';
    }
    return 'failed';
  }
}

function setCanDm(ctx: AppContext, id: number, canDm: boolean) {
  ctx.db.update(members).set({ canDm }).where(eq(members.id, id)).run();
}

/** В тихие часы уведомления приходят без звука. */
export function isQuiet(ctx: AppContext): boolean {
  const { from, to } = getSettings(ctx).quiet_hours;
  return inTimeRange(mskTime(ctx.now()), from, to);
}

/** [Открыть]: в личке — web_app-кнопка на карточку, без https-адреса — прямая ссылка. */
export function openTaskKeyboard(ctx: AppContext, taskId: number): InlineKeyboard {
  const url = webAppUrl(ctx.config);
  return url
    ? new InlineKeyboard().webApp(OPEN_TASK_BUTTON, `${url}?task=${taskId}`)
    : new InlineKeyboard().url(OPEN_TASK_BUTTON, taskAppLink(ctx.config.BOT_USERNAME, taskId));
}

type NotifyFlag = 'notifyAssigned' | 'notifyReview' | 'notifyReturned' | 'notifyDue';

async function notifyMember(
  ctx: AppContext,
  member: MemberRow | undefined,
  flag: NotifyFlag,
  text: string,
  taskId: number,
): Promise<DmResult | null> {
  if (!member?.isActive || !member[flag]) return null;
  return sendDm(ctx, member.id, text, {
    reply_markup: openTaskKeyboard(ctx, taskId),
    ...(isQuiet(ctx) && { disable_notification: true }),
  });
}

// Отправки идут в фоне и не задерживают ответ API. Тесты дожидаются их через flushNotifications.
const pending = new Set<Promise<unknown>>();

function background(p: Promise<unknown>) {
  const tracked = p.catch(() => {});
  pending.add(tracked);
  void tracked.finally(() => pending.delete(tracked));
}

export async function flushNotifications(): Promise<void> {
  while (pending.size > 0) await Promise.all([...pending]);
}

type TaskState = Pick<Task, 'status' | 'assigneeId'>;

export interface TaskChange {
  actorId: number;
  /** null — задачу только что создали. */
  before: TaskState | null;
  after: Task;
  /** Причина возврата. */
  note?: string | null;
}

/** Назначение, отправка на проверку и возврат с проверки — сразу после изменения задачи. */
export function taskChanged(ctx: AppContext, change: TaskChange): void {
  if (!ctx.telegram) return;
  const { actorId, before, after } = change;
  const jobs: Promise<unknown>[] = [];
  const by = () => findMember(ctx, actorId)?.displayName ?? 'кто-то';
  const info = () => cardInfo(ctx, after);

  // Назначили исполнителем — новому исполнителю, в том числе если человек назначил себя сам
  // (решение владельца 09.12). Исключение — «Взять в работу»: смена статуса назначает
  // задачу только на того, кто нажал кнопку.
  const takenByStatus = before !== null && before.status !== after.status;
  if (
    after.assigneeId !== null &&
    after.assigneeId !== (before?.assigneeId ?? null) &&
    !(takenByStatus && after.assigneeId === actorId)
  ) {
    const m = findMember(ctx, after.assigneeId);
    jobs.push(notifyMember(ctx, m, 'notifyAssigned', assignedText(info(), by()), after.id));
  }

  // Ушла на проверку — постановщику; если постановщик отключён — владельцам.
  if (before && before.status !== 'review' && after.status === 'review') {
    const creator = findMember(ctx, after.creatorId);
    const recipients = creator?.isActive
      ? [creator]
      : ctx.db
          .select()
          .from(members)
          .where(and(eq(members.role, 'owner'), eq(members.isActive, true)))
          .all();
    for (const m of recipients) {
      if (m.id === actorId) continue;
      jobs.push(notifyMember(ctx, m, 'notifyReview', reviewText(info(), by()), after.id));
    }
  }

  // Вернули с проверки — исполнителю, с причиной.
  if (
    before?.status === 'review' &&
    (after.status === 'new' || after.status === 'in_progress') &&
    after.assigneeId !== null &&
    after.assigneeId !== actorId
  ) {
    const m = findMember(ctx, after.assigneeId);
    const text = returnedText(info(), by(), change.note ?? null);
    jobs.push(notifyMember(ctx, m, 'notifyReturned', text, after.id));
  }

  if (jobs.length > 0) background(Promise.all(jobs));
}

// ── sent_log: каждая отправка по расписанию — один раз ──

/** Занять ключ. false — уже отправлено (или отправляется). */
export function claimSent(ctx: AppContext, key: string): boolean {
  const r = ctx.db
    .insert(sentLog)
    .values({ key, sentAt: ctx.now().toISOString() })
    .onConflictDoNothing()
    .run();
  return r.changes > 0;
}

export function releaseSent(ctx: AppContext, key: string): void {
  ctx.db.delete(sentLog).where(eq(sentLog.key, key)).run();
}

/**
 * «Срок завтра» — исполнителям, один раз на задачу и дату. Сетевая ошибка освобождает ключ,
 * чтобы следующий запуск попробовал снова.
 */
export async function sendDueReminders(ctx: AppContext): Promise<{ sent: number; failed: number }> {
  const tomorrow = addDays(todayMsk(ctx.now()), 1);
  const rows = ctx.db
    .select()
    .from(tasks)
    .where(
      and(
        eq(tasks.dueDate, tomorrow),
        ne(tasks.status, 'done'),
        isNull(tasks.deletedAt),
        isNotNull(tasks.assigneeId),
      ),
    )
    .orderBy(tasks.id)
    .all();
  const people = new Map(
    rows.length === 0
      ? []
      : ctx.db
          .select()
          .from(members)
          .where(
            inArray(
              members.id,
              rows.map((r) => r.assigneeId ?? 0),
            ),
          )
          .all()
          .map((m) => [m.id, m]),
  );
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const m = people.get(row.assigneeId ?? 0);
    if (!m?.isActive || !m.notifyDue) continue;
    const key = `due:${row.id}:${tomorrow}`;
    if (!claimSent(ctx, key)) continue;
    const result = await notifyMember(
      ctx,
      m,
      'notifyDue',
      dueTomorrowText(cardInfo(ctx, row)),
      row.id,
    );
    if (result === 'sent') sent++;
    if (result === 'failed') {
      failed++;
      releaseSent(ctx, key);
    }
  }
  return { sent, failed };
}
