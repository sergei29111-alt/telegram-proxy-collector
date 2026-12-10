import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { directions, sentLog, tasks } from '../db/schema.js';
import { defaultSettings } from '../db/seed.js';
import { flushNotifications } from '../services/notify.js';
import { createRecurring } from '../services/recurring.js';
import { changeStatus, createTask, updateTask } from '../services/tasks.js';
import { alice, BOB, testContext } from '../test-utils.js';
import { type JobDeps, runScheduled, slotsToRun } from './scheduler.js';

const settings = defaultSettings(-1001234567890);
// Время по Москве → момент в UTC.
const msk = (s: string) => new Date(`${s}+03:00`);
const jobs = (now: string, s = settings) =>
  slotsToRun(s, msk(now)).map((x) => `${x.job}:${x.date}`);

describe('расписание', () => {
  it('дайджест пн–пт в 09:30, окно досылки — 3 часа', () => {
    expect(jobs('2026-12-09T09:29:59')).toEqual([]); // среда
    expect(jobs('2026-12-09T09:30:00')).toEqual(['digest:2026-12-09']);
    expect(jobs('2026-12-09T12:29:59')).toEqual(['digest:2026-12-09', 'due:2026-12-09']);
    expect(jobs('2026-12-09T12:30:00')).toEqual(['due:2026-12-09']);
    expect(jobs('2026-12-12T09:45:00')).toEqual([]); // суббота
  });

  it('сводка — в пятницу в 18:00, «срок завтра» — каждый день в 10:00', () => {
    expect(jobs('2026-12-11T18:00:00')).toEqual(['evening:2026-12-11', 'weekly:2026-12-11']);
    expect(jobs('2026-12-10T18:00:00')).toEqual(['evening:2026-12-10']); // четверг
    expect(jobs('2026-12-13T10:00:00')).toEqual(['due:2026-12-13']); // воскресенье
  });

  it('вечерний список — пн–пт в 18:00, в выходные нет', () => {
    expect(jobs('2026-12-09T17:59:59')).toEqual([]);
    expect(jobs('2026-12-09T18:00:00')).toEqual(['evening:2026-12-09']);
    expect(jobs('2026-12-12T18:00:00')).toEqual([]); // суббота
  });

  it('окно через полночь: 23:00 вчера досылается в 00:30', () => {
    const late = { ...settings, digest_time: '23:00' };
    expect(jobs('2026-12-10T00:30:00', late)).toEqual(['digest:2026-12-09']);
  });
});

function setup(start: string) {
  let now = msk(start);
  const ctx = testContext({ now: () => now });
  const sent: { chatId: number; text: string }[] = [];
  let fail: ((n: number) => boolean) | null = null;
  ctx.telegram = {
    sendMessage: async (chatId, text) => {
      if (fail?.(sent.length)) throw new Error('network');
      sent.push({ chatId, text });
      return {};
    },
  };
  const errors: unknown[] = [];
  const deps: JobDeps = {
    ctx,
    backupDir: '',
    log: { info: () => {}, error: (obj: unknown) => errors.push(obj) } as never,
    notifyOwner: async () => {},
  };
  return {
    ctx,
    sent,
    errors,
    tick: () => runScheduled(deps),
    setNow: (s: string) => {
      now = msk(s);
    },
    failWhen: (fn: typeof fail) => {
      fail = fn;
    },
  };
}

const GROUP = -1001234567890;

describe('отправка по расписанию', () => {
  it('перезапуск в 09:45 отправляет пропущенный дайджест один раз', async () => {
    const s = setup('2026-12-09T09:45:00');
    await s.tick();
    await s.tick(); // следующая минута
    s.setNow('2026-12-09T09:46:00');
    await s.tick();
    expect(s.sent.filter((m) => m.chatId === GROUP)).toHaveLength(1);
    expect(s.sent[0]?.text).toBe('На сегодня сроков нет, просроченных нет');
    expect(
      s.ctx.db
        .select()
        .from(sentLog)
        .all()
        .map((r) => r.key),
    ).toEqual(['digest:2026-12-09']);
  });

  it('после окна в 3 часа пропущенный дайджест не отправляется', async () => {
    const s = setup('2026-12-09T12:31:00');
    await s.tick();
    expect(s.sent.filter((m) => m.chatId === GROUP)).toEqual([]);
  });

  it('Telegram недоступен — следующая минута пробует снова, без дублей', async () => {
    const s = setup('2026-12-09T09:30:00');
    s.failWhen(() => true);
    await s.tick();
    expect(s.sent).toEqual([]);
    expect(s.errors).toHaveLength(1);
    s.failWhen(null);
    s.setNow('2026-12-09T09:31:00');
    await s.tick();
    await s.tick();
    expect(s.sent).toHaveLength(1);
  });

  it('часть дайджеста ушла, а потом ошибка — повтора нет', async () => {
    const s = setup('2026-12-09T09:30:00');
    // 300 задач со сроком сегодня — дайджест из нескольких частей.
    for (let i = 0; i < 300; i++) {
      createTask(s.ctx, alice, {
        title: `Задача номер ${i} с длинным названием для проверки деления`,
        description: '',
        directionId: 1,
        assigneeId: null,
        dueDate: '2026-12-09',
        priority: 'normal',
      });
    }
    await flushNotifications();
    s.sent.length = 0;
    s.failWhen((n) => n >= 1);
    await s.tick();
    s.failWhen(null);
    s.setNow('2026-12-09T09:31:00');
    await s.tick();
    expect(s.sent).toHaveLength(1);
    expect(s.errors).toEqual([expect.objectContaining({ job: 'digest', partial: true })]);
  });

  it('«срок завтра» в 10:00 — один раз', async () => {
    const s = setup('2026-12-09T09:00:00');
    createTask(s.ctx, alice, {
      title: 'Отчёт',
      description: '',
      directionId: 1,
      assigneeId: BOB,
      dueDate: '2026-12-10',
      priority: 'normal',
    });
    await flushNotifications();
    s.sent.length = 0;
    s.setNow('2026-12-09T10:00:00');
    await s.tick();
    s.setNow('2026-12-09T10:01:00');
    await s.tick();
    const reminders = s.sent.filter((m) => m.text.startsWith('📅 Завтра срок'));
    expect(reminders).toEqual([
      {
        chatId: GROUP,
        text: `📅 Завтра срок, 10.12\n• <a href="https://t.me/team_board_bot?startapp=task_1">Отчёт</a> — <a href="tg://user?id=${BOB}">Борис</a>`,
      },
    ]);
  });

  it('просрочка: сообщение в «Задачник», как только прошло время срока, — один раз', async () => {
    const s = setup('2026-12-09T15:22:00');
    const t = createTask(s.ctx, alice, {
      title: 'Проверка уведомлений',
      description: '',
      directionId: 1,
      assigneeId: BOB,
      dueDate: '2026-12-09',
      dueTime: '15:30',
      priority: 'normal',
    });
    await flushNotifications();
    s.sent.length = 0;
    s.setNow('2026-12-09T15:29:59');
    await s.tick();
    expect(s.sent).toEqual([]);
    s.setNow('2026-12-09T15:30:00');
    await s.tick();
    s.setNow('2026-12-09T15:31:00');
    await s.tick();
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]?.chatId).toBe(GROUP);
    expect(s.sent[0]?.text).toMatch(
      /^⏰ Срок задачи прошёл\n• <a href=.+>Проверка уведомлений<\/a> — срок 15:30, /,
    );

    // Срок перенесли — новое время, новое оповещение.
    updateTask(s.ctx, alice, t.id, { expectedVersion: t.version, dueTime: '16:00' });
    s.setNow('2026-12-09T16:00:00');
    await s.tick();
    await flushNotifications();
    expect(s.sent.filter((m) => m.text.startsWith('⏰'))).toHaveLength(2);
  });

  it('просрочка: без оповещения у закрытых, без времени и созданных уже после срока', async () => {
    const s = setup('2026-12-09T15:00:00');
    const base = {
      description: '',
      directionId: 1,
      assigneeId: BOB,
      dueDate: '2026-12-09',
      priority: 'normal' as const,
    };
    const done = createTask(s.ctx, alice, { ...base, title: 'Закрыта', dueTime: '15:10' });
    changeStatus(s.ctx, alice, done.id, { status: 'done', expectedVersion: done.version });
    createTask(s.ctx, alice, { ...base, title: 'Без времени' });
    s.setNow('2026-12-09T15:20:00');
    createTask(s.ctx, alice, { ...base, title: 'Задним числом', dueTime: '15:10' });
    await flushNotifications();
    s.sent.length = 0;
    await s.tick();
    expect(s.sent).toEqual([]);
  });

  it('просрочка: Telegram недоступен — следующая минута пробует снова', async () => {
    const s = setup('2026-12-09T15:00:00');
    createTask(s.ctx, alice, {
      title: 'Отчёт',
      description: '',
      directionId: 1,
      assigneeId: null,
      dueDate: '2026-12-09',
      dueTime: '15:30',
      priority: 'normal',
    });
    await flushNotifications();
    s.sent.length = 0;
    s.setNow('2026-12-09T15:30:00');
    s.failWhen(() => true);
    await s.tick();
    expect(s.errors).toEqual([expect.objectContaining({ job: 'overdue' })]);
    s.failWhen(null);
    s.setNow('2026-12-09T15:31:00');
    await s.tick();
    await s.tick();
    expect(s.sent.map((m) => m.text)).toEqual([
      expect.stringMatching(
        /^⏰ Срок задачи прошёл\n.+ — срок 15:30, без исполнителя, не взята в работу$/,
      ),
    ]);
  });

  it('вечерний список в 18:00 — невзятые задачи, один раз', async () => {
    const s = setup('2026-12-09T12:00:00');
    const base = {
      description: '',
      directionId: 1,
      assigneeId: BOB,
      dueDate: null,
      priority: 'normal' as const,
    };
    createTask(s.ctx, alice, { ...base, title: 'Новая' });
    const taken = createTask(s.ctx, alice, { ...base, title: 'В работе' });
    changeStatus(s.ctx, alice, taken.id, { status: 'in_progress', expectedVersion: taken.version });
    await flushNotifications();
    s.sent.length = 0;
    s.setNow('2026-12-09T18:00:00');
    await s.tick();
    s.setNow('2026-12-09T18:01:00');
    await s.tick();
    expect(s.sent.filter((m) => m.chatId === GROUP).map((m) => m.text)).toEqual([
      expect.stringMatching(
        /^Не взяты в работу на конец дня, 09\.12\n\nБорис\n• <a href=.+>Новая<\/a>\n\nНе взято в работу: 1$/,
      ),
    ]);
  });

  it('регулярная задача: создаётся по расписанию, ошибка — владельцу один раз', async () => {
    const s = setup('2026-12-07T09:00:00'); // понедельник
    const owner: string[] = [];
    const deps: JobDeps = {
      ctx: s.ctx,
      backupDir: '',
      log: { info: () => {}, error: () => {} } as never,
      notifyOwner: async (text) => owner.push(text),
    };
    const input = {
      title: 'Отчёт',
      description: '',
      directionId: 1,
      assigneeId: BOB,
      priority: 'normal' as const,
      schedule: { kind: 'daily' as const },
      createTime: '10:00',
      dueOffsetDays: 0,
      dueTime: null,
      isActive: true,
    };
    createRecurring(s.ctx, alice, input);
    createRecurring(s.ctx, alice, { ...input, title: 'Сломанная', directionId: 2 });
    s.ctx.db.update(directions).set({ archivedAt: 'x' }).where(eq(directions.id, 2)).run();
    s.setNow('2026-12-07T10:00:00');
    await runScheduled(deps);
    s.setNow('2026-12-07T10:01:00');
    await runScheduled(deps);
    expect(
      s.ctx.db
        .select()
        .from(tasks)
        .all()
        .map((t) => t.title),
    ).toEqual(['Отчёт']);
    expect(owner).toEqual(['⚠️ Регулярная задача «Сломанная» не создана: Направление в архиве']);
  });
});
