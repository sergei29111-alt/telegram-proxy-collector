// Справочные выборки для бота и уведомлений: участник, направления, подписи задачи.
import { eq, isNull } from 'drizzle-orm';
import type { Task } from '../../shared/types.js';
import type { TaskCardInfo } from '../bot/texts.js';
import type { AppContext } from '../context.js';
import { type DirectionRow, directions, type MemberRow, members } from '../db/schema.js';

export function findMember(ctx: AppContext, id: number): MemberRow | undefined {
  return ctx.db.select().from(members).where(eq(members.id, id)).get();
}

export function activeDirections(ctx: AppContext): DirectionRow[] {
  return ctx.db
    .select()
    .from(directions)
    .where(isNull(directions.archivedAt))
    .orderBy(directions.sortOrder, directions.id)
    .all();
}

export function cardInfo(
  ctx: AppContext,
  task: Pick<
    Task,
    'id' | 'title' | 'directionId' | 'assigneeId' | 'dueDate' | 'dueTime' | 'priority'
  >,
): TaskCardInfo {
  const direction = ctx.db
    .select()
    .from(directions)
    .where(eq(directions.id, task.directionId))
    .get();
  const assignee = task.assigneeId ? findMember(ctx, task.assigneeId) : undefined;
  return {
    id: task.id,
    title: task.title,
    direction: direction?.name ?? '—',
    assignee: assignee?.displayName ?? null,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    urgent: task.priority === 'urgent',
  };
}
