import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { tasks } from '../db/schema.js';
import { flushNotifications } from '../services/notify.js';
import { changeStatus, createTask, getTaskDetails } from '../services/tasks.js';
import { ALICE, alice, BOB, bob, OWNER } from '../test-utils.js';
import { GROUP, testBot } from './test-bot.js';

// 10:00 по Москве, понедельник.
const NOW = new Date('2026-12-14T07:00:00Z');
const DIGEST_TOPIC = 646;
const AT = NOW.getTime();

const input = {
  title: 'Инфографика для SKU',
  description: '',
  directionId: 1,
  assigneeId: BOB,
  dueDate: '2026-12-15',
  dueTime: null,
  priority: 'normal' as const,
};

/** Алиса ставит задачу Борису на доске. */
async function setup() {
  const t = testBot({ now: () => NOW });
  createTask(t.ctx, alice, input);
  await flushNotifications();
  t.calls.length = 0;
  return t;
}

const task = (t: Awaited<ReturnType<typeof setup>>) => getTaskDetails(t.ctx, 1).task;
const ALISA = `<a href="tg://user?id=${ALICE}">Алиса</a>`;
const BORIS = `<a href="tg://user?id=${BOB}">Борис</a>`;
const open = [{ text: 'Открыть', url: 'https://t.me/team_board_bot?startapp=task_1' }];

describe('#перенос и кнопки решения', () => {
  it('#перенос с номером задачи: просьба в «Задачник» с кнопками для постановщика', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#перенос #1 20.12 15:00 поставщик задерживает фото', {
        from: BOB,
        topic: 12,
      }),
    );
    await flushNotifications();
    expect(task(t).dueRequest).toMatchObject({ date: '2026-12-20', time: '15:00', byId: BOB });
    const request = t.sent().find((c) => c.payload.message_thread_id === DIGEST_TOPIC);
    expect(request?.payload).toMatchObject({
      chat_id: GROUP,
      text: [
        '⏳ Просьба перенести срок — задача #1: Инфографика для SKU',
        'Срок: 15.12 → 20.12 15:00',
        'Причина: поставщик задерживает фото',
        'От: Борис',
        ALISA,
      ].join('\n'),
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Одобрить', callback_data: `due:ok:1:${AT}` },
            { text: '❌ Отклонить', callback_data: `due:no:1:${AT}` },
          ],
          open,
        ],
      },
    });
    // В другом топике — короткий ответ на сообщение.
    const reply = t.sent().find((c) => c.payload.message_thread_id !== DIGEST_TOPIC);
    expect(reply?.payload.text).toBe(
      '⏳ Просьба перенести срок задачи #1 на 20.12 15:00 отправлена постановщику',
    );
  });

  it('кнопка «Одобрить»: исполнителю нельзя, постановщику можно; сообщение закрывается итогом', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#перенос #1 20.12 жду фото', { from: BOB, topic: DIGEST_TOPIC }),
    );
    await flushNotifications();
    expect(t.sent().at(-1)?.payload.text).toContain('Срок: 15.12 → 20.12');
    // Сообщение с кнопками запомнено в задаче.
    const messageId =
      t.ctx.db.select({ id: tasks.dueReqMessageId }).from(tasks).where(eq(tasks.id, 1)).get()?.id ??
      undefined;
    expect(messageId).toBe(1001);
    t.calls.length = 0;

    await t.bot.handleUpdate(t.callback(`due:ok:1:${AT}`, { from: BOB, messageId }));
    expect(t.sent('answerCallbackQuery')[0]?.payload).toMatchObject({
      text: 'Решить перенос может постановщик или владелец',
    });
    expect(task(t).dueDate).toBe('2026-12-15');

    await t.bot.handleUpdate(t.callback(`due:ok:1:${AT}`, { from: ALICE, messageId }));
    await flushNotifications();
    expect(task(t)).toMatchObject({ dueDate: '2026-12-20', dueRequest: null });
    expect(t.sent('answerCallbackQuery')[1]?.payload).toMatchObject({ text: 'Перенос одобрен' });
    expect(t.sent('editMessageText')[0]?.payload).toMatchObject({
      chat_id: GROUP,
      message_id: messageId,
      text: [
        '⏳ Просьба перенести срок — задача #1: Инфографика для SKU',
        'Срок: 15.12 → 20.12',
        'Причина: жду фото',
        'От: Борис',
        '',
        '✅ Одобрил(а): Алиса',
      ].join('\n'),
      reply_markup: { inline_keyboard: [open] },
    });
    expect(t.sent()[0]?.payload).toMatchObject({
      message_thread_id: DIGEST_TOPIC,
      text: [
        '✅ Перенос срока одобрен — задача #1: Инфографика для SKU',
        'Срок: 15.12 → 20.12',
        'От: Алиса',
        BORIS,
      ].join('\n'),
      reply_parameters: { message_id: messageId },
    });

    // Повторное нажатие — просьбы уже нет.
    await t.bot.handleUpdate(t.callback(`due:no:1:${AT}`, { from: OWNER, messageId }));
    expect(t.sent('answerCallbackQuery')[2]?.payload).toMatchObject({
      text: 'Эта просьба уже неактуальна',
    });
  });

  it('«Отклонить» от владельца; закрытие задачи убирает кнопки', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#перенос #1 послезавтра не успеваю', { from: BOB, topic: DIGEST_TOPIC }),
    );
    await flushNotifications();
    expect(task(t).dueRequest).toMatchObject({ date: '2026-12-16', reason: 'не успеваю' });
    t.calls.length = 0;
    await t.bot.handleUpdate(t.callback(`due:no:1:${AT}`, { from: OWNER }));
    await flushNotifications();
    expect(task(t)).toMatchObject({ dueDate: '2026-12-15', dueRequest: null });
    expect(t.sent()[0]?.payload.text).toBe(
      [
        '❌ Перенос срока отклонён — задача #1: Инфографика для SKU',
        'Срок остаётся: 15.12',
        'От: Владелец',
        BORIS,
      ].join('\n'),
    );
  });

  it('подсказка без даты или причины', async () => {
    const t = await setup();
    await t.bot.handleUpdate(t.groupMessage('#перенос #1 20.12', { from: BOB, topic: 12 }));
    expect(t.sent()[0]?.payload.text).toMatch(/#перенос 20\.12 причина/);
    expect(task(t).dueRequest).toBeNull();
  });

  it('закрытие задачи: время в работе в сообщении', async () => {
    let now = NOW;
    const t = testBot({ now: () => now });
    createTask(t.ctx, alice, input);
    changeStatus(t.ctx, bob, 1, { status: 'in_progress' });
    now = new Date(NOW.getTime() + (26 * 60 + 5) * 60_000);
    changeStatus(t.ctx, bob, 1, { status: 'review' });
    now = new Date(now.getTime() + 3 * 3_600_000);
    changeStatus(t.ctx, alice, 1, { status: 'done' });
    await flushNotifications();
    expect(t.sent().at(-1)?.payload.text).toBe(
      ['Задачу #1 закрыли: Инфографика для SKU', '⏱ В работе: 1 д 2 ч', 'От: Алиса', BORIS].join(
        '\n',
      ),
    );
  });
});
