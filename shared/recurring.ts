// Регулярные задачи: когда создавать и как подписать расписание (добавлено 10.12).
import { addDays, formatShort, mskMoment, todayMsk, weekdayOf } from './dates.js';
import type { RecurringTask, Schedule } from './types.js';

/** Число дней в месяце даты 'YYYY-MM-DD'. */
export function daysInMonth(date: string): number {
  const [y = 0, m = 0] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Создаётся ли задача в эту дату. 31-е в коротком месяце — последний день месяца. */
export function scheduleMatches(s: Schedule, date: string): boolean {
  switch (s.kind) {
    case 'daily':
      return true;
    case 'weekly':
      return s.days.includes(weekdayOf(date));
    case 'monthly':
      return Number(date.slice(8, 10)) === Math.min(s.day, daysInMonth(date));
  }
}

/** Ближайшая дата создания после момента `now`; null — расписание не сработает за 2 месяца. */
export function nextRunDate(
  t: Pick<RecurringTask, 'schedule' | 'createTime'>,
  now: Date,
): string | null {
  const today = todayMsk(now);
  for (let i = 0; i < 62; i++) {
    const date = addDays(today, i);
    if (scheduleMatches(t.schedule, date) && mskMoment(date, t.createTime) > now) return date;
  }
  return null;
}

// Порядок дней в подписи — с понедельника.
const WEEK = [1, 2, 3, 4, 5, 6, 0];
export const WEEKDAY_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

/** «по будням в 10:00», «по пн, ср в 10:00», «15-го числа в 10:00». */
export function describeSchedule(s: Schedule, time: string): string {
  if (s.kind === 'daily' || (s.kind === 'weekly' && s.days.length === 7)) {
    return `каждый день в ${time}`;
  }
  if (s.kind === 'monthly') return `${s.day}-го числа каждого месяца в ${time}`;
  const days = WEEK.filter((d) => s.days.includes(d));
  if (days.join() === '1,2,3,4,5') return `по будням в ${time}`;
  return `по ${days.map((d) => WEEKDAY_SHORT[d]).join(', ')} в ${time}`;
}

/** «без срока», «срок — в тот же день до 18:00», «срок — через 2 дн.». */
export function describeDue(offset: number | null, time: string | null): string {
  if (offset === null) return 'без срока';
  const day = offset === 0 ? 'в тот же день' : `через ${offset} дн.`;
  return `срок — ${day}${time ? ` до ${time}` : ''}`;
}

/** «Следующая: 12.12» для списка. */
export function describeNext(t: Pick<RecurringTask, 'schedule' | 'createTime'>, now: Date) {
  const date = nextRunDate(t, now);
  return date ? `следующая ${formatShort(date)}` : 'не сработает в ближайшие 2 месяца';
}
