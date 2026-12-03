import { and, desc, eq, gte, isNull, lt, ne, or } from 'drizzle-orm';
import { doneSince } from '../../shared/board.js';
import { mskMidnightUtc, todayMsk } from '../../shared/dates.js';
import type { ArchiveResponse, BoardResponse } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { tasks } from '../db/schema.js';
import { listDirections, listMembers } from './admin.js';
import { toTask } from './mappers.js';
import { getSettings } from './settings.js';

const ARCHIVE_PAGE = 50;

function cutoff(ctx: AppContext) {
  const today = todayMsk(ctx.now());
  const days = getSettings(ctx).done_visible_days;
  return { today, days, since: mskMidnightUtc(doneSince(today, days)) };
}

/** Открытые задачи и готовые за последние дни, направления, участники, версия. */
export function getBoard(ctx: AppContext): BoardResponse {
  // Версию берём до чтения: изменение во время чтения клиент увидит на следующем опросе.
  const version = ctx.version.get();
  const { today, days, since } = cutoff(ctx);
  const rows = ctx.db
    .select()
    .from(tasks)
    .where(and(isNull(tasks.deletedAt), or(ne(tasks.status, 'done'), gte(tasks.doneAt, since))))
    .all();
  return {
    version,
    today,
    doneVisibleDays: days,
    tasks: rows.map(toTask),
    directions: listDirections(ctx),
    members: listMembers(ctx),
  };
}

/** Готовые старше видимого срока; поиск по названию без учёта регистра, страницы по 50. */
export function getArchive(
  ctx: AppContext,
  q: { q?: string; direction?: number; cursor?: string },
): ArchiveResponse {
  const { since } = cutoff(ctx);
  const rows = ctx.db
    .select()
    .from(tasks)
    .where(
      and(
        isNull(tasks.deletedAt),
        eq(tasks.status, 'done'),
        lt(tasks.doneAt, since),
        q.direction ? eq(tasks.directionId, q.direction) : undefined,
      ),
    )
    .orderBy(desc(tasks.doneAt), desc(tasks.id))
    .all();
  // SQLite lower() не знает кириллицу, поэтому поиск — в JS. Архив — сотни задач.
  const needle = q.q?.toLocaleLowerCase('ru');
  const found = needle
    ? rows.filter((r) => r.title.toLocaleLowerCase('ru').includes(needle))
    : rows;
  const offset = Math.max(0, Number.parseInt(q.cursor ?? '0', 10) || 0);
  const page = found.slice(offset, offset + ARCHIVE_PAGE);
  const next = offset + ARCHIVE_PAGE;
  return { tasks: page.map(toTask), nextCursor: next < found.length ? String(next) : null };
}
