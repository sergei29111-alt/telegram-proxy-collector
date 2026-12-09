import { describe, expect, it } from 'vitest';
import { sentLog } from '../db/schema.js';
import { defaultSettings } from '../db/seed.js';
import { createTask } from '../services/tasks.js';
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
    expect(jobs('2026-12-11T18:00:00')).toEqual(['weekly:2026-12-11']);
    expect(jobs('2026-12-10T18:00:00')).toEqual([]); // четверг
    expect(jobs('2026-12-13T10:00:00')).toEqual(['due:2026-12-13']); // воскресенье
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
    s.sent.length = 0;
    s.setNow('2026-12-09T10:00:00');
    await s.tick();
    s.setNow('2026-12-09T10:01:00');
    await s.tick();
    const reminders = s.sent.filter((m) => m.text.startsWith('Завтра срок'));
    expect(reminders).toEqual([
      { chatId: BOB, text: 'Завтра срок задачи #1: Отчёт\nИнфографика · до 10.12' },
    ]);
  });
});
