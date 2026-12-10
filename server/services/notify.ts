// Сообщения о задачах. С 10.12 (решение владельца) все они идут в группу, в топик дайджеста
// («Задачник»), с упоминанием тех, кого событие касается. В личку бот пишет только про вход
// и доступ: ответ 403 (бота заблокировали или не запускали) → can_dm = 0, удачная отправка →
// can_dm = 1.
import { and, eq } from 'drizzle-orm';
import { InlineKeyboard } from 'grammy';
import { inTimeRange, mskTime } from '../../shared/dates.js';
import type { EventType, NotifySettings, SolutionKind, Task } from '../../shared/types.js';
import { taskAppLink } from '../bot/links.js';
import { escapeHtml, memberMention } from '../bot/reports.js';
import {
  blockedText,
  changeLines,
  commentText,
  deletedText,
  OPEN_TASK_BUTTON,
  returnedText,
  reviewText,
  solutionPinnedText,
  solutionUnpinnedText,
  statusChangedText,
  taskAnnouncedText,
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

/** В тихие часы сообщения приходят без звука. */
export function isQuiet(ctx: AppContext): boolean {
  const { from, to } = getSettings(ctx).quiet_hours;
  return inTimeRange(mskTime(ctx.now()), from, to);
}

/** Топик, куда бот пишет о задачах: топик дайджеста («Задачник»). null — General. */
export function notifyTopic(ctx: AppContext): number | null {
  return getSettings(ctx).digest_topic_id;
}

/** Один и тот же топик; null и 1 — General. */
export function sameTopic(a: number | null, b: number | null): boolean {
  return (a ?? 1) === (b ?? 1);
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

export type NotifyFlag = (typeof NOTIFY_COLUMN)[keyof NotifySettings];

export function notifySettingsOf(m: MemberRow): NotifySettings {
  const result = {} as NotifySettings;
  for (const [key, column] of Object.entries(NOTIFY_COLUMN)) {
    result[key as keyof NotifySettings] = m[column];
  }
  return result;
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

/** Сообщение группы, из которого пришло изменение. */
export interface GroupOrigin {
  threadId: number | null;
  messageId: number;
}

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
  /** Изменение пришло из сообщения в группе. */
  origin?: GroupOrigin;
}

/** Кого упомянуть и по какому переключателю. */
type People = Map<number, NotifyFlag>;

interface Notice {
  text: string;
  people: People;
  /** Новая задача: строка «Исполнитель: …» вместо простого списка упоминаний. */
  announce?: boolean;
}

/**
 * Сообщение о событии задачи — сразу после изменения, одно на изменение, в топик дайджеста.
 * Упомянуты постановщик и исполнитель (при смене исполнителя — и прежний), кроме автора
 * действия; исключение — назначение на себя. Переключатели в настройках решают, упоминать ли
 * человека. Если упоминать некого — сообщения нет; новая задача объявляется всегда.
 */
export function taskChanged(ctx: AppContext, change: TaskChange): void {
  if (!ctx.telegram) return;
  const { actorId, before, after, extra } = change;
  const events = change.events ?? [];
  const people: People = new Map();
  const add = (id: number | null | undefined, flag: NotifyFlag) => {
    if (id === null || id === undefined || people.has(id)) return;
    people.set(id, flag);
  };
  const by = findMember(ctx, actorId)?.displayName ?? 'кто-то';
  const info = () => cardInfo(ctx, after);
  const others = [after.creatorId, after.assigneeId, before?.assigneeId].filter(
    (id): id is number => id !== null && id !== undefined && id !== actorId,
  );
  const toOthers = (flag: NotifyFlag) => {
    for (const id of others) add(id, flag);
  };
  const post = (text: string, announce = false) =>
    postNotice(ctx, change, { text, people, announce });

  if (extra) {
    if (extra.kind === 'comment') {
      toOthers('notifyComments');
      post(commentText(after, by, extra.text));
    }
    if (extra.kind === 'solution') {
      toOthers('notifyComments');
      post(solutionPinnedText(after, by, extra.solution, extra.text));
    }
    if (extra.kind === 'unpin') {
      toOthers('notifyComments');
      post(solutionUnpinnedText(after, by, extra.solution));
    }
    if (extra.kind === 'deleted') {
      toOthers('notifyChanges');
      post(deletedText(after, by));
    }
    return;
  }

  // Назначили исполнителем — упомянуть нового исполнителя, в том числе если человек назначил
  // себя сам (решение владельца 09.12). Исключение — «Взять в работу»: смена статуса назначает
  // задачу только на того, кто нажал кнопку.
  const takenByStatus = before !== null && before.status !== after.status;
  if (
    after.assigneeId !== null &&
    after.assigneeId !== (before?.assigneeId ?? null) &&
    !(takenByStatus && after.assigneeId === actorId)
  ) {
    add(after.assigneeId, 'notifyAssigned');
  }
  if (!before) {
    post(taskAnnouncedText(info(), by, after.recurringId !== null), true);
    return;
  }

  const status = events.find((e) => e.type === 'status');
  const block = events.find((e) => e.type === 'blocked' || e.type === 'unblocked');
  if (status) {
    const from = before.status;
    const to = after.status;
    let text = statusChangedText(after, by, from, to, change.note ?? null, change.solution);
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
      for (const m of reviewers) if (m.id !== actorId) add(m.id, 'notifyReview');
      text = reviewText(info(), by, change.solution);
    }
    // Вернули с проверки — исполнителю, с причиной.
    if (
      from === 'review' &&
      (to === 'new' || to === 'in_progress') &&
      after.assigneeId !== actorId
    ) {
      add(after.assigneeId, 'notifyReturned');
      text = returnedText(info(), by, change.note ?? null);
    }
    toOthers('notifyStatus');
    const posted = post(text);
    if (to === 'done' && !change.origin) enqueue(() => replyClosedInGroup(ctx, after, posted));
  } else if (block) {
    toOthers('notifyChanges');
    post(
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
    if (lines.length === 0) return;
    toOthers('notifyChanges');
    post(taskEditedText(after, by, lines));
  }
}

/** Сообщения в группу уходят по очереди, чтобы порядок событий не путался. */
let queue: Promise<unknown> = Promise.resolve();

function enqueue(send: () => Promise<unknown>) {
  const next = queue.then(send, send);
  queue = next.catch(() => {});
  background(next);
}

function sourceOf(ctx: AppContext, taskId: number) {
  return ctx.db
    .select({
      chatId: tasks.srcChatId,
      threadId: tasks.srcThreadId,
      messageId: tasks.srcMessageId,
    })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .get();
}

/** Строка упоминаний: тех, кто выключил переключатель, не упоминаем. */
function mentionLine(ctx: AppContext, notice: Notice, assigneeId: number | null): string | null {
  const shown: string[] = [];
  for (const [id, flag] of notice.people) {
    if (notice.announce && id === assigneeId) continue;
    const m = findMember(ctx, id);
    if (m?.isActive && m[flag]) {
      shown.push(memberMention({ id: m.id, name: m.displayName, username: m.username }));
    }
  }
  if (notice.announce) {
    const assignee = assigneeId === null ? undefined : findMember(ctx, assigneeId);
    const flag = assigneeId === null ? undefined : notice.people.get(assigneeId);
    const who = assignee
      ? `Исполнитель: ${memberMention(
          { id: assignee.id, name: assignee.displayName, username: assignee.username },
          assignee.isActive && flag !== undefined && assignee[flag],
        )}`
      : 'Без исполнителя';
    return [who, ...shown].join('\n');
  }
  return shown.length > 0 ? shown.join(', ') : null;
}

/**
 * Отправить сообщение о задаче в топик дайджеста. Если изменение пришло из сообщения в этом же
 * топике или задачу создали из сообщения в нём — ответом на это сообщение. General — без
 * message_thread_id. В тихие часы — без звука.
 */
function postNotice(ctx: AppContext, change: TaskChange, notice: Notice): boolean {
  const groupId = Number(ctx.config.GROUP_CHAT_ID);
  if (!ctx.telegram || !groupId) return false;
  const telegram = ctx.telegram;
  const topic = notifyTopic(ctx);
  const task = change.after;
  const origin = change.origin && sameTopic(change.origin.threadId, topic) ? change.origin : null;
  if (!change.before) {
    // Задачу создали из сообщения группы: бот уже ответил там. В другом топике — объявляем.
    if (origin) return false;
  } else if (!origin && notice.people.size === 0) {
    return false;
  }
  const src = origin ? null : sourceOf(ctx, task.id);
  const replyTo =
    origin?.messageId ??
    (src?.messageId && src.chatId === groupId && sameTopic(src.threadId, topic)
      ? src.messageId
      : null);
  const mentions = mentionLine(ctx, notice, task.assigneeId);
  const html = [escapeHtml(notice.text), mentions].filter(Boolean).join('\n');
  const other = {
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: new InlineKeyboard().url(
      OPEN_TASK_BUTTON,
      taskAppLink(ctx.config.BOT_USERNAME, task.id),
    ),
    ...(topic !== null && topic !== 1 && { message_thread_id: topic }),
    ...(replyTo && {
      reply_parameters: { message_id: replyTo, allow_sending_without_reply: true },
    }),
    ...(isQuiet(ctx) && { disable_notification: true }),
  };
  enqueue(() => telegram.sendMessage(groupId, html, other));
  return true;
}

/**
 * Задачу закрыли — короткий ответ на сообщение в группе, из которого её создали. Если оно в
 * топике дайджеста и сообщение о закрытии уже ушло (ответом на него), второй ответ не нужен.
 */
async function replyClosedInGroup(ctx: AppContext, task: Task, posted: boolean): Promise<void> {
  const groupId = Number(ctx.config.GROUP_CHAT_ID);
  if (!ctx.telegram || !groupId) return;
  const src = sourceOf(ctx, task.id);
  if (!src?.messageId || src.chatId !== groupId) return;
  if (posted && sameTopic(src.threadId, notifyTopic(ctx))) return;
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
