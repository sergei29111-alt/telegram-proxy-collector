import { describe, expect, it } from 'vitest';
import { columns, counters, filterTasks, isOnBoard, makeInitials, nextStep } from './board.js';
import {
  addDays,
  compareDue,
  dueState,
  formatDue,
  formatDuration,
  isDateString,
  plural,
  todayMsk,
  workSeconds,
} from './dates.js';
import { can, canMove, returnNeedsNote, statusMove } from './permissions.js';
import type { Actor, Role, Status, Task } from './types.js';

let seq = 0;
function task(p: Partial<Task> = {}): Task {
  seq++;
  return {
    id: seq,
    title: `Задача ${seq}`,
    description: '',
    status: 'new',
    directionId: 1,
    assigneeId: null,
    creatorId: 1,
    dueDate: null,
    dueTime: null,
    priority: 'normal',
    isBlocked: false,
    blockedReason: null,
    sourceUrl: null,
    solution: null,
    recurringId: null,
    work: null,
    dueRequest: null,
    attachmentCount: 0,
    createdAt: `2026-12-01T10:00:${String(seq % 60).padStart(2, '0')}.000Z`,
    updatedAt: '2026-12-01T10:00:00.000Z',
    doneAt: null,
    version: 1,
    ...p,
  };
}

describe('dates', () => {
  it('сегодня по Москве меняется в 21:00 UTC', () => {
    expect(todayMsk(new Date('2026-12-02T20:59:59Z'))).toBe('2026-12-02');
    expect(todayMsk(new Date('2026-12-02T21:00:00Z'))).toBe('2026-12-03');
  });

  it('просрочка на границе суток по Москве', () => {
    const t = { dueDate: '2026-12-02', status: 'in_progress' };
    // 23:59 МСК 2 декабря — срок сегодня, ещё не просрочено.
    expect(dueState(t, todayMsk(new Date('2026-12-02T20:59:00Z')))).toBe('today');
    // 00:00 МСК 3 декабря — просрочено.
    expect(dueState(t, todayMsk(new Date('2026-12-02T21:00:00Z')))).toBe('overdue');
    expect(dueState({ ...t, status: 'done' }, '2026-12-10')).toBe('done');
    expect(dueState({ dueDate: null, status: 'new' }, '2026-12-10')).toBe('none');
  });

  it('подписи сроков', () => {
    const today = '2026-12-03';
    expect(formatDue({ dueDate: '2026-12-01', status: 'new' }, today)).toBe('просрочено с 01.12');
    expect(formatDue({ dueDate: '2026-12-03', status: 'new' }, today)).toBe('сегодня');
    expect(formatDue({ dueDate: '2026-12-04', status: 'new' }, today)).toBe('завтра');
    expect(formatDue({ dueDate: '2026-12-05', status: 'new' }, today)).toBe('до 05.12');
  });

  it('срок со временем: просрочен сразу после времени', () => {
    const today = '2026-12-03';
    const t = { dueDate: today, dueTime: '15:00', status: 'new' };
    expect(dueState(t, today, '14:59')).toBe('today');
    expect(dueState(t, today, '15:00')).toBe('today');
    expect(dueState(t, today, '15:01')).toBe('overdue');
    // Время сейчас неизвестно — как раньше, по дате.
    expect(dueState(t, today)).toBe('today');
    // Без времени — до конца дня.
    expect(dueState({ ...t, dueTime: null }, today, '23:59')).toBe('today');
    expect(formatDue(t, today, '12:00')).toBe('сегодня 15:00');
    expect(formatDue(t, today, '16:00')).toBe('просрочено с 15:00');
    expect(formatDue({ ...t, dueDate: '2026-12-04' }, today)).toBe('завтра 15:00');
    expect(formatDue({ ...t, dueDate: '2026-12-05' }, today)).toBe('до 05.12 15:00');
    expect(formatDue({ ...t, dueDate: '2026-12-01' }, today)).toBe('просрочено с 01.12');
  });

  it('сортировка по сроку: со временем раньше, без времени — в конце дня', () => {
    const list = [
      { dueDate: '2026-12-05', dueTime: null },
      { dueDate: null, dueTime: null },
      { dueDate: '2026-12-05', dueTime: '18:00' },
      { dueDate: '2026-12-05', dueTime: '09:00' },
      { dueDate: '2026-12-04', dueTime: null },
    ];
    expect([...list].sort(compareDue).map((d) => `${d.dueDate} ${d.dueTime}`)).toEqual([
      '2026-12-04 null',
      '2026-12-05 09:00',
      '2026-12-05 18:00',
      '2026-12-05 null',
      'null null',
    ]);
  });

  it('время в работе', () => {
    expect(formatDuration(0)).toBe('<1 мин');
    expect(formatDuration(59)).toBe('<1 мин');
    expect(formatDuration(15 * 60)).toBe('15 мин');
    expect(formatDuration(2 * 3600)).toBe('2 ч');
    expect(formatDuration(2 * 3600 + 5 * 60)).toBe('2 ч 05 мин');
    expect(formatDuration(3 * 86400)).toBe('3 д');
    expect(formatDuration(3 * 86400 + 4 * 3600 + 59 * 60)).toBe('3 д 4 ч');
    const now = new Date('2026-12-14T10:00:00Z');
    expect(workSeconds(null, now)).toBe(0);
    expect(workSeconds({ seconds: 600, since: null }, now)).toBe(600);
    expect(workSeconds({ seconds: 600, since: '2026-12-14T09:00:00.000Z' }, now)).toBe(4200);
  });

  it('даты и склонения', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(isDateString('2026-02-30')).toBe(false);
    expect(isDateString('2026-12-05')).toBe(true);
    const forms: [string, string, string] = ['задача', 'задачи', 'задач'];
    expect([1, 2, 5, 11, 21, 22].map((n) => plural(n, forms))).toEqual([
      'задача',
      'задачи',
      'задач',
      'задач',
      'задача',
      'задачи',
    ]);
  });
});

describe('permissions', () => {
  const A = (role: Role, id = 10): Actor => ({ id, role });
  const own = { creatorId: 10, assigneeId: 20 }; // поставил 10, делает 20

  it('матрица действий', () => {
    const rows: [string, Role, boolean][] = [
      ['task.create', 'owner', true],
      ['task.create', 'member', true],
      ['task.create', 'viewer', false],
      ['task.edit', 'viewer', false],
      ['task.block', 'member', true],
      ['task.comment', 'viewer', false],
      ['admin', 'owner', true],
      ['admin', 'member', false],
      ['admin', 'viewer', false],
      ['board.view', 'viewer', true],
      ['presence.view', 'owner', true],
      ['presence.view', 'member', false],
      ['presence.view', 'viewer', false],
    ];
    for (const [action, role, ok] of rows) {
      expect(can(A(role), action as never, own), `${action} ${role}`).toBe(ok);
    }
    expect(can(null, 'board.view')).toBe(false);
  });

  it('срок (решение владельца 14.12): назначенный меняют постановщик и владелец, остальные просят', () => {
    const due = { ...own, dueDate: '2026-12-15' };
    expect(can(A('owner', 99), 'task.due', due)).toBe(true);
    expect(can(A('member', 10), 'task.due', due)).toBe(true);
    expect(can(A('member', 20), 'task.due', due)).toBe(false);
    expect(can(A('member', 20), 'task.due', { ...due, dueDate: null })).toBe(true);
    expect(can(A('viewer', 10), 'task.due', { ...due, dueDate: null })).toBe(false);

    expect(can(A('member', 20), 'task.due_request', due)).toBe(true);
    expect(can(A('member', 30), 'task.due_request', due)).toBe(true);
    expect(can(A('member', 10), 'task.due_request', due)).toBe(false);
    expect(can(A('member', 20), 'task.due_request', { ...due, dueDate: null })).toBe(false);
    expect(can(A('viewer', 20), 'task.due_request', due)).toBe(false);

    expect(can(A('owner', 99), 'task.due_decide', due)).toBe(true);
    expect(can(A('member', 10), 'task.due_decide', due)).toBe(true);
    expect(can(A('member', 20), 'task.due_decide', due)).toBe(false);
  });

  it('удаление: владелец и постановщик', () => {
    expect(can(A('owner', 99), 'task.delete', own)).toBe(true);
    expect(can(A('member', 10), 'task.delete', own)).toBe(true);
    expect(can(A('member', 20), 'task.delete', own)).toBe(false);
    expect(can(A('viewer', 10), 'task.delete', own)).toBe(false);
  });

  it('виды переходов', () => {
    expect(statusMove('new', 'in_progress')).toBe('move');
    expect(statusMove('in_progress', 'new')).toBe('move');
    expect(statusMove('in_progress', 'review')).toBe('submit');
    expect(statusMove('review', 'done')).toBe('accept');
    expect(statusMove('new', 'done')).toBe('accept');
    expect(statusMove('review', 'in_progress')).toBe('return');
    expect(statusMove('done', 'in_progress')).toBe('reopen');
    expect(statusMove('new', 'new')).toBeNull();
  });

  // Строки таблицы «Роли и права» из раздела 7.
  const cases: [string, Status, Status, Actor, boolean][] = [
    ['участник: новая → в работе', 'new', 'in_progress', A('member', 30), true],
    ['участник: в работе → новая', 'in_progress', 'new', A('member', 30), true],
    ['участник: на проверку', 'in_progress', 'review', A('member', 30), true],
    ['наблюдатель: на проверку', 'in_progress', 'review', A('viewer', 20), false],
    ['владелец принимает', 'review', 'done', A('owner', 99), true],
    ['постановщик принимает', 'review', 'done', A('member', 10), true],
    ['исполнитель не принимает чужую', 'review', 'done', A('member', 20), false],
    ['посторонний участник не принимает', 'review', 'done', A('member', 30), false],
    ['владелец возвращает с проверки', 'review', 'in_progress', A('owner', 99), true],
    ['постановщик возвращает с проверки', 'review', 'in_progress', A('member', 10), true],
    ['исполнитель возвращает свою', 'review', 'in_progress', A('member', 20), true],
    ['посторонний не возвращает', 'review', 'in_progress', A('member', 30), false],
    ['владелец возвращает из готово', 'done', 'in_progress', A('owner', 99), true],
    ['постановщик возвращает из готово', 'done', 'in_progress', A('member', 10), true],
    ['исполнитель не возвращает из готово', 'done', 'review', A('member', 20), false],
  ];
  for (const [name, from, to, who, ok] of cases) {
    it(name, () => {
      expect(canMove(who, { ...own, status: from }, to)).toBe(ok);
    });
  }

  it('сам себе поставил — сам закрывает', () => {
    expect(
      canMove(A('member', 20), { creatorId: 20, assigneeId: 20, status: 'review' }, 'done'),
    ).toBe(true);
  });

  it('причина возврата нужна всем, кроме исполнителя', () => {
    const t = { ...own, status: 'review' as const };
    expect(returnNeedsNote(A('owner', 99), t, 'in_progress')).toBe(true);
    expect(returnNeedsNote(A('member', 10), t, 'in_progress')).toBe(true);
    expect(returnNeedsNote(A('member', 20), t, 'in_progress')).toBe(false);
    expect(returnNeedsNote(A('owner', 99), t, 'done')).toBe(false);
  });
});

describe('board', () => {
  const today = '2026-12-03';

  it('сортировка: срочные, просроченные, по сроку, по созданию, без срока в конце', () => {
    const noDue = task({ title: 'без срока' });
    const later = task({ title: 'позже', dueDate: '2026-12-10' });
    const soon = task({ title: 'скоро', dueDate: '2026-12-04' });
    const late = task({ title: 'просрочена', dueDate: '2026-12-01' });
    const urgent = task({ title: 'срочная', priority: 'urgent', dueDate: '2026-12-20' });
    const col = columns([noDue, later, soon, late, urgent], today).new.map((t) => t.title);
    expect(col).toEqual(['срочная', 'просрочена', 'скоро', 'позже', 'без срока']);
  });

  it('в «Готово» свежие сверху', () => {
    const a = task({ status: 'done', doneAt: '2026-12-01T10:00:00Z', title: 'старая' });
    const b = task({ status: 'done', doneAt: '2026-12-03T10:00:00Z', title: 'новая' });
    expect(columns([a, b], today).done.map((t) => t.title)).toEqual(['новая', 'старая']);
  });

  it('доска показывает готовые за 7 дней по Москве', () => {
    expect(isOnBoard({ status: 'new', doneAt: null }, today)).toBe(true);
    // 27.11 00:30 МСК — седьмой день назад включительно
    expect(isOnBoard({ status: 'done', doneAt: '2026-11-26T21:30:00Z' }, today)).toBe(true);
    // 26.11 23:30 МСК — уже архив
    expect(isOnBoard({ status: 'done', doneAt: '2026-11-26T20:30:00Z' }, today)).toBe(false);
  });

  it('счётчики совпадают с числом карточек', () => {
    const list = [
      task({ status: 'new' }),
      task({ status: 'in_progress', dueDate: '2026-12-01' }),
      task({ status: 'in_progress' }),
      task({ status: 'review' }),
      task({ status: 'done', doneAt: '2026-12-02T10:00:00Z', dueDate: '2026-11-01' }),
    ];
    const c = counters(list, today);
    expect(c).toMatchObject({ open: 4, inProgress: 2, review: 1, overdue: 1, doneRecent: 1 });
    const cols = columns(list, today);
    for (const s of ['new', 'in_progress', 'review', 'done'] as const) {
      expect(c.byStatus[s]).toBe(cols[s].length);
    }
  });

  it('фильтры: мои, направления, исполнитель', () => {
    const list = [
      task({ assigneeId: 1, directionId: 1 }),
      task({ assigneeId: 2, directionId: 2 }),
      task({ assigneeId: null, directionId: 2 }),
    ];
    expect(filterTasks(list, { mine: true, directionIds: [], assignee: null }, 1)).toHaveLength(1);
    expect(filterTasks(list, { mine: false, directionIds: [2], assignee: null }, 1)).toHaveLength(
      2,
    );
    expect(filterTasks(list, { mine: false, directionIds: [], assignee: 'none' }, 1)).toHaveLength(
      1,
    );
    expect(filterTasks(list, { mine: false, directionIds: [2], assignee: 2 }, 1)).toHaveLength(1);
  });

  it('следующий шаг и инициалы', () => {
    expect(nextStep('new')).toEqual({ to: 'in_progress', label: 'В работу' });
    expect(nextStep('review')?.label).toBe('Принять');
    expect(nextStep('done')).toBeNull();
    expect(makeInitials('анна смирнова')).toBe('АС');
    expect(makeInitials('Сергей')).toBe('С');
  });
});
