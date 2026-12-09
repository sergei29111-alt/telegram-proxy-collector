// Тексты дайджеста и недельной сводки (раздел 8 плана). Чистые функции: данные на входе,
// части сообщения в HTML на выходе. Telegram принимает не больше 4096 символов в сообщении.
import { addDays, formatShort, weekdayOf } from '../../shared/dates.js';
import type { Status } from '../../shared/types.js';
import { taskAppLink } from './links.js';

export const MESSAGE_MAX = 4096;
const CARRY_LIST_MAX = 15;

export interface ReportTask {
  id: number;
  title: string;
  directionId: number;
  assignee: string | null;
  dueDate: string | null;
  status: Status;
  isBlocked: boolean;
  blockedReason: string | null;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const link = (bot: string, t: Pick<ReportTask, 'id' | 'title'>) =>
  `<a href="${taskAppLink(bot, t.id)}">${escapeHtml(t.title)}</a>`;

/**
 * Склеить блоки в сообщения не длиннее max. Блок не разрывается, пока помещается в одно
 * сообщение; слишком длинный блок делится по строкам.
 */
export function splitBlocks(blocks: string[], max = MESSAGE_MAX): string[] {
  const parts: string[] = [];
  let current = '';
  const push = (piece: string) => {
    const next = current ? `${current}\n${piece}` : piece;
    if (next.length <= max) {
      current = next;
      return;
    }
    if (current) parts.push(current.trim());
    current = piece;
  };
  for (const block of blocks) {
    if (block.length <= max) {
      push(block);
      continue;
    }
    for (const line of block.split('\n')) push(line.length > max ? line.slice(0, max) : line);
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

// «Задачи на среду» — день недели в винительном падеже.
const WEEKDAY_ACC = [
  'воскресенье',
  'понедельник',
  'вторник',
  'среду',
  'четверг',
  'пятницу',
  'субботу',
];

export const DIGEST_EMPTY = 'На сегодня сроков нет, просроченных нет';
const NO_ASSIGNEE = 'Без исполнителя';

function sortByName<T>(groups: Map<string | null, T>): [string | null, T][] {
  return [...groups.entries()].sort(([a], [b]) => {
    if (a === null) return 1;
    if (b === null) return -1;
    return a.localeCompare(b, 'ru');
  });
}

/** Утренний дайджест: просроченные, со сроком сегодня и заблокированные — по исполнителям. */
export function digestParts(tasks: ReportTask[], today: string, bot: string): string[] {
  const overdue = (t: ReportTask) => t.dueDate !== null && t.dueDate < today;
  const dueToday = (t: ReportTask) => t.dueDate === today;
  const relevant = tasks.filter(
    (t) => t.status !== 'done' && (overdue(t) || dueToday(t) || t.isBlocked),
  );
  if (relevant.length === 0) return [DIGEST_EMPTY];

  const rank = (t: ReportTask) => (overdue(t) ? 0 : dueToday(t) ? 1 : 2);
  const groups = new Map<string | null, ReportTask[]>();
  for (const t of relevant) groups.set(t.assignee, [...(groups.get(t.assignee) ?? []), t]);

  const blocks = [`Задачи на ${WEEKDAY_ACC[weekdayOf(today)]}, ${formatShort(today)}\n`];
  for (const [name, list] of sortByName(groups)) {
    list.sort(
      (a, b) =>
        rank(a) - rank(b) || (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || a.id - b.id,
    );
    const lines = list.map((t) => {
      const notes = [
        overdue(t) && t.dueDate && `просрочено с ${formatShort(t.dueDate)}`,
        dueToday(t) && 'срок сегодня',
        t.isBlocked && `заблокирована: ${escapeHtml(t.blockedReason ?? '')}`,
        t.status === 'review' && 'на проверке',
      ].filter(Boolean);
      return `• ${link(bot, t)} — ${notes.join(', ')}`;
    });
    blocks.push([escapeHtml(name ?? NO_ASSIGNEE), ...lines].join('\n'));
  }
  const counts = [
    `Просрочено: ${relevant.filter(overdue).length}`,
    `Срок сегодня: ${relevant.filter(dueToday).length}`,
    `Заблокировано: ${relevant.filter((t) => t.isBlocked).length}`,
  ];
  blocks.push(`\n${counts.join(' · ')}`);
  return splitBlocks(blocks);
}

/** Понедельник недели, в которую входит дата. */
export function weekStartOf(date: string): string {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

export interface WeeklyInput {
  today: string;
  directions: { id: number; name: string }[];
  /** Закрытые с понедельника 00:00 по Москве. */
  done: { directionId: number }[];
  /** Все открытые задачи. */
  open: ReportTask[];
  bot: string;
}

/** Недельная сводка: сделано, просрочено, переносится — всего и по направлениям. */
export function weeklyParts(input: WeeklyInput): string[] {
  const { today, bot } = input;
  const monday = weekStartOf(today);
  const sunday = addDays(monday, 6);
  const overdue = input.open.filter((t) => t.dueDate !== null && t.dueDate < today);
  const carry = input.open
    .filter((t) => t.dueDate !== null && t.dueDate <= sunday)
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? '') || a.id - b.id);

  const blocks = [
    [
      `Итоги недели ${formatShort(monday)}–${formatShort(today)}`,
      `Сделано: ${input.done.length} · Просрочено: ${overdue.length} · Переносится: ${carry.length}`,
    ].join('\n'),
  ];

  const count = (list: { directionId: number }[], id: number) =>
    list.filter((t) => t.directionId === id).length;
  const rows = input.directions
    .map((d) => ({
      name: d.name,
      n: [count(input.done, d.id), count(overdue, d.id), count(carry, d.id)],
    }))
    .filter((r) => r.n.some((x) => x > 0))
    .map((r) => `${escapeHtml(r.name)} — ${r.n.join(' / ')}`);
  if (rows.length > 0) {
    blocks.push(['', 'По направлениям (сделано / просрочено / переносится):', ...rows].join('\n'));
  }

  if (carry.length > 0) {
    const lines = carry.slice(0, CARRY_LIST_MAX).map((t) => {
      const who = t.assignee ? escapeHtml(t.assignee) : 'без исполнителя';
      return `• ${link(bot, t)} — ${who}, до ${formatShort(t.dueDate ?? '')}`;
    });
    if (carry.length > CARRY_LIST_MAX) lines.push(`и ещё ${carry.length - CARRY_LIST_MAX}`);
    blocks.push(['', 'Переносится на следующую неделю:', ...lines].join('\n'));
  }
  return splitBlocks(blocks);
}
