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

export interface DueFields {
  dueDate: string | null;
  dueTime?: string | null;
  status: string;
}

/**
 * Просрочена задача, у которой статус не «Готово» и срок раньше сегодняшней даты по Москве.
 * Если у срока есть время, а `time` (сейчас, 'HH:MM' по Москве) известно, задача просрочена
 * сразу после этого времени.
 */
export function dueState(task: DueFields, today: string, time?: string): DueState {
  if (task.status === 'done') return 'done';
  if (!task.dueDate) return 'none';
  if (task.dueDate < today) return 'overdue';
  if (task.dueDate === today) {
    return task.dueTime && time && task.dueTime < time ? 'overdue' : 'today';
  }
  if (task.dueDate === addDays(today, 1)) return 'tomorrow';
  return 'later';
}

export function isOverdue(task: DueFields, today: string, time?: string) {
  return dueState(task, today, time) === 'overdue';
}

/** «05.12» или «05.12 15:00». */
export function formatDueDate(date: string, time?: string | null): string {
  return time ? `${formatShort(date)} ${time}` : formatShort(date);
}

/**
 * Подпись срока на карточке: «сегодня», «завтра 15:00», «просрочено с 01.12»,
 * «просрочено с 15:00», «до 05.12».
 */
export function formatDue(task: DueFields, today: string, time?: string): string {
  const state = dueState(task, today, time);
  const d = task.dueDate;
  if (!d) return '';
  const at = task.dueTime ? ` ${task.dueTime}` : '';
  switch (state) {
    case 'overdue':
      return d === today ? `просрочено с ${task.dueTime}` : `просрочено с ${formatShort(d)}`;
    case 'today':
      return `сегодня${at}`;
    case 'tomorrow':
      return `завтра${at}`;
    default:
      return `до ${formatDueDate(d, task.dueTime)}`;
  }
}

/** Сравнение сроков: раньше — меньше; без времени — в конце дня; без срока — в самом конце. */
export function compareDue(
  a: { dueDate: string | null; dueTime?: string | null },
  b: { dueDate: string | null; dueTime?: string | null },
): number {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  }
  return (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99');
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

/** Момент 'YYYY-MM-DD' + 'HH:MM' по Москве. */
export function mskMoment(date: string, time: string): Date {
  return new Date(`${date}T${time}:00+03:00`);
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

/**
 * «был(а) …» по последнему действию на доске (добавлено 14.12): «только что», «15 мин назад»,
 * «сегодня в 10:15», «вчера в 18:40», «12.12 в 09:05». null — «ещё не заходил(а)».
 */
export function formatLastSeen(iso: string | null, now: Date): string {
  if (!iso) return 'ещё не заходил(а)';
  const minutes = Math.floor((now.getTime() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'был(а) только что';
  if (minutes < 60) return `был(а) ${minutes} мин назад`;
  const day = mskDate(iso);
  const today = todayMsk(now);
  const at = mskTime(new Date(iso));
  if (day === today) return `был(а) сегодня в ${at}`;
  if (day === addDays(today, -1)) return `был(а) вчера в ${at}`;
  return `был(а) ${formatShort(day)} в ${at}`;
}

// ── Время в работе (добавлено 14.12) ──

/** Секунды в работе к моменту `now`: прошлые отрезки и текущий, если задача сейчас в работе. */
export function workSeconds(
  work: { seconds: number; since: string | null } | null,
  now: Date,
): number {
  if (!work) return 0;
  const current = work.since ? Math.max(0, (now.getTime() - Date.parse(work.since)) / 1000) : 0;
  return Math.floor(work.seconds + current);
}

/** Секунды между двумя ISO-моментами, не меньше нуля. */
export function secondsBetween(from: string, to: string): number {
  return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
}

/** «<1 мин», «15 мин», «2 ч», «2 ч 05 мин», «3 д», «3 д 4 ч». */
export function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return '<1 мин';
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const m = minutes % 60;
    return m ? `${hours} ч ${String(m).padStart(2, '0')} мин` : `${hours} ч`;
  }
  const days = Math.floor(hours / 24);
  const h = hours % 24;
  return h ? `${days} д ${h} ч` : `${days} д`;
}
