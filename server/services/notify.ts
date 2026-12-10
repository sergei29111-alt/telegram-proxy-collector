// Личные уведомления (раздел 8 плана). Ответ 403 (бота заблокировали или не запускали) →
// can_dm = 0, удачная отправка → can_dm = 1: плашка «Включите уведомления» на доске
// пропадает сама.
import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { InlineKeyboard } from 'grammy';
import { addDays, inTimeRange, mskTime, todayMsk } from '../../shared/dates.js';
import type { EventType, NotifySettings, SolutionKind, Task } from '../../shared/types.js';
import { webAppUrl } from '../bot/board.js';
import { taskAppLink } from '../bot/links.js';
import {
  assignedText,
  blockedText,
  changeLines,
  commentText,
  deletedText,
  dueTomorrowText,
  OPEN_TASK_BUTTON,
  returnedText,
  reviewText,
  solutionPinnedText,
  solutionUnpinnedText,
  statusChangedText,
  taskClosedGroupText,
  taskEditedText,
  unblockedText,
} from '../bot/texts.js';
import type { AppContext } from '../context.js';
import { directions, type MemberRow, members, sentLog, tasks } from '../db/schema.js';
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

/** Переключатель уведомления → столбец members. */
export const NOTIFY_COLUMN = {
  assigned: 'notifyAssigned',
  review: 'notifyReview',
  returned: 'notifyReturned',
  due: 'notifyDue',
  status: 'notifyStatus',
  changes: 'notifyChanges',
  comments: 'notifyComments',
} as const satisfies Record<keyof NotifySettings, keyof MemberRow>;

type NotifyFlag = (typeof NOTIFY_COLUMN)[keyof NotifySettings];

export function notifySettingsOf(m: MemberRow): NotifySettings {
  const result = {} as NotifySettings;
  for (const [key, column] of Object.entries(NOTIFY_COLUMN)) {
    result[key as keyof NotifySettings] = m[column];
  }
  return result;
}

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

/** Запись журнала, которую только что сделала операция с задачей. */
export interface ChangeEvent {
  type: EventType;
  from?: string | number | null;
  to?: string | number | null;
  note?: string | null;
}

/** События, которых не видно по полям задачи. */
export type ChangeExtra =
  | { kind: 'comment'; text: string }
  | { kind: 'solution'; solution: SolutionKind; text: string }
  | { kind: 'unpin'; solution: SolutionKind }
  | { kind: 'deleted' };

export interface TaskChange {
  actorId: number;
  /** null — задачу только что создали. */
  before: TaskState | null;
  after: Task;
  /** Причина возврата. */
  note?: string | null;
  events?: ChangeEvent[];
  extra?: ChangeExtra;
  /** Статус сменили через «Выполнено». */
  solution?: { kind: SolutionKind; text: string };
  /** Изменение пришло из группы — там бот уже ответил. */
  fromGroup?: boolean;
}

interface Outgoing {
  memberId: number;
  flag: NotifyFlag;
  text: string;
}

/**
 * Уведомления о событии задачи — сразу после изменения (раздел 8 плана, «Личные уведомления»).
 * Получатели — постановщик и исполнитель (при смене исполнителя — и прежний). Автор действия
 * о нём не узнаёт; исключение — назначение на себя. Каждому — одно сообщение на изменение.
 */
export function taskChanged(ctx: AppContext, change: TaskChange): void {
  if (!ctx.telegram) return;
  const { actorId, before, after, extra } = change;
  const events = change.events ?? [];
  const out: Outgoing[] = [];
  const got = new Set<number>();
  const send = (id: number | null | undefined, flag: NotifyFlag, text: string) => {
    if (id === null || id === undefined || got.has(id)) return;
    got.add(id);
    out.push({ memberId: id, flag, text });
  };
  const by = findMember(ctx, actorId)?.displayName ?? 'кто-то';
  const info = () => cardInfo(ctx, after);
  const others = [after.creatorId, after.assigneeId, before?.assigneeId].filter(
    (id): id is number => id !== null && id !== undefined && id !== actorId,
  );
  const toOthers = (flag: NotifyFlag, text: string) => {
    for (const id of others) send(id, flag, text);
  };

  if (extra) {
    if (extra.kind === 'comment') toOthers('notifyComments', commentText(after, by, extra.text));
    if (extra.kind === 'solution') {
      toOthers('notifyComments', solutionPinnedText(after, by, extra.solution, extra.text));
    }
    if (extra.kind === 'unpin') {
      toOthers('notifyComments', solutionUnpinnedText(after, by, extra.solution));
    }
    if (extra.kind === 'deleted') toOthers('notifyChanges', deletedText(after, by));
    deliver(ctx, out, after.id);
    return;
  }

  // Назначили исполнителем — новому исполнителю, в том числе если человек назначил себя сам
  // (решение владельца 09.12). Исключение — «Взять в работу»: смена статуса назначает
  // задачу только на того, кто нажал кнопку.
  const takenByStatus = before !== null && before.status !== after.status;
  if (
    after.assigneeId !== null &&
    after.assigneeId !== (before?.assigneeId ?? null) &&
    !(takenByStatus && after.assigneeId === actorId)
  ) {
    got.add(after.assigneeId);
    out.push({
      memberId: after.assigneeId,
      flag: 'notifyAssigned',
      text: assignedText(info(), by),
    });
  }
  if (!before) {
    deliver(ctx, out, after.id);
    return;
  }

  const status = events.find((e) => e.type === 'status');
  const block = events.find((e) => e.type === 'blocked' || e.type === 'unblocked');
  if (status) {
    const from = before.status;
    const to = after.status;
    // Ушла на проверку — постановщику; если постановщик отключён — владельцам.
    if (to === 'review') {
      const creator = findMember(ctx, after.creatorId);
      const reviewers = creator?.isActive
        ? [creator]
        : ctx.db
            .select()
            .from(members)
            .where(and(eq(members.role, 'owner'), eq(members.isActive, true)))
            .all();
      for (const m of reviewers) {
        if (m.id !== actorId) send(m.id, 'notifyReview', reviewText(info(), by, change.solution));
      }
    }
    // Вернули с проверки — исполнителю, с причиной.
    if (
      from === 'review' &&
      (to === 'new' || to === 'in_progress') &&
      after.assigneeId !== actorId
    ) {
      send(after.assigneeId, 'notifyReturned', returnedText(info(), by, change.note ?? null));
    }
    toOthers(
      'notifyStatus',
      statusChangedText(after, by, from, to, change.note ?? null, change.solution),
    );
    if (to === 'done' && !change.fromGroup) background(replyClosedInGroup(ctx, after));
  } else if (block) {
    toOthers(
      'notifyChanges',
      block.type === 'blocked'
        ? blockedText(after, by, block.note ?? '')
        : unblockedText(after, by),
    );
  } else {
    const lines = changeLines(events, {
      direction: (id) =>
        ctx.db.select().from(directions).where(eq(directions.id, id)).get()?.name ?? '—',
      member: (id) => findMember(ctx, id)?.displayName ?? '—',
    });
    if (lines.length > 0) toOthers('notifyChanges', taskEditedText(after, by, lines));
  }
  deliver(ctx, out, after.id);
}

function deliver(ctx: AppContext, out: Outgoing[], taskId: number) {
  if (out.length === 0) return;
  background(
    Promise.all(
      out.map((o) => notifyMember(ctx, findMember(ctx, o.memberId), o.flag, o.text, taskId)),
    ),
  );
}

/**
 * Задачу закрыли — ответ на сообщение в группе, из которого её создали. В General
 * message_thread_id не передаётся.
 */
async function replyClosedInGroup(ctx: AppContext, task: Task): Promise<void> {
  const groupId = Number(ctx.config.GROUP_CHAT_ID);
  if (!ctx.telegram || !groupId) return;
  const src = ctx.db
    .select({
      chatId: tasks.srcChatId,
      threadId: tasks.srcThreadId,
      messageId: tasks.srcMessageId,
    })
    .from(tasks)
    .where(eq(tasks.id, task.id))
    .get();
  if (!src?.messageId || src.chatId !== groupId) return;
  await ctx.telegram.sendMessage(groupId, taskClosedGroupText(task), {
    reply_parameters: { message_id: src.messageId, allow_sending_without_reply: true },
    ...(src.threadId !== null && src.threadId !== 1 && { message_thread_id: src.threadId }),
    ...(isQuiet(ctx) && { disable_notification: true }),
  });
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
