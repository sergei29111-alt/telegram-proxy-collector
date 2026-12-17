// Единственное место, где меняются задачи. Изменение, запись в журнал и рост версии доски —
// в одной транзакции (правило из CLAUDE.md).
import { and, asc, eq, isNull } from 'drizzle-orm';
import { formatDateTime, formatDueDate, secondsBetween, todayMsk } from '../../shared/dates.js';
import { can, canMove, moveDeniedMessage, returnNeedsNote } from '../../shared/permissions.js';
import type {
  CreateTaskInput,
  DueDecisionInput,
  DueRequestInput,
  StatusInput,
  UpdateTaskInput,
} from '../../shared/schemas.js';
import {
  type Actor,
  ATTACH_NOTE_PREFIX,
  canPinNote,
  DUE_NOTE_PREFIX,
  PIN_NOTE_PREFIX,
  SOLUTION_LABEL,
  type SolutionKind,
  type Status,
  type Task,
  type TaskDetails,
} from '../../shared/types.js';
import type { AppContext } from '../context.js';
import type { Db } from '../db/client.js';
import {
  directions,
  members,
  type TaskRow,
  taskAttachments,
  taskEvents,
  tasks,
} from '../db/schema.js';
import { ApiError, forbidden, notFound } from '../errors.js';
import { toAttachment, toEvent, toTask } from './mappers.js';
import {
  type ChangeEvent,
  type ChangeExtra,
  closeDueRequestMessage,
  type DueRequestMessage,
  type GroupOrigin,
  taskChanged,
} from './notify.js';
import { findMember } from './task-info.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

type EventInput = ChangeEvent;

const str = (v: string | number | null | undefined) =>
  v === null || v === undefined ? null : String(v);

function writeEvents(
  tx: Tx,
  taskId: number,
  actorId: number | null,
  at: string,
  list: EventInput[],
) {
  if (list.length === 0) return;
  tx.insert(taskEvents)
    .values(
      list.map((e) => ({
        taskId,
        actorId,
        at,
        type: e.type,
        fromValue: str(e.from),
        toValue: str(e.to),
        note: e.note ?? null,
      })),
    )
    .run();
}

function loadTask(tx: Tx | Db, id: number): TaskRow {
  const row = tx
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)))
    .get();
  if (!row) throw notFound('Задача не найдена или удалена');
  return row;
}

function checkVersion(row: TaskRow, expected: number | undefined) {
  if (expected !== undefined && row.version !== expected) {
    throw new ApiError('CONFLICT', 'Задачу уже изменили. Показаны свежие данные');
  }
}

export function checkDirection(tx: Tx | Db, id: number) {
  const d = tx.select().from(directions).where(eq(directions.id, id)).get();
  if (!d) throw new ApiError('VALIDATION', 'Такого направления нет');
  if (d.archivedAt) throw new ApiError('VALIDATION', 'Направление в архиве');
}

export function checkAssignee(tx: Tx | Db, id: number | null) {
  if (id === null) return;
  const m = tx.select().from(members).where(eq(members.id, id)).get();
  if (!m || !m.isActive) throw new ApiError('VALIDATION', 'Исполнитель не найден или отключён');
  if (m.role === 'viewer') throw new ApiError('VALIDATION', 'Наблюдателю нельзя назначить задачу');
}

function requireWrite(actor: Actor, message = 'Наблюдатель не может менять задачи') {
  if (!can(actor, 'task.edit')) throw forbidden(message);
}

export interface Source {
  chatId: number;
  threadId: number | null;
  messageId: number;
}

const originOf = (source?: Source): GroupOrigin | undefined =>
  source && { threadId: source.threadId, messageId: source.messageId };

/** Срок одной строкой для журнала: «2026-12-05» или «2026-12-05 15:00». */
const dueValue = (date: string | null, time: string | null) =>
  date === null ? null : time ? `${date} ${time}` : date;

export function createTask(
  ctx: AppContext,
  actor: Actor,
  input: Omit<CreateTaskInput, 'dueTime'> & { dueTime?: string | null },
  source?: Source,
  /** Задачу создал бот по регулярной задаче с этим id. */
  recurringId?: number,
): Task {
  if (!can(actor, 'task.create')) throw forbidden('Наблюдатель не может создавать задачи');
  const at = ctx.now().toISOString();
  const row = ctx.db.transaction((tx) => {
    checkDirection(tx, input.directionId);
    checkAssignee(tx, input.assigneeId);
    const created = tx
      .insert(tasks)
      .values({
        title: input.title,
        description: input.description,
        directionId: input.directionId,
        assigneeId: input.assigneeId,
        creatorId: actor.id,
        dueDate: input.dueDate,
        // Время без даты не бывает.
        dueTime: input.dueDate ? (input.dueTime ?? null) : null,
        priority: input.priority,
        srcChatId: source?.chatId ?? null,
        srcThreadId: source?.threadId ?? null,
        srcMessageId: source?.messageId ?? null,
        recurringId: recurringId ?? null,
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    writeEvents(tx, created.id, actor.id, at, [
      { type: 'created', note: recurringId ? 'по расписанию' : null },
    ]);
    return created;
  });
  ctx.version.bump();
  const task = toTask(row);
  taskChanged(ctx, { actorId: actor.id, before: null, after: task, origin: originOf(source) });
  return task;
}

export function updateTask(
  ctx: AppContext,
  actor: Actor,
  id: number,
  input: UpdateTaskInput,
): Task {
  requireWrite(actor);
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    checkVersion(old, input.expectedVersion);

    const set: Partial<TaskRow> = {};
    const events: EventInput[] = [];
    if (input.title !== undefined && input.title !== old.title) {
      set.title = input.title;
      events.push({ type: 'title', from: old.title, to: input.title });
    }
    if (input.description !== undefined && input.description !== old.description) {
      set.description = input.description;
      events.push({ type: 'description' });
    }
    if (input.directionId !== undefined && input.directionId !== old.directionId) {
      checkDirection(tx, input.directionId);
      set.directionId = input.directionId;
      events.push({ type: 'direction', from: old.directionId, to: input.directionId });
    }
    if (input.assigneeId !== undefined && input.assigneeId !== old.assigneeId) {
      checkAssignee(tx, input.assigneeId);
      set.assigneeId = input.assigneeId;
      events.push({ type: 'assignee', from: old.assigneeId, to: input.assigneeId });
    }
    const dueDate = input.dueDate !== undefined ? input.dueDate : old.dueDate;
    const dueTime =
      dueDate === null ? null : input.dueTime !== undefined ? input.dueTime : old.dueTime;
    if (dueDate !== old.dueDate || dueTime !== old.dueTime) {
      if (!can(actor, 'task.due', old)) {
        throw forbidden(
          'Срок меняет постановщик или владелец. Попросите перенос в карточке задачи',
        );
      }
      set.dueDate = dueDate;
      set.dueTime = dueTime;
      // Срок поменяли напрямую — просьба о переносе больше не нужна.
      Object.assign(set, NO_DUE_REQUEST);
      events.push({
        type: 'due',
        from: dueValue(old.dueDate, old.dueTime),
        to: dueValue(dueDate, dueTime),
      });
    }
    if (input.priority !== undefined && input.priority !== old.priority) {
      set.priority = input.priority;
      events.push({ type: 'priority', from: old.priority, to: input.priority });
    }
    if (events.length === 0) return unchanged(old);
    writeEvents(tx, id, actor.id, at, events);
    return changed(save(tx, old, set, at), old, events);
  });
  return finish(ctx, actor, result, dueRequestGone(result));
}

/** Поля задачи без просьбы о переносе. */
const NO_DUE_REQUEST = {
  dueReqDate: null,
  dueReqTime: null,
  dueReqReason: null,
  dueReqBy: null,
  dueReqAt: null,
  dueReqMessageId: null,
} satisfies Partial<TaskRow>;

/** Просьбу о переносе сняли попутно (срок поменяли напрямую, задачу закрыли): убрать кнопки. */
function dueRequestGone(result: Result): FinishOptions {
  const { old, row } = result;
  if (!result.changed || !old.dueReqAt || row.dueReqAt) return {};
  return { requestMessage: requestMessageOf(old, 'Просьба больше не нужна: срок изменился') };
}

interface Result {
  row: TaskRow;
  old: TaskRow;
  changed: boolean;
  /** Записи журнала этого изменения — для уведомлений. */
  events: EventInput[];
}
const changed = (row: TaskRow, old: TaskRow, events: EventInput[] = []): Result => ({
  row,
  old,
  changed: true,
  events,
});
const unchanged = (row: TaskRow): Result => ({ row, old: row, changed: false, events: [] });

interface FinishOptions extends StatusOptions {
  /** Причина возврата. */
  note?: string | null;
  extra?: ChangeExtra;
  /** Сообщение о просьбе перенести срок, которое нужно закрыть: убрать кнопки, дописать итог. */
  requestMessage?: DueRequestMessage | null;
}

/** После изменения: версия доски и сообщение о задаче в группе. */
function finish(ctx: AppContext, actor: Actor, result: Result, opts: FinishOptions = {}): Task {
  const task = toTask(result.row);
  if (!result.changed) return task;
  ctx.version.bump();
  taskChanged(ctx, {
    actorId: actor.id,
    before: result.old,
    after: task,
    events: result.events,
    note: opts.note,
    extra: opts.extra,
    solution: opts.solution,
    origin: opts.origin,
  });
  if (opts.requestMessage) closeDueRequestMessage(ctx, opts.requestMessage);
  return task;
}

function save(tx: Tx, old: TaskRow, set: Partial<TaskRow>, at: string): TaskRow {
  return tx
    .update(tasks)
    .set({ ...set, updatedAt: at, version: old.version + 1 })
    .where(eq(tasks.id, old.id))
    .returning()
    .get();
}

export interface StatusOptions {
  /** Статус сменили через «Выполнено»: текст решения попадёт в уведомление. */
  solution?: { kind: SolutionKind; text: string };
  /** Изменение пришло из сообщения в группе. */
  origin?: GroupOrigin;
}

export function changeStatus(
  ctx: AppContext,
  actor: Actor,
  id: number,
  input: StatusInput,
  opts: StatusOptions = {},
): Task {
  requireWrite(actor);
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    checkVersion(old, input.expectedVersion);
    if (old.status === input.status) return unchanged(old);
    if (!canMove(actor, old, input.status)) {
      throw forbidden(moveDeniedMessage(actor, old, input.status));
    }
    const note = input.note?.trim() || null;
    if (returnNeedsNote(actor, old, input.status) && !note) {
      throw new ApiError('VALIDATION', 'Укажите причину возврата');
    }

    const set: Partial<TaskRow> = { status: input.status };
    set.doneAt = input.status === 'done' ? at : null;
    // Время в работе: отрезок начинается входом в «В работе» и заканчивается выходом из неё.
    if (input.status === 'in_progress') set.workStartedAt = at;
    if (old.status === 'in_progress') {
      set.workSeconds =
        old.workSeconds + (old.workStartedAt ? secondsBetween(old.workStartedAt, at) : 0);
      set.workStartedAt = null;
    }
    // Закрытой задаче перенос не нужен.
    if (input.status === 'done') Object.assign(set, NO_DUE_REQUEST);
    const events: EventInput[] = [{ type: 'status', from: old.status, to: input.status, note }];

    // «Взять в работу» неназначенной задачи назначает её на себя.
    if (old.status === 'new' && input.status === 'in_progress' && old.assigneeId === null) {
      set.assigneeId = actor.id;
      events.push({ type: 'assignee', from: null, to: actor.id });
    }
    writeEvents(tx, id, actor.id, at, events);
    return changed(save(tx, old, set, at), old, events);
  });
  const gone = result.changed && result.old.dueReqAt && !result.row.dueReqAt;
  return finish(ctx, actor, result, {
    note: input.note?.trim() || null,
    ...opts,
    ...(gone && { requestMessage: requestMessageOf(result.old, 'Задачу закрыли') }),
  });
}

export function blockTask(
  ctx: AppContext,
  actor: Actor,
  id: number,
  reason: string,
  expectedVersion?: number,
): Task {
  if (!can(actor, 'task.block')) throw forbidden('Наблюдатель не может менять задачи');
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    checkVersion(old, expectedVersion);
    if (old.isBlocked && old.blockedReason === reason) return unchanged(old);
    const events: EventInput[] = [
      { type: 'blocked', from: old.blockedReason, to: reason, note: reason },
    ];
    writeEvents(tx, id, actor.id, at, events);
    return changed(save(tx, old, { isBlocked: true, blockedReason: reason }, at), old, events);
  });
  return finish(ctx, actor, result);
}

export function unblockTask(ctx: AppContext, actor: Actor, id: number): Task {
  if (!can(actor, 'task.block')) throw forbidden('Наблюдатель не может менять задачи');
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (!old.isBlocked) return unchanged(old);
    const events: EventInput[] = [{ type: 'unblocked', from: old.blockedReason }];
    writeEvents(tx, id, actor.id, at, events);
    return changed(save(tx, old, { isBlocked: false, blockedReason: null }, at), old, events);
  });
  return finish(ctx, actor, result);
}

export function addComment(ctx: AppContext, actor: Actor, id: number, text: string): Task {
  if (!can(actor, 'task.comment')) throw forbidden('Наблюдатель не может комментировать');
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    writeEvents(tx, id, actor.id, at, [{ type: 'comment', note: text }]);
    return changed(save(tx, old, {}, at), old);
  });
  return finish(ctx, actor, result, { extra: { kind: 'comment', text } });
}

export interface SolutionInput {
  kind: SolutionKind;
  text: string;
  /** Сообщение в Telegram; для отмеченного комментария — нет. */
  source?: Source;
  /** Запись в журнал вместо текста решения (для комментария, который уже есть в журнале). */
  journalNote?: string;
}

export interface SolutionResult {
  task: Task;
  /** Куда «Выполнено» перевело задачу; null — статус не менялся. */
  moved: Status | null;
}

/**
 * Закрепить решение. «Выполнено» вдобавок двигает задачу: постановщик или владелец сразу
 * закрывают её, остальные отправляют на проверку.
 */
export function attachSolution(
  ctx: AppContext,
  actor: Actor,
  id: number,
  input: SolutionInput,
): SolutionResult {
  requireWrite(actor);
  const at = ctx.now().toISOString();
  const label = SOLUTION_LABEL[input.kind];
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    const note = input.journalNote ?? (input.text ? `${label}: ${input.text}` : label);
    writeEvents(tx, id, actor.id, at, [{ type: 'comment', note: note.slice(0, 2000) }]);
    const set: Partial<TaskRow> = {
      solutionKind: input.kind,
      solutionText: input.text.slice(0, 2000),
      solutionChatId: input.source?.chatId ?? null,
      solutionThreadId: input.source?.threadId ?? null,
      solutionMessageId: input.source?.messageId ?? null,
      solutionBy: actor.id,
      solutionAt: at,
    };
    return changed(save(tx, old, set, at), old);
  });
  // «Выполнено» двигает задачу. Тогда о решении расскажет уведомление о смене статуса —
  // одно сообщение вместо двух.
  const current = toTask(result.row);
  let moved: Status | null = null;
  if (input.kind === 'done' && current.status !== 'done') {
    moved = canMove(actor, current, 'done')
      ? 'done'
      : current.status !== 'review'
        ? 'review'
        : null;
  }
  const solution = { kind: input.kind, text: input.text };
  const origin = originOf(input.source);
  let task = finish(
    ctx,
    actor,
    result,
    moved ? {} : { extra: { kind: 'solution', solution: input.kind, text: input.text }, origin },
  );
  if (moved) task = changeStatus(ctx, actor, id, { status: moved }, { solution, origin });
  return { task, moved };
}

export function clearSolution(ctx: AppContext, actor: Actor, id: number): Task {
  requireWrite(actor);
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (!old.solutionKind) return unchanged(old);
    const label = SOLUTION_LABEL[old.solutionKind];
    writeEvents(tx, id, actor.id, at, [
      { type: 'comment', note: `${PIN_NOTE_PREFIX}«${label}» откреплено` },
    ]);
    const set: Partial<TaskRow> = {
      solutionKind: null,
      solutionText: null,
      solutionChatId: null,
      solutionThreadId: null,
      solutionMessageId: null,
      solutionBy: null,
      solutionAt: null,
    };
    return changed(save(tx, old, set, at), old);
  });
  const kind = result.old.solutionKind;
  return finish(ctx, actor, result, kind ? { extra: { kind: 'unpin', solution: kind } } : {});
}

/** Закрепить комментарий из журнала как решение. */
export function pinComment(
  ctx: AppContext,
  actor: Actor,
  id: number,
  commentId: number,
  kind: SolutionKind,
): SolutionResult {
  const event = ctx.db
    .select()
    .from(taskEvents)
    .where(and(eq(taskEvents.id, commentId), eq(taskEvents.taskId, id)))
    .get();
  if (event?.type !== 'comment' || !canPinNote(event.note)) {
    throw new ApiError('VALIDATION', 'Закрепить можно только комментарий этой задачи');
  }
  return attachSolution(ctx, actor, id, {
    kind,
    text: event.note,
    journalNote: `${PIN_NOTE_PREFIX}Комментарий закреплён как «${SOLUTION_LABEL[kind]}»`,
  });
}

/** Сообщение из Telegram, которое прикрепляют к задаче (добавлено 17.12). */
export interface AttachInput {
  /** Где сообщение лежит в Telegram; null — ссылки нет (переслали боту из группы). */
  source: Source | null;
  authorId: number | null;
  authorName: string;
  text: string;
  media: string | null;
  /** Когда сообщение написали, ISO. */
  sentAt: string;
}

export interface AttachResult {
  task: Task;
  /** Это сообщение уже было прикреплено к задаче: ничего не изменилось. */
  duplicate: boolean;
}

/** Длина текста сообщения в Telegram. */
const ATTACH_TEXT_MAX = 4096;

const attachedWho = (a: { authorName: string; sentAt: string }) =>
  `${a.authorName}, ${formatDateTime(a.sentAt)}`;

/**
 * Прикрепить сообщение к задаче. Без сообщения в «Задачнике»: в группе бот отвечает прямо под
 * сообщением, а пересылку боту видит тот, кто пересылал.
 */
export function attachMessage(
  ctx: AppContext,
  actor: Actor,
  id: number,
  input: AttachInput,
): AttachResult {
  if (!can(actor, 'task.comment')) throw forbidden('Наблюдатель не может прикреплять сообщения');
  const at = ctx.now().toISOString();
  const src = input.source;
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (src) {
      const same = tx
        .select({ id: taskAttachments.id })
        .from(taskAttachments)
        .where(
          and(
            eq(taskAttachments.taskId, id),
            eq(taskAttachments.chatId, src.chatId),
            eq(taskAttachments.messageId, src.messageId),
          ),
        )
        .get();
      if (same) return { ...unchanged(old), duplicate: true };
    }
    tx.insert(taskAttachments)
      .values({
        taskId: id,
        chatId: src?.chatId ?? null,
        threadId: src?.threadId ?? null,
        messageId: src?.messageId ?? null,
        authorId: input.authorId,
        authorName: input.authorName.slice(0, 200) || 'Без имени',
        text: input.text.slice(0, ATTACH_TEXT_MAX),
        media: input.media?.slice(0, 300) ?? null,
        sentAt: input.sentAt,
        addedBy: actor.id,
        addedAt: at,
      })
      .run();
    writeEvents(tx, id, actor.id, at, [
      {
        type: 'comment',
        note: `${ATTACH_NOTE_PREFIX}Прикреплено сообщение: ${attachedWho(input)}`,
      },
    ]);
    const row = save(tx, old, { attachmentCount: old.attachmentCount + 1 }, at);
    return { ...changed(row, old), duplicate: false };
  });
  return { task: finish(ctx, actor, result), duplicate: result.duplicate };
}

/** Открепить сообщение. Само сообщение в Telegram остаётся. */
export function detachMessage(
  ctx: AppContext,
  actor: Actor,
  id: number,
  attachmentId: number,
): Task {
  requireWrite(actor);
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    const item = tx
      .select()
      .from(taskAttachments)
      .where(and(eq(taskAttachments.id, attachmentId), eq(taskAttachments.taskId, id)))
      .get();
    if (!item) throw notFound('Сообщение уже откреплено');
    tx.delete(taskAttachments).where(eq(taskAttachments.id, attachmentId)).run();
    writeEvents(tx, id, actor.id, at, [
      { type: 'comment', note: `${ATTACH_NOTE_PREFIX}Откреплено сообщение: ${attachedWho(item)}` },
    ]);
    return changed(
      save(tx, old, { attachmentCount: Math.max(0, old.attachmentCount - 1) }, at),
      old,
    );
  });
  return finish(ctx, actor, result);
}

export function deleteTask(ctx: AppContext, actor: Actor, id: number): void {
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (!can(actor, 'task.delete', old)) {
      throw forbidden('Удалить задачу может постановщик или владелец');
    }
    writeEvents(tx, id, actor.id, at, [{ type: 'deleted' }]);
    return changed(save(tx, old, { deletedAt: at }, at), old);
  });
  finish(ctx, actor, result, { extra: { kind: 'deleted' } });
}

// ── Просьба перенести срок (добавлено 14.12) ──

/** «2026-12-05 15:00» → «05.12 15:00». */
const dueLabel = (v: string | null) =>
  v === null ? 'без срока' : formatDueDate(v.slice(0, 10), v.slice(11) || null);

/** Сообщение о просьбе в группе, которое нужно закрыть итогом. null — сообщения нет. */
function requestMessageOf(row: TaskRow, result: string): DueRequestMessage | null {
  if (!row.dueReqMessageId || !row.dueReqDate || row.dueReqBy === null) return null;
  return {
    taskId: row.id,
    messageId: row.dueReqMessageId,
    title: row.title,
    from: dueLabel(dueValue(row.dueDate, row.dueTime)),
    to: dueLabel(dueValue(row.dueReqDate, row.dueReqTime)),
    reason: row.dueReqReason ?? '',
    requesterId: row.dueReqBy,
    result,
  };
}

/** Попросить перенести срок. Решают постановщик или владелец. */
export function requestDue(
  ctx: AppContext,
  actor: Actor,
  id: number,
  input: DueRequestInput,
  source?: Source,
): Task {
  requireWrite(actor, 'Наблюдатель не может просить перенос');
  const at = ctx.now().toISOString();
  const time = input.dueTime ?? null;
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (old.status === 'done') throw new ApiError('VALIDATION', 'Задача уже закрыта');
    if (!old.dueDate) {
      throw new ApiError('VALIDATION', 'У задачи нет срока — его можно просто поставить');
    }
    if (can(actor, 'task.due', old)) {
      throw new ApiError('VALIDATION', 'Вы можете поменять срок сами');
    }
    if (old.dueReqAt) {
      throw new ApiError(
        'CONFLICT',
        'Просьба о переносе уже отправлена. Дождитесь решения или отзовите её',
      );
    }
    if (input.dueDate === old.dueDate && time === old.dueTime) {
      throw new ApiError('VALIDATION', 'Это и есть текущий срок');
    }
    if (input.dueDate < todayMsk(ctx.now())) {
      throw new ApiError('VALIDATION', 'Новый срок уже прошёл');
    }
    const from = dueLabel(dueValue(old.dueDate, old.dueTime));
    const to = dueLabel(dueValue(input.dueDate, time));
    writeEvents(tx, id, actor.id, at, [
      {
        type: 'comment',
        note: `${DUE_NOTE_PREFIX}Просит перенести срок: ${from} → ${to}. Причина: ${input.reason}`,
      },
    ]);
    const set: Partial<TaskRow> = {
      dueReqDate: input.dueDate,
      dueReqTime: time,
      dueReqReason: input.reason,
      dueReqBy: actor.id,
      dueReqAt: at,
      dueReqMessageId: null,
    };
    return changed(save(tx, old, set, at), old);
  });
  return finish(ctx, actor, result, { extra: { kind: 'due_request' }, origin: originOf(source) });
}

export interface DueDecision {
  approve: boolean;
  note?: string | null;
  /** Момент просьбы, которую решают (кнопка в группе): другая просьба — «уже неактуальна». */
  requestAt?: string;
}

/** Одобрить или отклонить перенос: постановщик или владелец. */
export function decideDue(
  ctx: AppContext,
  actor: Actor,
  id: number,
  input: DueDecision | DueDecisionInput,
): Task {
  requireWrite(actor);
  const at = ctx.now().toISOString();
  const note = input.note?.trim() || null;
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (!old.dueReqAt || !old.dueReqDate || old.dueReqBy === null) {
      throw new ApiError('CONFLICT', 'Просьбы о переносе уже нет');
    }
    if ('requestAt' in input && input.requestAt && input.requestAt !== old.dueReqAt) {
      throw new ApiError('CONFLICT', 'Эта просьба уже неактуальна');
    }
    if (!can(actor, 'task.due_decide', old)) {
      throw forbidden('Решить перенос может постановщик или владелец');
    }
    const set: Partial<TaskRow> = { ...NO_DUE_REQUEST };
    const events: EventInput[] = [];
    if (input.approve) {
      set.dueDate = old.dueReqDate;
      set.dueTime = old.dueReqTime;
      events.push({
        type: 'due',
        from: dueValue(old.dueDate, old.dueTime),
        to: dueValue(old.dueReqDate, old.dueReqTime),
        note: `Перенос по просьбе: ${old.dueReqReason ?? ''}`.trim(),
      });
    } else {
      const to = dueLabel(dueValue(old.dueReqDate, old.dueReqTime));
      events.push({
        type: 'comment',
        note: `${DUE_NOTE_PREFIX}Перенос на ${to} отклонён${note ? `: ${note}` : ''}`,
      });
    }
    writeEvents(tx, id, actor.id, at, events);
    return changed(save(tx, old, set, at), old, events);
  });
  const old = result.old;
  const by = findMember(ctx, actor.id)?.displayName ?? 'кто-то';
  return finish(ctx, actor, result, {
    extra: {
      kind: 'due_decided',
      approved: input.approve,
      requesterId: old.dueReqBy ?? actor.id,
      from: dueLabel(dueValue(old.dueDate, old.dueTime)),
      to: dueLabel(dueValue(old.dueReqDate, old.dueReqTime)),
      note,
      replyTo: old.dueReqMessageId,
    },
    requestMessage: requestMessageOf(
      old,
      input.approve ? `✅ Одобрил(а): ${by}` : `❌ Отклонил(а): ${by}`,
    ),
  });
}

/** Отозвать свою просьбу о переносе. */
export function cancelDueRequest(ctx: AppContext, actor: Actor, id: number): Task {
  requireWrite(actor);
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (!old.dueReqAt) return unchanged(old);
    if (old.dueReqBy !== actor.id) {
      throw forbidden('Отозвать просьбу может тот, кто её отправил');
    }
    writeEvents(tx, id, actor.id, at, [
      { type: 'comment', note: `${DUE_NOTE_PREFIX}Просьба о переносе отозвана` },
    ]);
    return changed(save(tx, old, { ...NO_DUE_REQUEST }, at), old);
  });
  return finish(ctx, actor, result, {
    extra: { kind: 'due_canceled' },
    requestMessage: requestMessageOf(result.old, 'Просьбу отозвали'),
  });
}

export function getTaskDetails(ctx: AppContext, id: number): TaskDetails {
  const row = loadTask(ctx.db, id);
  const events = ctx.db
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.taskId, id))
    .orderBy(asc(taskEvents.id))
    .all();
  const attachments = ctx.db
    .select()
    .from(taskAttachments)
    .where(eq(taskAttachments.taskId, id))
    .orderBy(asc(taskAttachments.sentAt), asc(taskAttachments.id))
    .all();
  return {
    task: toTask(row),
    events: events.map(toEvent),
    attachments: attachments.map(toAttachment),
  };
}
