// Регулярные задачи (добавлено 10.12): образцы и создание задач по расписанию.
//
// Планировщик раз в минуту проверяет образцы. Задача создаётся один раз на образец и дату
// (ключ `recurring:<id>:<дата>` в sent_log). После перезапуска пропущенное создаётся, если
// с назначенного времени прошло меньше окна досылки. Время до создания образца не считается.
import { asc, eq } from 'drizzle-orm';
import { addDays, mskMoment, todayMsk } from '../../shared/dates.js';
import { can } from '../../shared/permissions.js';
import { scheduleMatches } from '../../shared/recurring.js';
import type { RecurringInput } from '../../shared/schemas.js';
import type { Actor, RecurringTask, Schedule } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { type RecurringRow, recurringTasks } from '../db/schema.js';
import { forbidden, notFound } from '../errors.js';
import { claimSent } from './notify.js';
import { findMember } from './task-info.js';
import { checkAssignee, checkDirection, createTask } from './tasks.js';

function scheduleOf(r: RecurringRow): Schedule {
  if (r.scheduleKind === 'weekly') {
    return {
      kind: 'weekly',
      days: (r.weekdays ?? '').split(',').filter(Boolean).map(Number),
    };
  }
  if (r.scheduleKind === 'monthly') return { kind: 'monthly', day: r.monthDay ?? 1 };
  return { kind: 'daily' };
}

export function toRecurring(r: RecurringRow): RecurringTask {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    directionId: r.directionId,
    assigneeId: r.assigneeId,
    priority: r.priority,
    schedule: scheduleOf(r),
    createTime: r.createTime,
    dueOffsetDays: r.dueOffsetDays,
    dueTime: r.dueTime,
    isActive: r.isActive,
    creatorId: r.creatorId,
    createdAt: r.createdAt,
  };
}

function columns(input: RecurringInput) {
  const s = input.schedule;
  return {
    title: input.title,
    description: input.description,
    directionId: input.directionId,
    assigneeId: input.assigneeId,
    priority: input.priority,
    scheduleKind: s.kind,
    weekdays: s.kind === 'weekly' ? s.days.join(',') : null,
    monthDay: s.kind === 'monthly' ? s.day : null,
    createTime: input.createTime,
    dueOffsetDays: input.dueOffsetDays,
    // Время срока без срока не бывает.
    dueTime: input.dueOffsetDays === null ? null : input.dueTime,
    isActive: input.isActive,
  };
}

export function listRecurring(ctx: AppContext): RecurringTask[] {
  return ctx.db
    .select()
    .from(recurringTasks)
    .orderBy(asc(recurringTasks.id))
    .all()
    .map(toRecurring);
}

function load(ctx: AppContext, id: number): RecurringRow {
  const row = ctx.db.select().from(recurringTasks).where(eq(recurringTasks.id, id)).get();
  if (!row) throw notFound('Регулярная задача не найдена');
  return row;
}

function validate(ctx: AppContext, input: RecurringInput) {
  checkDirection(ctx.db, input.directionId);
  checkAssignee(ctx.db, input.assigneeId);
}

export function createRecurring(
  ctx: AppContext,
  actor: Actor,
  input: RecurringInput,
): RecurringTask {
  if (!can(actor, 'recurring.create')) {
    throw forbidden('Наблюдатель не может создавать регулярные задачи');
  }
  validate(ctx, input);
  const at = ctx.now().toISOString();
  const row = ctx.db
    .insert(recurringTasks)
    .values({ ...columns(input), creatorId: actor.id, createdAt: at, updatedAt: at })
    .returning()
    .get();
  return toRecurring(row);
}

export function updateRecurring(
  ctx: AppContext,
  actor: Actor,
  id: number,
  input: RecurringInput,
): RecurringTask {
  const old = load(ctx, id);
  if (!can(actor, 'recurring.edit', old)) {
    throw forbidden('Менять регулярную задачу может её автор или владелец');
  }
  validate(ctx, input);
  const row = ctx.db
    .update(recurringTasks)
    .set({ ...columns(input), updatedAt: ctx.now().toISOString() })
    .where(eq(recurringTasks.id, id))
    .returning()
    .get();
  return toRecurring(row);
}

export function deleteRecurring(ctx: AppContext, actor: Actor, id: number): void {
  const old = load(ctx, id);
  if (!can(actor, 'recurring.edit', old)) {
    throw forbidden('Удалить регулярную задачу может её автор или владелец');
  }
  ctx.db.delete(recurringTasks).where(eq(recurringTasks.id, id)).run();
}

/**
 * Кто ставит задачу: автор образца, а если он отключён или стал наблюдателем — владелец
 * из .env.
 */
function creatorFor(ctx: AppContext, r: RecurringRow): Actor | null {
  const author = findMember(ctx, r.creatorId);
  if (author?.isActive && can(author, 'task.create')) return author;
  const owner = findMember(ctx, Number(ctx.config.OWNER_TG_ID));
  return owner?.isActive ? owner : null;
}

export interface RecurringRun {
  created: number[];
  failed: { recurringId: number; title: string; message: string }[];
}

/** Создать задачи, чьё время наступило не больше `windowMs` назад. */
export function runRecurring(ctx: AppContext, windowMs: number): RecurringRun {
  const now = ctx.now();
  const today = todayMsk(now);
  const result: RecurringRun = { created: [], failed: [] };
  const rows = ctx.db
    .select()
    .from(recurringTasks)
    .where(eq(recurringTasks.isActive, true))
    .orderBy(asc(recurringTasks.id))
    .all();
  for (const r of rows) {
    const schedule = scheduleOf(r);
    for (const date of [addDays(today, -1), today]) {
      if (!scheduleMatches(schedule, date)) continue;
      const at = mskMoment(date, r.createTime).getTime();
      if (at > now.getTime() || now.getTime() - at >= windowMs) continue;
      if (Date.parse(r.createdAt) > at) continue;
      if (!claimSent(ctx, `recurring:${r.id}:${date}`)) continue;
      try {
        const actor = creatorFor(ctx, r);
        if (!actor) throw new Error('нет активного автора и владельца');
        const dueDate = r.dueOffsetDays === null ? null : addDays(date, r.dueOffsetDays);
        const task = createTask(
          ctx,
          actor,
          {
            title: r.title,
            description: r.description,
            directionId: r.directionId,
            assigneeId: r.assigneeId,
            dueDate,
            dueTime: dueDate ? r.dueTime : null,
            priority: r.priority,
          },
          undefined,
          r.id,
        );
        result.created.push(task.id);
      } catch (e) {
        // Ключ не снимаем: та же ошибка повторится каждую минуту. Владелец узнает о ней.
        const message = e instanceof Error ? e.message : String(e);
        result.failed.push({ recurringId: r.id, title: r.title, message });
      }
    }
  }
  return result;
}
