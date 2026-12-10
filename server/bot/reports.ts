// Тексты дайджеста и недельной сводки (раздел 8 плана). Чистые функции: данные на входе,
// части сообщения в HTML на выходе. Telegram принимает не больше 4096 символов в сообщении.
import {
  addDays,
  compareDue,
  formatDueDate,
  formatShort,
  isOverdue,
  weekdayOf,
} from '../../shared/dates.js';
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
  dueTime: string | null;
  status: Status;
  isBlocked: boolean;
  blockedReason: string | null;
  /** Для упоминания исполнителя в оповещении о просрочке. */
  assigneeId?: number | null;
  assigneeUsername?: string | null;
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

/**
 * Утренний дайджест: просроченные, со сроком сегодня и заблокированные — по исполнителям.
 * `time` — момент отправки по Москве, 'HH:MM'.
 */
export function digestParts(
  tasks: ReportTask[],
  today: string,
  bot: string,
  time?: string,
): string[] {
  const overdue = (t: ReportTask) => isOverdue(t, today, time);
  const dueToday = (t: ReportTask) => t.dueDate === today && !overdue(t);
  const relevant = tasks.filter(
    (t) => t.status !== 'done' && (overdue(t) || dueToday(t) || t.isBlocked),
  );
  if (relevant.length === 0) return [DIGEST_EMPTY];

  const rank = (t: ReportTask) => (overdue(t) ? 0 : dueToday(t) ? 1 : 2);
  const groups = new Map<string | null, ReportTask[]>();
  for (const t of relevant) groups.set(t.assignee, [...(groups.get(t.assignee) ?? []), t]);

  const blocks = [`Задачи на ${WEEKDAY_ACC[weekdayOf(today)]}, ${formatShort(today)}\n`];
  for (const [name, list] of sortByName(groups)) {
    list.sort((a, b) => rank(a) - rank(b) || compareDue(a, b) || a.id - b.id);
    const lines = list.map((t) => {
      const since = t.dueDate === today ? t.dueTime : t.dueDate && formatShort(t.dueDate);
      const notes = [
        overdue(t) && `просрочено с ${since}`,
        dueToday(t) && (t.dueTime ? `срок сегодня до ${t.dueTime}` : 'срок сегодня'),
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
  /** Момент отправки по Москве, 'HH:MM'. */
  time?: string;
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
  const overdue = input.open.filter((t) => isOverdue(t, today, input.time));
  const carry = input.open
    .filter((t) => t.dueDate !== null && t.dueDate <= sunday)
    .sort((a, b) => compareDue(a, b) || a.id - b.id);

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
      return `• ${link(bot, t)} — ${who}, до ${formatDueDate(t.dueDate ?? '', t.dueTime)}`;
    });
    if (carry.length > CARRY_LIST_MAX) lines.push(`и ещё ${carry.length - CARRY_LIST_MAX}`);
    blocks.push(['', 'Переносится на следующую неделю:', ...lines].join('\n'));
  }
  return splitBlocks(blocks);
}

export interface MentionPerson {
  id: number;
  name: string;
  username: string | null;
}

/**
 * Упоминание участника: @username, без него — ссылка tg://user, которая тоже присылает
 * человеку уведомление. ping = false — просто имя, без оповещения.
 */
export function memberMention(p: MentionPerson, ping = true): string {
  if (!ping) return escapeHtml(p.name);
  if (p.username) return `@${escapeHtml(p.username)}`;
  return `<a href="tg://user?id=${p.id}">${escapeHtml(p.name)}</a>`;
}

/** Упоминание исполнителя задачи. */
export function mention(
  t: Pick<ReportTask, 'assignee' | 'assigneeId' | 'assigneeUsername'>,
  ping = true,
) {
  if (!t.assigneeId || !t.assignee) return 'без исполнителя';
  return memberMention(
    { id: t.assigneeId, name: t.assignee, username: t.assigneeUsername ?? null },
    ping,
  );
}

/** Оповещение в группу: у задач только что прошло время срока. */
export function overdueAlertParts(tasks: ReportTask[], today: string, bot: string): string[] {
  const head = tasks.length === 1 ? '⏰ Срок задачи прошёл' : '⏰ Срок задач прошёл';
  const lines = tasks.map((t) => {
    const due = t.dueDate === today ? (t.dueTime ?? '') : formatDueDate(t.dueDate ?? '', t.dueTime);
    const notes = [`срок ${due}`, mention(t), t.status === 'new' && 'не взята в работу'];
    return `• ${link(bot, t)} — ${notes.filter(Boolean).join(', ')}`;
  });
  return splitBlocks([head, ...lines]);
}

/**
 * «Срок завтра» в группу: задачи с исполнителем, у которых завтра срок. Исполнитель упомянут,
 * если не выключил это в настройках (ping = false).
 */
export function dueTomorrowParts(
  tasks: (ReportTask & { ping: boolean })[],
  tomorrow: string,
  bot: string,
): string[] {
  const lines = tasks.map((t) => {
    const notes = [t.dueTime && `до ${t.dueTime}`, mention(t, t.ping)];
    return `• ${link(bot, t)} — ${notes.filter(Boolean).join(', ')}`;
  });
  return splitBlocks([`📅 Завтра срок, ${formatShort(tomorrow)}`, ...lines]);
}

export const EVENING_EMPTY = 'Все задачи взяты в работу';

/**
 * Вечерний список (пн–пт): задачи в «Новых», которые никто не взял в работу,
 * по исполнителям. Имена без упоминаний, как в дайджесте.
 */
export function eveningParts(
  tasks: ReportTask[],
  today: string,
  bot: string,
  time?: string,
): string[] {
  const fresh = tasks.filter((t) => t.status === 'new');
  if (fresh.length === 0) return [EVENING_EMPTY];

  const groups = new Map<string | null, ReportTask[]>();
  for (const t of fresh) groups.set(t.assignee, [...(groups.get(t.assignee) ?? []), t]);

  const blocks = [`Не взяты в работу на конец дня, ${formatShort(today)}\n`];
  for (const [name, list] of sortByName(groups)) {
    list.sort((a, b) => compareDue(a, b) || a.id - b.id);
    const lines = list.map((t) => {
      const overdue = isOverdue(t, today, time);
      const since = t.dueDate === today ? t.dueTime : t.dueDate && formatShort(t.dueDate);
      const notes = [
        overdue && `просрочено с ${since}`,
        !overdue &&
          t.dueDate === today &&
          (t.dueTime ? `срок сегодня до ${t.dueTime}` : 'срок сегодня'),
        !overdue && t.dueDate && t.dueDate > today && `срок ${formatDueDate(t.dueDate, t.dueTime)}`,
        t.isBlocked && `заблокирована: ${escapeHtml(t.blockedReason ?? '')}`,
      ].filter(Boolean);
      return `• ${link(bot, t)}${notes.length > 0 ? ` — ${notes.join(', ')}` : ''}`;
    });
    blocks.push([escapeHtml(name ?? NO_ASSIGNEE), ...lines].join('\n'));
  }
  blocks.push(`\nНе взято в работу: ${fresh.length}`);
  return splitBlocks(blocks);
}
