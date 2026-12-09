// Даты по Москве. Сроки — строки 'YYYY-MM-DD', моменты — ISO в UTC.

export const TIMEZONE = 'Europe/Moscow';

const dateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const timeFmt = new Intl.DateTimeFormat('ru-RU', {
  timeZone: TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** Дата 'YYYY-MM-DD' по Москве для момента времени. */
export function mskDate(at: Date | string): string {
  return dateFmt.format(typeof at === 'string' ? new Date(at) : at);
}

/** Сегодня по Москве. */
export function todayMsk(now: Date = new Date()): string {
  return mskDate(now);
}

export function isDateString(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** «05.12» */
export function formatShort(date: string): string {
  return `${date.slice(8, 10)}.${date.slice(5, 7)}`;
}

/** «05.12 14:30» по Москве. */
export function formatDateTime(iso: string): string {
  return `${formatShort(mskDate(iso))} ${timeFmt.format(new Date(iso))}`;
}

export type DueState = 'none' | 'overdue' | 'today' | 'tomorrow' | 'later' | 'done';

/** Просрочена задача, у которой статус не «Готово» и срок раньше сегодняшней даты по Москве. */
export function dueState(
  task: { dueDate: string | null; status: string },
  today: string,
): DueState {
  if (task.status === 'done') return 'done';
  if (!task.dueDate) return 'none';
  if (task.dueDate < today) return 'overdue';
  if (task.dueDate === today) return 'today';
  if (task.dueDate === addDays(today, 1)) return 'tomorrow';
  return 'later';
}

export function isOverdue(task: { dueDate: string | null; status: string }, today: string) {
  return dueState(task, today) === 'overdue';
}

/** Подпись срока на карточке: «сегодня», «завтра», «просрочено с 01.12», «до 05.12». */
export function formatDue(task: { dueDate: string | null; status: string }, today: string): string {
  const state = dueState(task, today);
  const d = task.dueDate;
  if (!d) return '';
  switch (state) {
    case 'overdue':
      return `просрочено с ${formatShort(d)}`;
    case 'today':
      return 'сегодня';
    case 'tomorrow':
      return 'завтра';
    default:
      return `до ${formatShort(d)}`;
  }
}

const pluralRules = new Intl.PluralRules('ru');

/** plural(5, ['задача', 'задачи', 'задач']) → «задач». */
export function plural(n: number, forms: [one: string, few: string, many: string]): string {
  const rule = pluralRules.select(n);
  if (rule === 'one') return forms[0];
  if (rule === 'few') return forms[1];
  return forms[2];
}

/**
 * Начало суток по Москве в UTC (ISO). Москва живёт в UTC+3 без перехода на летнее время
 * с 2014 года, поэтому сдвиг постоянный.
 */
export function mskMidnightUtc(date: string): string {
  return new Date(`${date}T00:00:00+03:00`).toISOString();
}

/** Время 'HH:MM' по Москве. */
export function mskTime(at: Date): string {
  return timeFmt.format(at);
}

/** Время 'HH:MM' в промежутке [from, to). Промежуток может переходить через полночь: 21:00–09:00. */
export function inTimeRange(time: string, from: string, to: string): boolean {
  if (from === to) return false;
  return from < to ? time >= from && time < to : time >= from || time < to;
}

/** День недели даты 'YYYY-MM-DD': 0 — воскресенье, 1 — понедельник. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}
