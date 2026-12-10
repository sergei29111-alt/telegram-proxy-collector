import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { members, sentLog } from '../db/schema.js';
import { ALICE, alice, BOB, bob, OWNER, owner, testContext } from '../test-utils.js';
import { flushNotifications } from './notify.js';
import { sendDueReminders } from './reports.js';
import { updateSettings } from './settings.js';
import {
  addComment,
  attachSolution,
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
  other: Record<string, unknown>;
}

const GROUP = -1001234567890;
const DIGEST_TOPIC = 646;

// 12:00 по Москве, среда.
const NOON = new Date('2026-12-09T09:00:00Z');

function setup(now = NOON) {
  const ctx = testContext({ now: () => now });
  const sent: Sent[] = [];
  let fail: (() => unknown) | null = null;
  ctx.telegram = {
    sendMessage: async (chatId, text, other) => {
      const err = fail?.();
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

const BORIS = `<a href="tg://user?id=${BOB}">Борис</a>`;
const ALISA = `<a href="tg://user?id=${ALICE}">Алиса</a>`;
const texts = (sent: Sent[]) => sent.map((x) => x.text);

describe('сообщения о задачах — в группу, в топик дайджеста (решение владельца 10.12)', () => {
  it('новая задача: одно сообщение в «Задачник», исполнитель упомянут, кнопка на карточку', async () => {
    const { ctx, sent } = setup();
    createTask(ctx, alice, { ...input, assigneeId: BOB, priority: 'urgent' });
    await flushNotifications();
    expect(sent).toEqual([
      {
        chatId: GROUP,
        text: [
          '🆕 Новая задача #1: Инфографика для 3 новых SKU',
          'Инфографика · до 15.12 · срочно',
          'От: Алиса',
          `Исполнитель: ${BORIS}`,
        ].join('\n'),
        other: {
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: true },
          reply_markup: {
            inline_keyboard: [
              [{ text: 'Открыть', url: 'https://t.me/team_board_bot?startapp=task_1' }],
            ],
          },
          message_thread_id: DIGEST_TOPIC,
        },
      },
    ]);
  });

  it('@username, без исполнителя, по расписанию; HTML в названии экранируется', async () => {
    const { ctx, sent } = setup();
    ctx.db.update(members).set({ username: 'boris' }).where(eq(members.id, BOB)).run();
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: null });
    createTask(ctx, alice, { ...input, title: 'Цена <99>', dueDate: null });
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: null }, undefined, 7);
    await flushNotifications();
    expect(texts(sent)).toEqual([
      '🆕 Новая задача #1: Инфографика для 3 новых SKU\nИнфографика\nОт: Алиса\nИсполнитель: @boris',
      '🆕 Новая задача #2: Цена &lt;99&gt;\nИнфографика\nОт: Алиса\nБез исполнителя',
      '🔁 Задача по расписанию #3: Инфографика для 3 новых SKU\nИнфографика\nОт: Алиса\nИсполнитель: @boris',
    ]);
  });

  it('назначил себя сам — упомянут; «Взять в работу» — упомянут постановщик', async () => {
    const { ctx, sent } = setup();
    createTask(ctx, bob, { ...input, assigneeId: BOB });
    const t = createTask(ctx, alice, input);
    changeStatus(ctx, bob, t.id, { status: 'in_progress' });
    await flushNotifications();
    expect(texts(sent)).toEqual([
      expect.stringContaining(`От: Борис\nИсполнитель: ${BORIS}`),
      expect.stringMatching(/^🆕 Новая задача #2:[\s\S]+Без исполнителя$/),
      `Задачу #2 взяли в работу: Инфографика для 3 новых SKU\nОт: Борис\n${ALISA}`,
    ]);
  });

  it('смена исполнителя — одно сообщение, упомянуты новый и прежний; без изменений — ничего', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    sent.length = 0;
    const u = updateTask(ctx, alice, t.id, { expectedVersion: 1, assigneeId: OWNER });
    updateTask(ctx, alice, t.id, { expectedVersion: u.version, assigneeId: OWNER });
    await flushNotifications();
    expect(texts(sent)).toEqual([
      [
        'Задачу #1 изменили: Инфографика для 3 новых SKU',
        'Исполнитель: Борис → Владелец',
        'От: Алиса',
        `<a href="tg://user?id=${OWNER}">Владелец</a>, ${BORIS}`,
      ].join('\n'),
    ]);
  });

  it('на проверку — постановщику, возврат с причиной — исполнителю', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, { ...input, assigneeId: BOB });
    changeStatus(ctx, bob, t.id, { status: 'in_progress' });
    changeStatus(ctx, bob, t.id, { status: 'review' });
    changeStatus(ctx, alice, t.id, { status: 'in_progress', note: 'Нет фото упаковки' });
    await flushNotifications();
    expect(texts(sent).slice(2)).toEqual([
      `Задача #1 ждёт проверки: Инфографика для 3 новых SKU\nИнфографика · Борис · до 15.12\nОт: Борис\n${ALISA}`,
      `Задачу #1 вернули с проверки: Инфографика для 3 новых SKU\nПричина: Нет фото упаковки\nОт: Алиса\n${BORIS}`,
    ]);
  });

  it('упоминать некого — сообщения нет; новая задача объявляется всегда', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, input);
    changeStatus(ctx, alice, t.id, { status: 'review' });
    addComment(ctx, alice, t.id, 'Сама себе');
    await flushNotifications();
    expect(texts(sent)).toEqual([expect.stringMatching(/^🆕 Новая задача #1/)]);
  });

  it('постановщик отключён — на проверку упоминаются владельцы', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, input);
    ctx.db.update(members).set({ isActive: false }).where(eq(members.id, ALICE)).run();
    changeStatus(ctx, bob, t.id, { status: 'review' });
    await flushNotifications();
    expect(sent.at(-1)?.text).toMatch(/^Задача #1 ждёт проверки/);
    expect(sent.at(-1)?.text.endsWith(`\n<a href="tg://user?id=${OWNER}">Владелец</a>`)).toBe(true);
  });

  it('выключенный переключатель — без упоминания: только имя или без строки упоминаний', async () => {
    const { ctx, sent } = setup();
    ctx.db.update(members).set({ notifyAssigned: false }).where(eq(members.id, BOB)).run();
    ctx.db.update(members).set({ notifyComments: false }).where(eq(members.id, ALICE)).run();
    const t = createTask(ctx, alice, { ...input, assigneeId: BOB });
    addComment(ctx, bob, t.id, 'Готово');
    await flushNotifications();
    expect(texts(sent)).toEqual([
      expect.stringMatching(/\nИсполнитель: Борис$/),
      'Комментарий к задаче #1: Инфографика для 3 новых SKU\nБорис: Готово',
    ]);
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

  it('General как топик дайджеста — без message_thread_id; в личку ничего', async () => {
    const { ctx, sent } = setup();
    updateSettings(ctx, { digest_topic_id: null });
    createTask(ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    expect(sent.map((s) => s.chatId)).toEqual([GROUP]);
    expect(sent[0]?.other).not.toHaveProperty('message_thread_id');
  });
});

describe('остальные события задачи', () => {
  /** Алиса поставила задачу Борису; объявление о ней уже стёрто. */
  async function assigned() {
    const s = setup();
    const t = createTask(s.ctx, alice, { ...input, assigneeId: BOB });
    await flushNotifications();
    s.sent.length = 0;
    return { ...s, t };
  }

  it('комментарий — упомянуты постановщик и исполнитель, кроме автора', async () => {
    const { ctx, sent, t } = await assigned();
    addComment(ctx, bob, t.id, 'Черновик в папке');
    addComment(ctx, owner, t.id, 'Посмотрел');
    await flushNotifications();
    expect(texts(sent)).toEqual([
      `Комментарий к задаче #1: Инфографика для 3 новых SKU\nБорис: Черновик в папке\n${ALISA}`,
      `Комментарий к задаче #1: Инфографика для 3 новых SKU\nВладелец: Посмотрел\n${ALISA}, ${BORIS}`,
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
        'Задачу #1 изменили: Инфографика для 3 новых SKU',
        'Описание обновлено',
        'Направление: Инфографика → SEO карточек',
        'Срок: 15.12 → 16.12 15:00',
        'Стала срочной',
        'От: Алиса',
        BORIS,
      ].join('\n'),
    ]);
  });

  it('статусы и блокировка — по порядку событий', async () => {
    const { ctx, sent, t } = await assigned();
    let v = changeStatus(ctx, bob, t.id, { status: 'in_progress' }).version;
    v = blockTask(ctx, bob, t.id, 'Ждём фото', v).version;
    v = unblockTask(ctx, alice, t.id).version;
    v = changeStatus(ctx, alice, t.id, { status: 'done', expectedVersion: v }).version;
    changeStatus(ctx, alice, t.id, { status: 'in_progress', expectedVersion: v });
    await flushNotifications();
    expect(texts(sent)).toEqual([
      `Задачу #1 взяли в работу: Инфографика для 3 новых SKU\nОт: Борис\n${ALISA}`,
      `Задачу #1 заблокировали: Инфографика для 3 новых SKU\nПричина: Ждём фото\nОт: Борис\n${ALISA}`,
      `С задачи #1 сняли блокировку: Инфографика для 3 новых SKU\nОт: Алиса\n${BORIS}`,
      `Задачу #1 закрыли: Инфографика для 3 новых SKU\nОт: Алиса\n${BORIS}`,
      `Задачу #1 снова открыли: Инфографика для 3 новых SKU\nСтатус: Готово → В работе\nОт: Алиса\n${BORIS}`,
    ]);
  });

  it('«Выполнено» от исполнителя — одно сообщение с текстом решения', async () => {
    const { ctx, sent, t } = await assigned();
    addComment(ctx, bob, t.id, 'Файлы в папке «Обложки»');
    const comment = getTaskDetails(ctx, t.id).events.find((e) => e.type === 'comment');
    pinComment(ctx, bob, t.id, comment?.id ?? 0, 'done');
    await flushNotifications();
    expect(texts(sent).slice(1)).toEqual([
      [
        'Задача #1 ждёт проверки: Инфографика для 3 новых SKU',
        'Инфографика · Борис · до 15.12',
        '📌 Выполнено: Файлы в папке «Обложки»',
        'От: Борис',
        ALISA,
      ].join('\n'),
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
      `📌 Решение в задаче #1: Инфографика для 3 новых SKU\nБерём вариант 2\nОт: Алиса\n${BORIS}`,
      `«Решение» откреплено в задаче #1: Инфографика для 3 новых SKU\nОт: Алиса\n${BORIS}`,
      `Задачу #1 удалили: Инфографика для 3 новых SKU\nОт: Алиса\n${BORIS}`,
    ]);
  });
});

describe('задачи из сообщений группы', () => {
  const fromGroup = (threadId: number, messageId: number) => ({
    chatId: GROUP,
    threadId,
    messageId,
  });

  it('создана в «Задачнике» — бот уже ответил там; в другом топике — объявление в «Задачник»', async () => {
    const { ctx, sent } = setup();
    createTask(ctx, alice, { ...input, assigneeId: BOB }, fromGroup(DIGEST_TOPIC, 10));
    createTask(ctx, alice, { ...input, assigneeId: BOB }, fromGroup(12, 11));
    await flushNotifications();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toMatch(/^🆕 Новая задача #2/);
    expect(sent[0]?.other).toMatchObject({ message_thread_id: DIGEST_TOPIC });
    expect(sent[0]?.other).not.toHaveProperty('reply_parameters');
  });

  it('из «Задачника»: события — ответом на исходное сообщение, закрытие без второго ответа', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, { ...input, assigneeId: BOB }, fromGroup(DIGEST_TOPIC, 10));
    changeStatus(ctx, alice, t.id, { status: 'done' });
    await flushNotifications();
    expect(sent).toEqual([
      {
        chatId: GROUP,
        text: `Задачу #1 закрыли: Инфографика для 3 новых SKU\nОт: Алиса\n${BORIS}`,
        other: expect.objectContaining({
          message_thread_id: DIGEST_TOPIC,
          reply_parameters: { message_id: 10, allow_sending_without_reply: true },
        }),
      },
    ]);
  });

  it('из другого топика: закрытие — в «Задачник» и коротким ответом на исходное сообщение', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, { ...input, assigneeId: BOB }, fromGroup(12, 10));
    const u = createTask(ctx, alice, input, fromGroup(1, 20));
    await flushNotifications();
    sent.length = 0;
    changeStatus(ctx, alice, t.id, { status: 'done' });
    changeStatus(ctx, alice, u.id, { status: 'done' });
    await flushNotifications();
    expect(sent).toEqual([
      expect.objectContaining({ text: expect.stringMatching(/^Задачу #1 закрыли/) }),
      {
        chatId: GROUP,
        text: '✅ Задача #1 закрыта: Инфографика для 3 новых SKU',
        other: {
          reply_parameters: { message_id: 10, allow_sending_without_reply: true },
          message_thread_id: 12,
        },
      },
      // Упоминать некого, но ответ на исходное сообщение в General всё равно нужен.
      {
        chatId: GROUP,
        text: '✅ Задача #2 закрыта: Инфографика для 3 новых SKU',
        other: { reply_parameters: { message_id: 20, allow_sending_without_reply: true } },
      },
    ]);
  });

  it('#выполнено в «Задачнике» — сообщение о событии ответом на него, даже если упоминать некого', async () => {
    const { ctx, sent } = setup();
    const t = createTask(ctx, alice, { ...input, assigneeId: ALICE });
    await flushNotifications();
    sent.length = 0;
    attachSolution(ctx, alice, t.id, {
      kind: 'done',
      text: 'Готово',
      source: fromGroup(DIGEST_TOPIC, 30),
    });
    await flushNotifications();
    expect(sent).toEqual([
      {
        chatId: GROUP,
        text: 'Задачу #1 закрыли: Инфографика для 3 новых SKU\n📌 Выполнено: Готово\nОт: Алиса',
        other: expect.objectContaining({
          reply_parameters: { message_id: 30, allow_sending_without_reply: true },
        }),
      },
    ]);
  });
});

describe('«срок завтра» — в «Задачник»', () => {
  it('одно сообщение со всеми задачами; повторный запуск в тот же день — ноль новых', async () => {
    const { ctx, sent } = setup();
    ctx.db.update(members).set({ notifyDue: false }).where(eq(members.id, OWNER)).run();
    const tomorrow = { ...input, dueDate: '2026-12-10' };
    createTask(ctx, alice, { ...tomorrow, assigneeId: BOB });
    createTask(ctx, alice, { ...tomorrow, title: 'Без исполнителя' });
    const done = createTask(ctx, owner, { ...tomorrow, assigneeId: OWNER });
    changeStatus(ctx, owner, done.id, { status: 'done' });
    const removed = createTask(ctx, alice, { ...tomorrow, assigneeId: BOB });
    deleteTask(ctx, alice, removed.id);
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: '2026-12-11' });
    createTask(ctx, alice, { ...tomorrow, title: 'Утром', dueTime: '10:00', assigneeId: OWNER });
    await flushNotifications();
    sent.length = 0;

    expect(await sendDueReminders(ctx)).toEqual({ sent: 2, failed: 0 });
    expect(sent).toEqual([
      {
        chatId: GROUP,
        text: [
          '📅 Завтра срок, 10.12',
          '• <a href="https://t.me/team_board_bot?startapp=task_6">Утром</a> — до 10:00, Владелец',
          `• <a href="https://t.me/team_board_bot?startapp=task_1">Инфографика для 3 новых SKU</a> — ${BORIS}`,
        ].join('\n'),
        other: expect.objectContaining({ parse_mode: 'HTML', message_thread_id: DIGEST_TOPIC }),
      },
    ]);
    expect(await sendDueReminders(ctx)).toEqual({ sent: 0, failed: 0 });
    expect(sent).toHaveLength(1);
  });

  it('сетевая ошибка — следующий запуск пробует снова', async () => {
    const { ctx, failWith } = setup();
    createTask(ctx, alice, { ...input, assigneeId: BOB, dueDate: '2026-12-10' });
    await flushNotifications();
    failWith(() => new Error('network'));
    expect(await sendDueReminders(ctx)).toEqual({ sent: 0, failed: 1 });
    expect(ctx.db.select().from(sentLog).all()).toEqual([]);
    failWith(null);
    expect(await sendDueReminders(ctx)).toEqual({ sent: 1, failed: 0 });
  });
});
