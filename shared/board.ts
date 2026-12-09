// Доска: что показывать, фильтры, сортировка и счётчики. Те же функции использует бот.
import { addDays, compareDue, dueState, isOverdue, mskDate } from './dates.js';
import type { Status, Task } from './types.js';

export const DEFAULT_DONE_VISIBLE_DAYS = 7;

/** Первая дата (по Москве), закрытые с которой ещё видны на доске. */
export function doneSince(today: string, days = DEFAULT_DONE_VISIBLE_DAYS): string {
  return addDays(today, -(days - 1));
}

/** Открытые задачи и готовые за последние `days` дней. */
export function isOnBoard(
  task: Pick<Task, 'status' | 'doneAt'>,
  today: string,
  days = DEFAULT_DONE_VISIBLE_DAYS,
): boolean {
  if (task.status !== 'done') return true;
  return task.doneAt !== null && mskDate(task.doneAt) >= doneSince(today, days);
}

export interface BoardFilter {
  mine: boolean;
  /** Пустой список — все направления. */
  directionIds: number[];
  /** null — все, 'none' — без исполнителя. */
  assignee: number | 'none' | null;
}

export const EMPTY_FILTER: BoardFilter = { mine: false, directionIds: [], assignee: null };

export function filterTasks<T extends Task>(tasks: T[], f: BoardFilter, meId: number): T[] {
  return tasks.filter((t) => {
    if (f.mine && t.assigneeId !== meId) return false;
    if (f.directionIds.length > 0 && !f.directionIds.includes(t.directionId)) return false;
    if (f.assignee === 'none' && t.assigneeId !== null) return false;
    if (typeof f.assignee === 'number' && t.assigneeId !== f.assignee) return false;
    return true;
  });
}

/**
 * Порядок в колонке: срочные, просроченные, по сроку, по дате создания; без срока — в конце.
 * В «Готово» — свежие сверху. `time` — сейчас по Москве, 'HH:MM'.
 */
export function compareTasks(a: Task, b: Task, today: string, time?: string): number {
  if (a.status === 'done' && b.status === 'done') {
    return (b.doneAt ?? '').localeCompare(a.doneAt ?? '') || b.id - a.id;
  }
  const urgent = Number(b.priority === 'urgent') - Number(a.priority === 'urgent');
  if (urgent) return urgent;
  const overdue = Number(isOverdue(b, today, time)) - Number(isOverdue(a, today, time));
  if (overdue) return overdue;
  return compareDue(a, b) || a.createdAt.localeCompare(b.createdAt) || a.id - b.id;
}

export function columns<T extends Task>(
  tasks: T[],
  today: string,
  time?: string,
): Record<Status, T[]> {
  const cols: Record<Status, T[]> = { new: [], in_progress: [], review: [], done: [] };
  for (const t of tasks) cols[t.status].push(t);
  for (const list of Object.values(cols)) list.sort((a, b) => compareTasks(a, b, today, time));
  return cols;
}

export interface Counters {
  /** Новые + В работе + На проверке. */
  open: number;
  inProgress: number;
  review: number;
  overdue: number;
  /** Равно числу карточек в колонке «Готово». */
  doneRecent: number;
  byStatus: Record<Status, number>;
}

/** Счётчики по уже отфильтрованным задачам доски. */
export function counters(tasks: Task[], today: string, time?: string): Counters {
  const byStatus: Record<Status, number> = { new: 0, in_progress: 0, review: 0, done: 0 };
  let overdue = 0;
  for (const t of tasks) {
    byStatus[t.status]++;
    if (dueState(t, today, time) === 'overdue') overdue++;
  }
  return {
    open: byStatus.new + byStatus.in_progress + byStatus.review,
    inProgress: byStatus.in_progress,
    review: byStatus.review,
    overdue,
    doneRecent: byStatus.done,
    byStatus,
  };
}

/** Кнопка следующего шага на карточке. */
export function nextStep(status: Status): { to: Status; label: string } | null {
  switch (status) {
    case 'new':
      return { to: 'in_progress', label: 'В работу' };
    case 'in_progress':
      return { to: 'review', label: 'На проверку' };
    case 'review':
      return { to: 'done', label: 'Принять' };
    case 'done':
      return null;
  }
}

/** Инициалы из имени: «Анна Смирнова» → «АС», «Сергей» → «С». */
export function makeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '');
  return letters.join('') || '?';
}
