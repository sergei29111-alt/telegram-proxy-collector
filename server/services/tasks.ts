// Единственное место, где меняются задачи. Изменение, запись в журнал и рост версии доски —
// в одной транзакции (правило из CLAUDE.md).
import { and, asc, eq, isNull } from 'drizzle-orm';
import { can, canMove, moveDeniedMessage, returnNeedsNote } from '../../shared/permissions.js';
import type { CreateTaskInput, StatusInput, UpdateTaskInput } from '../../shared/schemas.js';
import type { Actor, EventType, Task, TaskDetails } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import type { Db } from '../db/client.js';
import { directions, members, type TaskRow, taskEvents, tasks } from '../db/schema.js';
import { ApiError, forbidden, notFound } from '../errors.js';
import { toEvent, toTask } from './mappers.js';
import { taskChanged } from './notify.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

interface EventInput {
  type: EventType;
  from?: string | number | null;
  to?: string | number | null;
  note?: string | null;
}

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

function checkDirection(tx: Tx, id: number) {
  const d = tx.select().from(directions).where(eq(directions.id, id)).get();
  if (!d) throw new ApiError('VALIDATION', 'Такого направления нет');
  if (d.archivedAt) throw new ApiError('VALIDATION', 'Направление в архиве');
}

function checkAssignee(tx: Tx, id: number | null) {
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

/** Срок одной строкой для журнала: «2026-12-05» или «2026-12-05 15:00». */
const dueValue = (date: string | null, time: string | null) =>
  date === null ? null : time ? `${date} ${time}` : date;

export function createTask(
  ctx: AppContext,
  actor: Actor,
  input: Omit<CreateTaskInput, 'dueTime'> & { dueTime?: string | null },
  source?: Source,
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
        createdAt: at,
        updatedAt: at,
      })
      .returning()
      .get();
    writeEvents(tx, created.id, actor.id, at, [{ type: 'created' }]);
    return created;
  });
  ctx.version.bump();
  const task = toTask(row);
  taskChanged(ctx, { actorId: actor.id, before: null, after: task });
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
      set.dueDate = dueDate;
      set.dueTime = dueTime;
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
    return changed(save(tx, old, set, at), old);
  });
  return finish(ctx, actor, result);
}

interface Result {
  row: TaskRow;
  old: TaskRow;
  changed: boolean;
}
const changed = (row: TaskRow, old: TaskRow): Result => ({ row, old, changed: true });
const unchanged = (row: TaskRow): Result => ({ row, old: row, changed: false });

/** После изменения: версия доски и личные уведомления. */
function finish(ctx: AppContext, actor: Actor, result: Result, note?: string | null): Task {
  const task = toTask(result.row);
  if (!result.changed) return task;
  ctx.version.bump();
  taskChanged(ctx, { actorId: actor.id, before: result.old, after: task, note });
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

export function changeStatus(ctx: AppContext, actor: Actor, id: number, input: StatusInput): Task {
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
    const events: EventInput[] = [{ type: 'status', from: old.status, to: input.status, note }];

    // «Взять в работу» неназначенной задачи назначает её на себя.
    if (old.status === 'new' && input.status === 'in_progress' && old.assigneeId === null) {
      set.assigneeId = actor.id;
      events.push({ type: 'assignee', from: null, to: actor.id });
    }
    writeEvents(tx, id, actor.id, at, events);
    return changed(save(tx, old, set, at), old);
  });
  return finish(ctx, actor, result, input.note?.trim() || null);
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
    writeEvents(tx, id, actor.id, at, [
      { type: 'blocked', from: old.blockedReason, to: reason, note: reason },
    ]);
    return changed(save(tx, old, { isBlocked: true, blockedReason: reason }, at), old);
  });
  return finish(ctx, actor, result);
}

export function unblockTask(ctx: AppContext, actor: Actor, id: number): Task {
  if (!can(actor, 'task.block')) throw forbidden('Наблюдатель не может менять задачи');
  const at = ctx.now().toISOString();
  const result = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (!old.isBlocked) return unchanged(old);
    writeEvents(tx, id, actor.id, at, [{ type: 'unblocked', from: old.blockedReason }]);
    return changed(save(tx, old, { isBlocked: false, blockedReason: null }, at), old);
  });
  return finish(ctx, actor, result);
}

export function addComment(ctx: AppContext, actor: Actor, id: number, text: string): Task {
  if (!can(actor, 'task.comment')) throw forbidden('Наблюдатель не может комментировать');
  const at = ctx.now().toISOString();
  const row = ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    writeEvents(tx, id, actor.id, at, [{ type: 'comment', note: text }]);
    return save(tx, old, {}, at);
  });
  ctx.version.bump();
  return toTask(row);
}

export function deleteTask(ctx: AppContext, actor: Actor, id: number): void {
  const at = ctx.now().toISOString();
  ctx.db.transaction((tx) => {
    const old = loadTask(tx, id);
    if (!can(actor, 'task.delete', old)) {
      throw forbidden('Удалить задачу может постановщик или владелец');
    }
    writeEvents(tx, id, actor.id, at, [{ type: 'deleted' }]);
    save(tx, old, { deletedAt: at }, at);
  });
  ctx.version.bump();
}

export function getTaskDetails(ctx: AppContext, id: number): TaskDetails {
  const row = loadTask(ctx.db, id);
  const events = ctx.db
    .select()
    .from(taskEvents)
    .where(eq(taskEvents.taskId, id))
    .orderBy(asc(taskEvents.id))
    .all();
  return { task: toTask(row), events: events.map(toEvent) };
}
