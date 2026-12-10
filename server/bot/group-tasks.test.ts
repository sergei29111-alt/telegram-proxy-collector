import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { directions, members, tasks } from '../db/schema.js';
import { SEED_DIRECTIONS } from '../db/seed.js';
import { flushNotifications } from '../services/notify.js';
import { getTaskDetails } from '../services/tasks.js';
import { ALICE, BOB, OWNER, VIEWER } from '../test-utils.js';
import { triggerLength } from './group-tasks.js';
import { GROUP, testBot } from './test-bot.js';

// 2026-12-09, среда, 12:00 по Москве.
const NOW = new Date('2026-12-09T09:00:00Z');

function setup() {
  const t = testBot({ now: () => NOW });
  t.ctx.db.update(members).set({ username: 'bob' }).where(eq(members.id, BOB)).run();
  return t;
}

const allTasks = (t: ReturnType<typeof setup>) => t.ctx.db.select().from(tasks).all();
const dirName = (t: ReturnType<typeof setup>, id: number) =>
  t.ctx.db.select().from(directions).where(eq(directions.id, id)).get()?.name;

type Markup = { inline_keyboard: { text: string; url?: string; callback_data?: string }[][] };
const buttons = (payload: Record<string, unknown>) =>
  (payload.reply_markup as Markup).inline_keyboard.map((row) => row.map((b) => b.text));

afterEach(() => {
  vi.useRealTimers();
});

describe('триггеры', () => {
  it('/task, /task@бот, /задача, #задача — без учёта регистра', () => {
    const bot = 'team_board_bot';
    expect(triggerLength('/task фото', bot)).toBe(5);
    expect(triggerLength('/task@Team_Board_Bot фото', bot)).toBe(20);
    expect(triggerLength('/Задача фото', bot)).toBe(7);
    expect(triggerLength('#ЗАДАЧА фото', bot)).toBe(7);
    expect(triggerLength('#задача', bot)).toBe(7);
  });
  it('чужой бот, похожие слова и триггер не в начале — не триггеры', () => {
    const bot = 'team_board_bot';
    expect(triggerLength('/task@other_bot фото', bot)).toBeNull();
    expect(triggerLength('/tasks', bot)).toBeNull();
    expect(triggerLength('#задачами займёмся', bot)).toBeNull();
    expect(triggerLength('новая #задача', bot)).toBeNull();
  });
});

describe('задача из сообщения', () => {
  it('в топике направления: исполнитель, срок, срочность, ответ в тот же топик', async () => {
    const t = setup();
    await t.bot.handleUpdate(
      t.groupMessage('/task @bob инфографика для 3 новых SKU до 15.12 срочно', { topic: 12 }),
    );
    const [task] = allTasks(t);
    expect(task).toMatchObject({
      title: 'Инфографика для 3 новых SKU',
      assigneeId: BOB,
      creatorId: ALICE,
      dueDate: '2026-12-15',
      priority: 'urgent',
      srcChatId: GROUP,
      srcThreadId: 12,
      srcMessageId: 10,
    });
    expect(dirName(t, task?.directionId ?? 0)).toBe('Инфографика');

    await flushNotifications();
    // Ответ в том же топике и объявление в «Задачнике» с упоминанием Бориса; в личку — ничего.
    expect(t.sent().map((c) => [c.payload.chat_id, c.payload.message_thread_id])).toEqual([
      [GROUP, 12],
      [GROUP, 646],
    ]);
    expect(t.sent()[1]?.payload.text).toMatch(/^🆕 Новая задача #1[\s\S]+\nИсполнитель: /);
    const reply = t.sent()[0];
    expect(reply?.payload).toMatchObject({
      chat_id: GROUP,
      message_thread_id: 12,
      reply_parameters: { message_id: 10, allow_sending_without_reply: true },
    });
    expect(reply?.payload.text).toMatchInlineSnapshot(`
      "Задача #1 создана: Инфографика для 3 новых SKU
      Инфографика · Борис · до 15.12 · срочно"
    `);
    expect(reply?.payload.reply_markup).toEqual({
      inline_keyboard: [
        [
          { text: 'Открыть', url: 'https://t.me/team_board_bot?startapp=task_1' },
          { text: 'Отменить', callback_data: 'cancel:1' },
        ],
      ],
    });
  });

  it('каждый топик из таблицы попадает в своё направление', async () => {
    const t = setup();
    for (const d of SEED_DIRECTIONS.filter((x) => x.topicId !== 1)) {
      await t.bot.handleUpdate(t.groupMessage(`#задача ${d.name}`, { topic: d.topicId }));
    }
    for (const task of allTasks(t)) {
      expect(dirName(t, task.directionId)).toBe(task.title);
    }
    expect(allTasks(t)).toHaveLength(SEED_DIRECTIONS.length - 1);
  });

  it('в General — «Прочее» с кнопками направлений и без message_thread_id', async () => {
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('#задача проверить цены'));
    const [task] = allTasks(t);
    expect(dirName(t, task?.directionId ?? 0)).toBe('Прочее');
    expect(task?.srcThreadId).toBe(1);
    const [reply] = t.sent();
    expect(reply?.payload).not.toHaveProperty('message_thread_id');
    expect(buttons(reply?.payload ?? {})).toEqual([
      ['Открыть', 'Отменить'],
      ['Инфографика', 'SEO', 'Остатки WB'],
      ['Отгрузки Ozon', 'Закупки', 'Отзывы'],
      ['Отчёты'],
    ]);
    const markup = reply?.payload.reply_markup as Markup;
    expect(markup.inline_keyboard[1]?.[0]?.callback_data).toBe('dir:1:1');
  });

  it('в «Задачнике» (топик без направления) — «Прочее» с кнопками', async () => {
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('/задача сверка остатков', { topic: 646 }));
    const [task] = allTasks(t);
    expect(dirName(t, task?.directionId ?? 0)).toBe('Прочее');
    expect(buttons(t.sent()[0]?.payload ?? {})).toHaveLength(4);
  });

  it('в базе знаний — отказ, который исчезает через минуту', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('/task статья', { topic: 22581 }));
    expect(allTasks(t)).toHaveLength(0);
    expect(t.sent()[0]?.payload).toMatchObject({
      text: 'В этом топике задачи не создаются',
      message_thread_id: 22581,
    });
    expect(t.sent('deleteMessage')).toHaveLength(0);
    vi.advanceTimersByTime(60_000);
    expect(t.sent('deleteMessage')[0]?.payload).toEqual({ chat_id: GROUP, message_id: 1000 });
  });

  it('ответом на сообщение: название — первая строка, описание — весь текст, ссылка на него', async () => {
    const t = setup();
    const original = {
      message_id: 7,
      date: 0,
      chat: { id: GROUP, type: 'supergroup' },
      text: 'Поставщик прислал новые фото\nНужно заменить главное фото у 5 SKU',
    };
    await t.bot.handleUpdate(
      t.groupMessage('/task', {
        topic: 12,
        extra: { reply_to_message: original } as never,
      }),
    );
    const [task] = allTasks(t);
    expect(task).toMatchObject({
      title: 'Поставщик прислал новые фото',
      description: original.text,
      srcMessageId: 7,
    });
    expect(getTaskDetails(t.ctx, task?.id ?? 0).task.sourceUrl).toBe(
      'https://t.me/c/1234567890/12/7',
    );
  });

  it('ответом с текстом: название из команды, описание — из сообщения', async () => {
    const t = setup();
    const original = { message_id: 7, date: 0, chat: { id: GROUP }, caption: 'Скрин отзыва' };
    await t.bot.handleUpdate(
      t.groupMessage('#задача ответить на отзыв @bob завтра\nвежливо', {
        topic: 1411,
        extra: { reply_to_message: original } as never,
      }),
    );
    expect(allTasks(t)[0]).toMatchObject({
      title: 'Ответить на отзыв',
      description: 'вежливо\n\nСкрин отзыва',
      assigneeId: BOB,
      dueDate: '2026-12-10',
      srcMessageId: 7,
    });
  });

  it('служебное сообщение о создании топика — не ответ', async () => {
    const t = setup();
    const root = { message_id: 12, date: 0, chat: { id: GROUP }, forum_topic_created: {} };
    await t.bot.handleUpdate(
      t.groupMessage('/task', { topic: 12, extra: { reply_to_message: root } as never }),
    );
    expect(allTasks(t)).toHaveLength(0);
    expect(String(t.sent()[0]?.payload.text)).toMatch(/^Напишите задачу/);
  });

  it('пустая команда без ответа — подсказка', async () => {
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('/task @bob завтра'));
    expect(allTasks(t)).toHaveLength(0);
    expect(t.sent()[0]?.payload.text).toMatchInlineSnapshot(`
      "Напишите задачу после команды или ответьте командой на сообщение. Например:
      /task @dasha инфографика для 3 новых SKU до 05.12 срочно"
    `);
  });

  it('срок со временем', async () => {
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('/task отчёт для Ozon завтра в 15:00', { topic: 186 }));
    expect(allTasks(t)[0]).toMatchObject({
      title: 'Отчёт для Ozon',
      dueDate: '2026-12-10',
      dueTime: '15:00',
    });
    expect(t.sent()[0]?.payload.text).toBe(
      'Задача #1 создана: Отчёт для Ozon\nОтчёты · до 10.12 15:00',
    );
  });

  it('подпись к фото с #задача', async () => {
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('#задача фото для карточки', { caption: true }));
    expect(allTasks(t)[0]?.title).toBe('Фото для карточки');
  });

  it('неизвестный исполнитель — задача без исполнителя и строка о нём', async () => {
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('/task @petya собрать отзывы', { topic: 1411 }));
    expect(allTasks(t)[0]?.assigneeId).toBeNull();
    expect(t.sent()[0]?.payload.text).toMatchInlineSnapshot(`
      "Задача #1 создана: Собрать отзывы
      Отзывы
      @petya нет на доске"
    `);
  });

  it('наблюдатель и посторонний не создают задачи', async () => {
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('/task фото', { from: VIEWER }));
    await t.bot.handleUpdate(t.groupMessage('/task фото', { from: 999 }));
    expect(allTasks(t)).toHaveLength(0);
    expect(t.sent().map((c) => c.payload.text)).toEqual([
      'Нет прав создавать задачи',
      'Нет прав создавать задачи',
    ]);
  });

  it('владелец создаёт задачу, /task@бот работает, /task@чужой_бот — нет', async () => {
    const t = setup();
    await t.bot.handleUpdate(t.groupMessage('/task@team_board_bot отчёт', { from: OWNER }));
    await t.bot.handleUpdate(t.groupMessage('/task@other_bot отчёт', { from: OWNER }));
    await flushNotifications();
    expect(allTasks(t)).toHaveLength(1);
    // Ответ на /task и объявление в «Задачнике».
    expect(t.calls).toHaveLength(2);
  });

  it('приватность: сообщения без триггера не попадают ни в базу, ни в лог, ни в Telegram', async () => {
    const t = setup();
    const before = t.ctx.sqlite.prepare('SELECT total_changes() AS n').get();
    await t.bot.handleUpdate(t.groupMessage('обычное сообщение с @bob до 05.12', { topic: 12 }));
    await t.bot.handleUpdate(t.groupMessage('ещё одно', { caption: true }));
    const after = t.ctx.sqlite.prepare('SELECT total_changes() AS n').get();
    expect(after).toEqual(before);
    expect(t.calls).toEqual([]);
    expect(t.logged).toEqual([]);
  });

  it('триггер в другом чате бот пропускает', async () => {
    const t = setup();
    await t.bot.handleUpdate(
      t.groupMessage('/task фото', {
        extra: { chat: { id: -100999, type: 'supergroup', title: 'Чужая' } } as never,
      }),
    );
    expect(allTasks(t)).toHaveLength(0);
    expect(t.calls).toEqual([]);
  });
});
