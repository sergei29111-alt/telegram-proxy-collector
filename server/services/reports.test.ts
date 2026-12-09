import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { tasks } from '../db/schema.js';
import { alice, BOB, testContext } from '../test-utils.js';
import { flushNotifications } from './notify.js';
import {
  buildWeekly,
  PartialSendError,
  sendDigest,
  sendEvening,
  sendOverdueAlerts,
  sendToTopic,
  sendWeekly,
} from './reports.js';
import { createTask } from './tasks.js';

// Пятница, 11.12, 18:00 по Москве.
const FRIDAY_18 = new Date('2026-12-11T15:00:00Z');

function setup(now = FRIDAY_18) {
  const ctx = testContext({ now: () => now });
  const sent: { chatId: number; text: string; other: Record<string, unknown> }[] = [];
  let failAfter = Number.POSITIVE_INFINITY;
  ctx.telegram = {
    sendMessage: async (chatId, text, other) => {
      if (sent.length >= failAfter) throw new Error('network');
      sent.push({ chatId, text, other: other as Record<string, unknown> });
      return {};
    },
  };
  return {
    ctx,
    sent,
    failAfter: (n: number) => {
      failAfter = n;
    },
  };
}

const input = {
  title: 'Задача',
  description: '',
  directionId: 1,
  assigneeId: null,
  dueDate: null,
  priority: 'normal' as const,
};

function doneAt(ctx: ReturnType<typeof setup>['ctx'], title: string, at: string) {
  const t = createTask(ctx, alice, { ...input, title });
  ctx.db.update(tasks).set({ status: 'done', doneAt: at }).where(eq(tasks.id, t.id)).run();
}

describe('недельная сводка из базы', () => {
  it('неделя — с понедельника 00:00 по Москве до момента отправки', () => {
    const { ctx } = setup();
    doneAt(ctx, 'В воскресенье 23:59', '2026-12-06T20:59:59.000Z');
    doneAt(ctx, 'В понедельник 00:00', '2026-12-06T21:00:00.000Z');
    doneAt(ctx, 'Сегодня', '2026-12-11T14:00:00.000Z');
    const text = buildWeekly(ctx)[0] ?? '';
    expect(text.split('\n').slice(0, 2)).toEqual([
      'Итоги недели 07.12–11.12',
      'Сделано: 2 · Просрочено: 0 · Переносится: 0',
    ]);
  });
});

describe('отправка в топики', () => {
  it('дайджест — в «Задачник» (646), HTML, кнопка «Открыть доску»', async () => {
    const { ctx, sent } = setup();
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: '2026-12-11' });
    await flushNotifications();
    sent.length = 0;
    expect(await sendDigest(ctx)).toBe(1);
    expect(sent[0]).toMatchObject({
      chatId: -1001234567890,
      other: {
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        message_thread_id: 646,
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Открыть доску', url: 'https://t.me/team_board_bot?startapp' }],
          ],
        },
      },
    });
    expect(sent[0]?.text).toMatch(/^Задачи на пятницу, 11\.12\n\nБорис\n• <a href=/);
  });

  it('сводка — в «Отчёты» (186), без кнопки', async () => {
    const { ctx, sent } = setup();
    expect(await sendWeekly(ctx)).toBe(1);
    expect(sent[0]?.other).toEqual({
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      message_thread_id: 186,
    });
  });

  it('General — без message_thread_id; кнопка только у последней части', async () => {
    const { ctx, sent } = setup();
    await sendToTopic(ctx, 1, ['один', 'два'], true);
    expect(sent[0]?.other).toEqual({
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    });
    expect(sent[1]?.other).toHaveProperty('reply_markup');
    expect(sent[1]?.other).not.toHaveProperty('message_thread_id');
  });

  it('ошибка после первой части сообщает, сколько ушло', async () => {
    const { ctx, failAfter } = setup();
    failAfter(1);
    const err = await sendToTopic(ctx, 646, ['один', 'два'], true).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PartialSendError);
    expect((err as PartialSendError).sentParts).toBe(1);
  });
});

describe('просрочка и вечерний список', () => {
  it('просрочка — в «Задачник»; в тихие часы без звука', async () => {
    const { ctx, sent } = setup(new Date('2026-12-09T18:00:00Z')); // 21:00 МСК
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: '2026-12-09', dueTime: '21:00' });
    await flushNotifications();
    sent.length = 0;
    expect(await sendOverdueAlerts(ctx, 3 * 3600_000)).toBe(1);
    expect(await sendOverdueAlerts(ctx, 3 * 3600_000)).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.other).toMatchObject({ message_thread_id: 646, disable_notification: true });
  });

  it('вечерний список — в «Задачник» с кнопкой доски', async () => {
    const { ctx, sent } = setup();
    expect(await sendEvening(ctx)).toBe(1);
    expect(sent[0]).toMatchObject({
      text: 'Все задачи взяты в работу',
      other: {
        message_thread_id: 646,
        reply_markup: { inline_keyboard: [[{ text: 'Открыть доску' }]] },
      },
    });
  });
});
