import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { tasks } from '../db/schema.js';
import { flushNotifications } from '../services/notify.js';
import { createTask, getTaskDetails } from '../services/tasks.js';
import { ALICE, alice, BOB, OWNER, VIEWER } from '../test-utils.js';
import { solutionTrigger } from './solutions.js';
import { GROUP, testBot } from './test-bot.js';

const NOW = new Date('2026-12-09T09:00:00Z');

/** Алиса ставит задачу Борису сообщением в топике «Инфографика» (сообщение 10). */
async function setup() {
  const t = testBot({ now: () => NOW });
  await t.bot.handleUpdate(t.groupMessage('/task обложка для SKU', { topic: 12 }));
  await flushNotifications();
  t.calls.length = 0;
  return t;
}

const task = (t: Awaited<ReturnType<typeof setup>>, id = 1) => getTaskDetails(t.ctx, id).task;

/** Ответ на сообщение 10 (исходное сообщение задачи). */
const replyToSource = { reply_to_message: { message_id: 10, date: 0, chat: { id: GROUP } } };
/** Ответ на сообщение бота «Задача #1 создана». */
const replyToBot = {
  reply_to_message: {
    message_id: 1000,
    date: 0,
    chat: { id: GROUP },
    from: { id: 1, is_bot: true, first_name: 'Доска' },
    text: 'Задача #1 создана: Обложка для SKU',
  },
};

describe('#решение и #выполнено', () => {
  it('триггеры', () => {
    expect(solutionTrigger('#решение готово')).toEqual({ kind: 'solution', length: 8 });
    expect(solutionTrigger('#Выполнено')).toEqual({ kind: 'done', length: 10 });
    expect(solutionTrigger('#решения')).toBeNull();
    expect(solutionTrigger('готово #решение')).toBeNull();
  });

  it('ответ на исходное сообщение с #решение закрепляет сообщение в задаче', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#решение макет в Figma: figma.com/abc', {
        from: BOB,
        topic: 12,
        extra: replyToSource as never,
      }),
    );
    expect(task(t)).toMatchObject({
      status: 'new',
      solution: {
        kind: 'solution',
        text: 'макет в Figma: figma.com/abc',
        url: 'https://t.me/c/1234567890/12/11',
        byId: BOB,
      },
    });
    await flushNotifications();
    expect(t.sent().find((c) => c.payload.chat_id === GROUP)?.payload).toMatchObject({
      chat_id: GROUP,
      message_thread_id: 12,
      text: '📌 Решение — задача #1: Обложка для SKU',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Открыть', url: 'https://t.me/team_board_bot?startapp=task_1' }],
        ],
      },
    });
    const journal = getTaskDetails(t.ctx, 1).events.map((e) => e.note);
    expect(journal.at(-1)).toBe('Решение: макет в Figma: figma.com/abc');
  });

  it('#выполнено от исполнителя — на проверку постановщику', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#выполнено', {
        from: BOB,
        topic: 12,
        caption: true,
        extra: replyToBot as never,
      }),
    );
    await flushNotifications();
    expect(task(t)).toMatchObject({ status: 'review', solution: { kind: 'done', text: '' } });
    const group = t.sent().find((c) => c.payload.chat_id === GROUP);
    expect(group?.payload.text).toBe(
      '📌 Выполнено — задача #1: Обложка для SKU\nЗадача отправлена на проверку постановщику',
    );
    // В «Задачнике» — «ждёт проверки» с упоминанием постановщика (Алисы); в личку — ничего.
    const notice = t.sent().find((c) => c.payload.message_thread_id === 646);
    expect(String(notice?.payload.text)).toMatch(/^Задача #1 ждёт проверки/);
    expect(String(notice?.payload.text)).toContain(`tg://user?id=${ALICE}`);
    expect(t.sent().every((c) => c.payload.chat_id === GROUP)).toBe(true);
  });

  it('#выполнено в «Задачнике» — ответом станет само сообщение о событии, без второго ответа', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#выполнено #1 макеты в папке', { from: BOB, topic: 646 }),
    );
    await flushNotifications();
    expect(task(t).status).toBe('review');
    const sent = t.sent();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({
      chat_id: GROUP,
      message_thread_id: 646,
      reply_parameters: { message_id: 11, allow_sending_without_reply: true },
    });
    expect(String(sent[0]?.payload.text)).toMatch(
      /^Задача #1 ждёт проверки[\s\S]+📌 Выполнено: макеты в папке\nОт: Борис\n/,
    );
  });

  it('#выполнено от постановщика — задача закрыта; номер задачи можно указать явно', async () => {
    const t = await setup();
    await t.bot.handleUpdate(t.groupMessage('#выполнено #1 всё сделано', { from: ALICE }));
    expect(task(t)).toMatchObject({ status: 'done', solution: { text: 'всё сделано' } });
    await flushNotifications();
    // В группе — один ответ бота, без второго «✅ Задача закрыта» на исходное сообщение.
    const group = t.sent().filter((c) => c.payload.chat_id === GROUP);
    expect(group.map((c) => String(c.payload.text))).toEqual([
      expect.stringMatching(/\nЗадача закрыта$/),
    ]);
  });

  it('без задачи или без содержания — подсказка', async () => {
    const t = await setup();
    await t.bot.handleUpdate(t.groupMessage('#решение вот так', { from: BOB }));
    await t.bot.handleUpdate(
      t.groupMessage('#решение', { from: BOB, extra: replyToSource as never }),
    );
    await t.bot.handleUpdate(t.groupMessage('#решение #99 текст', { from: BOB }));
    expect(task(t).solution).toBeNull();
    expect(t.sent().map((c) => String(c.payload.text).split('\n')[0])).toEqual([
      'Ответьте на сообщение задачи и напишите #решение или #выполнено с текстом, файлом или ссылкой.',
      'Ответьте на сообщение задачи и напишите #решение или #выполнено с текстом, файлом или ссылкой.',
      'Задачи #99 нет на доске',
    ]);
  });

  it('наблюдатель не может', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#решение готово', { from: VIEWER, extra: replyToSource as never }),
    );
    expect(task(t).solution).toBeNull();
    expect(t.sent()[0]?.payload.text).toBe('Нет прав менять задачи');
  });

  it('ответ на удалённую задачу не находит её', async () => {
    const t = await setup();
    t.ctx.db.update(tasks).set({ deletedAt: NOW.toISOString() }).where(eq(tasks.id, 1)).run();
    await t.bot.handleUpdate(
      t.groupMessage('#решение готово', { from: BOB, extra: replyToSource as never }),
    );
    expect(String(t.sent()[0]?.payload.text)).toMatch(/^Ответьте на сообщение задачи/);
  });

  it('из ответа выбирается последняя задача по этому сообщению', async () => {
    const t = await setup();
    createTask(
      t.ctx,
      alice,
      {
        title: 'Вторая по тому же сообщению',
        description: '',
        directionId: 1,
        assigneeId: null,
        dueDate: null,
        priority: 'normal',
      },
      { chatId: GROUP, threadId: 12, messageId: 10 },
    );
    await t.bot.handleUpdate(
      t.groupMessage('#решение готово', { from: OWNER, extra: replyToSource as never }),
    );
    expect(task(t, 2).solution?.text).toBe('готово');
    expect(task(t, 1).solution).toBeNull();
  });
});
