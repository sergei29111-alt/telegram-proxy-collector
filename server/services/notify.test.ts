import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { AppContext } from '../context.js';
import { members, sentLog, tasks } from '../db/schema.js';
import { ALICE, alice, BOB, bob, OWNER, owner, testContext } from '../test-utils.js';
import { flushNotifications, sendDueReminders } from './notify.js';
import {
  addComment,
  blockTask,
  changeStatus,
  clearSolution,
  createTask,
  deleteTask,
  getTaskDetails,
  pinComment,
  unblockTask,
  updateTask,
} from './tasks.js';

interface Sent {
  chatId: number;
  text: string;
  other?: Record<string, unknown>;
}

// 12:00 по Москве, среда.
const NOON = new Date('2026-12-09T09:00:00Z');

function setup(now = NOON) {
  let clock = now;
  const ctx = testContext({ now: () => clock });
  ctx.config = { ...ctx.config, PUBLIC_URL: 'https://board.example.ru' };
  const sent: Sent[] = [];
  let fail: ((chatId: number) => unknown) | null = null;
  ctx.telegram = {
    sendMessage: async (chatId, text, other) => {
      const err = fail?.(chatId);
      if (err) throw err;
      sent.push({ chatId, text, other: other as Record<string, unknown> });
      return {};
    },
  };
  return {
    ctx,
    sent,
    failWith: (fn: typeof fail) => {
      fail = fn;
    },
    setNow: (d: Date) => {
      clock = d;
    },
  };
}

const input = {
  title: 'Инфографика для 3 новых SKU',
  description: '',
  directionId: 1,
  assigneeId: null as number | null,
  dueDate: '2026-12-15',
  priority: 'normal' as const,
};

const member = (ctx: AppContext, id: number) =>
  ctx.db.select().from(members).where(eq(members.id, id)).get();

describe('личные уведомления', () => {
  it('назначение даёт одно сообщение новому исполнителю с кнопкой на карточку', async () => {
    const { ctx, sent } = setup();
    createTask(ctx, alice, { ...input, assigneeId: BOB, priority: 'urgent' });
    await flushNotifications();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.chatId).toBe(BOB);
    expect(sent[0]?.text).toMatchInlineSnapshot(`
      "Вам назначена задача #1: Инфографика для 3 новых SKU
      Инфографика · до 15.12 · срочно
      От: Алиса"
    `);
    expect(sent[0]?.other).toEqual({
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Открыть', web_app: { url: 'https://board.example.ru/?task=1' } }],
        ],
      },
    });
  });

  it('назначил себя сам — уведомление тоже приходит; «Взять в работу» — постановщику', async () => {
    const { ctx, sent } = setup();
    createTask(ctx, bob, { ...input, assigneeId: BOB });
    const t = createTask(ctx, alice, input);
    changeStatus(ctx, bob, t.id, { status: 'in_progress' });
    const u = createTask(ctx, alice, input);
    updateTask(ctx, alice, u.id, { expectedVersion: 1, assigneeId: ALICE });
    await flushNotifications();
    expect(sent.map((s) => [s.chatId, s.text])).toEqual([
      [BOB, expect.stringMatching(/^Вам назначена задача #1:[\s\S]+\nОт: Борис$/)],
      [ALICE, 'Задачу #2 взяли в работу: Инфографика для 3 новых SKU\nОт: Борис'],
      [ALICE, expect.stringMatching(/^Вам назначена задача #3:[\s\S]+\nОт: Алиса$/)],
    ]);
  });

  it('смена исполнителя — новому назначение, прежнему правка; без изменений — ничего', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    sent.length = 0;
    const u = updateTask(ctx, alice, t.id, { expectedVersion: 1, assigneeId: OWNER });
    updateTask(ctx, alice, t.id, { expectedVersion: u.version, assigneeId: OWNER });
    updateTask(ctx, alice, t.id, { expectedVersion: u.version, title: 'Новое название' });
    await flushNotifications();
    expect(sent.map((s) => [s.chatId, s.text])).toEqual([
      [OWNER, expect.stringMatching(/^Вам назначена задача #1/)],
      [
        BOB,
        'Задачу #1 изменили: Инфографика для 3 новых SKU\nИсполнитель: Борис → Владелец\nОт: Алиса',
      ],
      [
        OWNER,
        'Задачу #1 изменили: Новое название\nНазвание: «Инфографика для 3 новых SKU» → «Новое название»\nОт: Алиса',
      ],
    ]);
  });

  it('на проверку — постановщику, с причиной возврата — исполнителю', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, { ...input, assigneeId: BOB });
    changeStatus(ctx, bob, t.id, { status: 'in_progress' });
    changeStatus(ctx, bob, t.id, { status: 'review' });
    changeStatus(ctx, alice, t.id, { status: 'in_progress', note: 'Нет фото упаковки' });
    await flushNotifications();
    expect(sent.map((s) => [s.chatId, s.text])).toEqual([
      [BOB, expect.stringMatching(/^Вам назначена/)],
      [ALICE, 'Задачу #1 взяли в работу: Инфографика для 3 новых SKU\nОт: Борис'],
      [
        ALICE,
        'Задача #1 ждёт проверки: Инфографика для 3 новых SKU\nИнфографика · Борис · до 15.12\nОт: Борис',
      ],
      [
        BOB,
        'Задачу #1 вернули с проверки: Инфографика для 3 новых SKU\nПричина: Нет фото упаковки\nОт: Алиса',
      ],
    ]);
  });

  it('постановщик сам отправил на проверку — никому', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, input);
    changeStatus(ctx, alice, t.id, { status: 'review' });
    await flushNotifications();
    expect(sent).toEqual([]);
  });

  it('постановщик отключён — на проверку уведомляются владельцы', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, input);
    ctx.db.update(members).set({ isActive: false }).where(eq(members.id, ALICE)).run();
    changeStatus(ctx, bob, t.id, { status: 'review' });
    await flushNotifications();
    expect(sent.map((s) => s.chatId)).toEqual([OWNER]);
  });

  it('выключенный в настройках тип не приходит', async () => {
    const { ctx, sent } = setup();
    ctx.db.update(members).set({ notifyAssigned: false }).where(eq(members.id, BOB)).run();
    createTask(ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    expect(sent).toEqual([]);
  });

  it('в тихие часы — без звука', async () => {
    const { ctx, sent } = setup(new Date('2026-12-09T19:30:00Z')); // 22:30 по Москве
    createTask(ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    expect(sent[0]?.other).toMatchObject({ disable_notification: true });

    const day = setup(new Date('2026-12-09T06:00:00Z')); // 09:00 — тихие часы закончились
    createTask(day.ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    expect(day.sent[0]?.other).not.toHaveProperty('disable_notification');
  });

  it('403 выключает can_dm, удачная отправка включает', async () => {
    const { ctx, failWith } = setup();
    failWith(() => ({ error_code: 403, description: 'Forbidden: bot was blocked by the user' }));
    createTask(ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    expect(member(ctx, BOB)?.canDm).toBe(false);

    failWith(null);
    createTask(ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    expect(member(ctx, BOB)?.canDm).toBe(true);
  });
});

describe('остальные события задачи (решение владельца 10.12)', () => {
  /** Алиса поставила задачу Борису; первое уведомление о назначении уже стёрто. */
  async function assigned() {
    const s = setup();
    const t = createTask(s.ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    s.sent.length = 0;
    return { ...s, t };
  }
  const texts = (sent: Sent[]) => sent.map((x) => [x.chatId, x.text]);

  it('комментарий — постановщику и исполнителю, кроме автора', async () => {
    const { ctx, sent, t } = await assigned();
    addComment(ctx, bob, t.id, 'Черновик в папке');
    addComment(ctx, owner, t.id, 'Посмотрел');
    await flushNotifications();
    expect(texts(sent)).toEqual([
      [ALICE, 'Комментарий к задаче #1: Инфографика для 3 новых SKU\nБорис: Черновик в папке'],
      [ALICE, 'Комментарий к задаче #1: Инфографика для 3 новых SKU\nВладелец: Посмотрел'],
      [BOB, 'Комментарий к задаче #1: Инфографика для 3 новых SKU\nВладелец: Посмотрел'],
    ]);
  });

  it('правка — одно сообщение со всеми изменениями', async () => {
    const { ctx, sent, t } = await assigned();
    updateTask(ctx, alice, t.id, {
      expectedVersion: t.version,
      dueDate: '2026-12-16',
      dueTime: '15:00',
      priority: 'urgent',
      description: 'Три варианта',
      directionId: 2,
    });
    await flushNotifications();
    expect(texts(sent)).toEqual([
      [
        BOB,
        [
          'Задачу #1 изменили: Инфографика для 3 новых SKU',
          'Описание обновлено',
          'Направление: Инфографика → SEO карточек',
          'Срок: 15.12 → 16.12 15:00',
          'Стала срочной',
          'От: Алиса',
        ].join('\n'),
      ],
    ]);
  });

  it('статусы: взяли в работу, закрыли, снова открыли; блокировка с причиной', async () => {
    const { ctx, sent, t } = await assigned();
    let v = changeStatus(ctx, bob, t.id, { status: 'in_progress' }).version;
    v = blockTask(ctx, bob, t.id, 'Ждём фото', v).version;
    v = unblockTask(ctx, alice, t.id).version;
    v = changeStatus(ctx, alice, t.id, { status: 'done', expectedVersion: v }).version;
    changeStatus(ctx, alice, t.id, { status: 'in_progress', expectedVersion: v });
    await flushNotifications();
    expect(texts(sent)).toEqual([
      [ALICE, 'Задачу #1 взяли в работу: Инфографика для 3 новых SKU\nОт: Борис'],
      [
        ALICE,
        'Задачу #1 заблокировали: Инфографика для 3 новых SKU\nПричина: Ждём фото\nОт: Борис',
      ],
      [BOB, 'С задачи #1 сняли блокировку: Инфографика для 3 новых SKU\nОт: Алиса'],
      [BOB, 'Задачу #1 закрыли: Инфографика для 3 новых SKU\nОт: Алиса'],
      [
        BOB,
        'Задачу #1 снова открыли: Инфографика для 3 новых SKU\nСтатус: Готово → В работе\nОт: Алиса',
      ],
    ]);
  });

  it('«Выполнено» от исполнителя — одно сообщение постановщику, с текстом решения', async () => {
    const { ctx, sent, t } = await assigned();
    addComment(ctx, bob, t.id, 'Файлы в папке «Обложки»');
    const comment = getTaskDetails(ctx, t.id).events.find((e) => e.type === 'comment');
    pinComment(ctx, bob, t.id, comment?.id ?? 0, 'done');
    await flushNotifications();
    expect(texts(sent).slice(1)).toEqual([
      [
        ALICE,
        [
          'Задача #1 ждёт проверки: Инфографика для 3 новых SKU',
          'Инфографика · Борис · до 15.12',
          '📌 Выполнено: Файлы в папке «Обложки»',
          'От: Борис',
        ].join('\n'),
      ],
    ]);
  });

  it('решение закрепили и открепили; задачу удалили', async () => {
    const { ctx, sent, t } = await assigned();
    addComment(ctx, alice, t.id, 'Берём вариант 2');
    const comment = getTaskDetails(ctx, t.id).events.find((e) => e.type === 'comment');
    pinComment(ctx, alice, t.id, comment?.id ?? 0, 'solution');
    clearSolution(ctx, alice, t.id);
    deleteTask(ctx, alice, t.id);
    await flushNotifications();
    expect(texts(sent).slice(1)).toEqual([
      [BOB, '📌 Решение в задаче #1: Инфографика для 3 новых SKU\nБерём вариант 2\nОт: Алиса'],
      [BOB, '«Решение» откреплено в задаче #1: Инфографика для 3 новых SKU\nОт: Алиса'],
      [BOB, 'Задачу #1 удалили: Инфографика для 3 новых SKU\nОт: Алиса'],
    ]);
  });

  it('выключенные «Комментарии и решения» не приходят', async () => {
    const { ctx, sent, t } = await assigned();
    ctx.db.update(members).set({ notifyComments: false }).where(eq(members.id, ALICE)).run();
    addComment(ctx, bob, t.id, 'Готово');
    await flushNotifications();
    expect(sent).toEqual([]);
  });

  it('закрыли задачу из сообщения в группе — ответ на это сообщение в его топике', async () => {
    const { ctx, sent, t } = await assigned();
    const GROUP = -1001234567890;
    ctx.db
      .update(tasks)
      .set({ srcChatId: GROUP, srcThreadId: 12, srcMessageId: 10 })
      .where(eq(tasks.id, t.id))
      .run();
    changeStatus(ctx, alice, t.id, { status: 'done' });
    await flushNotifications();
    expect(sent.find((x) => x.chatId === GROUP)).toEqual({
      chatId: GROUP,
      text: '✅ Задача #1 закрыта: Инфографика для 3 новых SKU',
      other: {
        reply_parameters: { message_id: 10, allow_sending_without_reply: true },
        message_thread_id: 12,
      },
    });

    // General (топик 1) — без message_thread_id.
    const u = createTask(ctx, alice, input);
    ctx.db
      .update(tasks)
      .set({ srcChatId: GROUP, srcThreadId: 1, srcMessageId: 20 })
      .where(eq(tasks.id, u.id))
      .run();
    changeStatus(ctx, alice, u.id, { status: 'done' });
    await flushNotifications();
    expect(sent.filter((x) => x.chatId === GROUP).at(-1)?.other).toEqual({
      reply_parameters: { message_id: 20, allow_sending_without_reply: true },
    });
  });
});

describe('«срок завтра»', () => {
  it('исполнителю один раз; повторный запуск в тот же день — ноль новых', async () => {
    const { ctx, sent } = setup();
    const tomorrow = { ...input, dueDate: '2026-12-10' };
    createTask(ctx, alice, { ...tomorrow, assigneeId: BOB });
    createTask(ctx, alice, { ...tomorrow, title: 'Без исполнителя' });
    const done = createTask(ctx, owner, { ...tomorrow, assigneeId: OWNER });
    changeStatus(ctx, owner, done.id, { status: 'done' });
    const removed = createTask(ctx, alice, { ...tomorrow, assigneeId: BOB });
    deleteTask(ctx, alice, removed.id);
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: '2026-12-11' });
    await flushNotifications();
    sent.length = 0;

    expect(await sendDueReminders(ctx)).toEqual({ sent: 1, failed: 0 });
    expect(sent.map((s) => [s.chatId, s.text])).toEqual([
      [BOB, 'Завтра срок задачи #1: Инфографика для 3 новых SKU\nИнфографика · до 10.12'],
    ]);
    expect(await sendDueReminders(ctx)).toEqual({ sent: 0, failed: 0 });
    expect(sent).toHaveLength(1);
  });

  it('выключено в настройках — не приходит', async () => {
    const { ctx, sent } = setup();
    ctx.db.update(members).set({ notifyDue: false }).where(eq(members.id, BOB)).run();
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: '2026-12-10' });
    await flushNotifications();
    sent.length = 0;
    expect(await sendDueReminders(ctx)).toEqual({ sent: 0, failed: 0 });
    expect(sent).toEqual([]);
  });

  it('сетевая ошибка — следующий запуск пробует снова', async () => {
    const { ctx, sent, failWith } = setup();
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: '2026-12-10' });
    await flushNotifications();
    sent.length = 0;
    failWith(() => new Error('network'));
    expect(await sendDueReminders(ctx)).toEqual({ sent: 0, failed: 1 });
    expect(ctx.db.select().from(sentLog).all()).toEqual([]);
    failWith(null);
    expect(await sendDueReminders(ctx)).toEqual({ sent: 1, failed: 0 });
  });
});
