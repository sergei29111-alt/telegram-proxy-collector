import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import {
  daysInMonth,
  describeDue,
  describeSchedule,
  nextRunDate,
  scheduleMatches,
} from '../../shared/recurring.js';
import { RecurringInput } from '../../shared/schemas.js';
import type { Schedule } from '../../shared/types.js';
import { members, tasks } from '../db/schema.js';
import { ALICE, alice, BOB, bob, owner, testContext, viewer } from '../test-utils.js';
import { flushNotifications } from './notify.js';
import {
  createRecurring,
  deleteRecurring,
  listRecurring,
  runRecurring,
  updateRecurring,
} from './recurring.js';
import { getTaskDetails } from './tasks.js';

const msk = (s: string) => new Date(`${s}+03:00`);
const WINDOW = 3 * 60 * 60 * 1000;

describe('расписание регулярных задач', () => {
  it('число месяца: 31-е в коротком месяце — последний день', () => {
    expect(daysInMonth('2027-02-10')).toBe(28);
    expect(daysInMonth('2028-02-10')).toBe(29);
    const s = { kind: 'monthly', day: 31 } as const;
    expect(scheduleMatches(s, '2027-02-28')).toBe(true);
    expect(scheduleMatches(s, '2027-02-27')).toBe(false);
    expect(scheduleMatches(s, '2026-12-31')).toBe(true);
    expect(scheduleMatches(s, '2026-12-30')).toBe(false);
  });

  it('дни недели и подписи', () => {
    const weekdays: Schedule = { kind: 'weekly', days: [1, 2, 3, 4, 5] };
    expect(scheduleMatches(weekdays, '2026-12-11')).toBe(true); // пятница
    expect(scheduleMatches(weekdays, '2026-12-12')).toBe(false); // суббота
    expect(describeSchedule(weekdays, '10:00')).toBe('по будням в 10:00');
    expect(describeSchedule({ kind: 'weekly', days: [0, 1, 3] }, '09:30')).toBe(
      'по пн, ср, вс в 09:30',
    );
    expect(describeSchedule({ kind: 'daily' }, '10:00')).toBe('каждый день в 10:00');
    expect(describeSchedule({ kind: 'monthly', day: 15 }, '10:00')).toBe(
      '15-го числа каждого месяца в 10:00',
    );
    expect(describeDue(null, null)).toBe('без срока');
    expect(describeDue(0, '18:00')).toBe('срок — в тот же день до 18:00');
    expect(describeDue(2, null)).toBe('срок — через 2 дн.');
  });

  it('следующая дата: сегодня, если время ещё не наступило', () => {
    const t = { schedule: { kind: 'daily' } as const, createTime: '10:00' };
    expect(nextRunDate(t, msk('2026-12-10T09:59:00'))).toBe('2026-12-10');
    expect(nextRunDate(t, msk('2026-12-10T10:00:00'))).toBe('2026-12-11');
  });

  it('схема: время по умолчанию 10:00, срок — в тот же день; без дней недели — ошибка', () => {
    const parsed = RecurringInput.parse({
      title: 'Отчёт',
      directionId: 1,
      schedule: { kind: 'weekly', days: [5, 1, 1] },
    });
    expect(parsed).toMatchObject({
      createTime: '10:00',
      dueOffsetDays: 0,
      schedule: { kind: 'weekly', days: [1, 5] },
    });
    const bad = RecurringInput.safeParse({
      title: 'Отчёт',
      directionId: 1,
      schedule: { kind: 'weekly', days: [] },
    });
    expect(bad.error?.issues[0]?.message).toBe('Выберите хотя бы один день недели');
  });
});

function setup(start: string) {
  let now = msk(start);
  const ctx = testContext({ now: () => now });
  const sent: { chatId: number; text: string }[] = [];
  ctx.telegram = {
    sendMessage: async (chatId, text) => {
      sent.push({ chatId, text });
      return {};
    },
  };
  return {
    ctx,
    sent,
    setNow: (s: string) => {
      now = msk(s);
    },
    run: () => runRecurring(ctx, WINDOW),
  };
}

const base = {
  title: 'Отчёт по продажам',
  description: 'WB и Ozon',
  directionId: 1,
  assigneeId: BOB,
  priority: 'normal' as const,
  schedule: { kind: 'weekly' as const, days: [1, 3] },
  createTime: '10:00',
  dueOffsetDays: 0,
  dueTime: '18:00',
  isActive: true,
};

describe('создание задач по расписанию', () => {
  it('в 10:00 в нужный день — одна задача со сроком и пометкой', async () => {
    const s = setup('2026-12-07T09:00:00'); // понедельник
    const r = createRecurring(s.ctx, alice, base);
    s.setNow('2026-12-07T09:59:00');
    expect(s.run().created).toEqual([]);
    s.setNow('2026-12-07T10:00:00');
    const first = s.run();
    s.setNow('2026-12-07T10:01:00');
    expect(s.run().created).toEqual([]);
    expect(first.created).toHaveLength(1);
    const task = getTaskDetails(s.ctx, first.created[0] ?? 0);
    expect(task.task).toMatchObject({
      title: 'Отчёт по продажам',
      description: 'WB и Ozon',
      assigneeId: BOB,
      creatorId: ALICE,
      status: 'new',
      dueDate: '2026-12-07',
      dueTime: '18:00',
      recurringId: r.id,
    });
    expect(task.events[0]).toMatchObject({ type: 'created', note: 'по расписанию' });
    await flushNotifications();
    // Объявление в «Задачнике» с упоминанием исполнителя.
    expect(s.sent.map((m) => m.text.split('\n')[0])).toEqual([
      `🔁 Задача по расписанию #${task.task.id}: Отчёт по продажам`,
    ]);

    s.setNow('2026-12-08T10:00:00'); // вторник — не по расписанию
    expect(s.run().created).toEqual([]);
    s.setNow('2026-12-09T10:30:00'); // среда
    expect(s.run().created).toHaveLength(1);
  });

  it('прошлая не закрыта — новая всё равно создаётся; срок через N дней', () => {
    const s = setup('2026-12-07T09:00:00');
    createRecurring(s.ctx, alice, { ...base, dueOffsetDays: 2, dueTime: null });
    s.setNow('2026-12-07T10:00:00');
    s.run();
    s.setNow('2026-12-09T10:00:00');
    s.run();
    const rows = s.ctx.db.select().from(tasks).all();
    expect(rows.map((t) => [t.dueDate, t.dueTime])).toEqual([
      ['2026-12-09', null],
      ['2026-12-11', null],
    ]);
  });

  it('образец создан после времени — сегодня не создаётся; пауза — не создаётся', () => {
    const s = setup('2026-12-07T10:05:00');
    const r = createRecurring(s.ctx, alice, base);
    expect(s.run().created).toEqual([]);
    updateRecurring(s.ctx, alice, r.id, { ...base, isActive: false });
    s.setNow('2026-12-09T10:00:00');
    expect(s.run().created).toEqual([]);
  });

  it('исполнитель отключён — ошибка один раз, без повторов', () => {
    const s = setup('2026-12-07T09:00:00');
    createRecurring(s.ctx, alice, base);
    s.ctx.db.update(members).set({ isActive: false }).where(eq(members.id, BOB)).run();
    s.setNow('2026-12-07T10:00:00');
    expect(s.run().failed).toEqual([
      {
        recurringId: 1,
        title: 'Отчёт по продажам',
        message: 'Исполнитель не найден или отключён',
      },
    ]);
    s.setNow('2026-12-07T10:01:00');
    expect(s.run().failed).toEqual([]);
  });

  it('автор отключён — задачу ставит владелец', () => {
    const s = setup('2026-12-07T09:00:00');
    createRecurring(s.ctx, alice, base);
    s.ctx.db.update(members).set({ isActive: false }).where(eq(members.id, ALICE)).run();
    s.setNow('2026-12-07T10:00:00');
    const id = s.run().created[0] ?? 0;
    expect(getTaskDetails(s.ctx, id).task.creatorId).toBe(owner.id);
  });
});

describe('права на регулярные задачи', () => {
  it('создают владелец и участники; меняют и удаляют автор и владелец', () => {
    const { ctx } = setup('2026-12-07T09:00:00');
    expect(() => createRecurring(ctx, viewer, base)).toThrow(
      'Наблюдатель не может создавать регулярные задачи',
    );
    const r = createRecurring(ctx, alice, base);
    expect(() => updateRecurring(ctx, bob, r.id, base)).toThrow(
      'Менять регулярную задачу может её автор или владелец',
    );
    expect(() => deleteRecurring(ctx, bob, r.id)).toThrow(
      'Удалить регулярную задачу может её автор или владелец',
    );
    updateRecurring(ctx, owner, r.id, { ...base, title: 'Новое' });
    expect(listRecurring(ctx).map((x) => x.title)).toEqual(['Новое']);
    deleteRecurring(ctx, alice, r.id);
    expect(listRecurring(ctx)).toEqual([]);
  });

  it('направление в архиве или наблюдатель исполнителем — ошибка', () => {
    const { ctx } = setup('2026-12-07T09:00:00');
    expect(() => createRecurring(ctx, alice, { ...base, directionId: 999 })).toThrow(
      'Такого направления нет',
    );
    expect(() => createRecurring(ctx, alice, { ...base, assigneeId: viewer.id })).toThrow(
      'Наблюдателю нельзя назначить задачу',
    );
  });
});
