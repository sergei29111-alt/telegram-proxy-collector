import type { Update } from 'grammy/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushNotifications } from '../services/notify.js';
import { getTaskDetails } from '../services/tasks.js';
import { ALICE, BOB, VIEWER } from '../test-utils.js';
import { attachTrigger, textWithLinks } from './attachments.js';
import { BATCH_MS, settleForwards } from './forwards.js';
import { GROUP, testBot } from './test-bot.js';

const NOW = new Date('2026-12-17T09:00:00Z');
/** 17.12 10:05 по Москве. */
const SENT = Date.parse('2026-12-17T07:05:00Z') / 1000;

/** Алиса ставит задачу сообщением в топике «Инфографика» (сообщение 10). */
async function setup() {
  const t = testBot({ now: () => NOW });
  await t.bot.handleUpdate(t.groupMessage('/task обложка для SKU', { topic: 12 }));
  await flushNotifications();
  t.calls.length = 0;
  return t;
}

const details = (t: Awaited<ReturnType<typeof setup>>, id = 1) => getTaskDetails(t.ctx, id);

/** Сообщение Бориса в топике 12, на которое отвечают. */
const borisMessage = (extra: Record<string, unknown> = {}) => ({
  reply_to_message: {
    message_id: 50,
    date: SENT,
    chat: { id: GROUP, type: 'supergroup' },
    message_thread_id: 12,
    is_topic_message: true,
    from: { id: BOB, is_bot: false, first_name: 'Boris' },
    text: 'Поставщик ответил: цены в таблице',
    entities: [{ type: 'text_link', offset: 28, length: 7, url: 'https://docs.example/t' }],
    ...extra,
  },
});

const replyTo = (messageId: number, extra: Record<string, unknown> = {}) => ({
  reply_to_message: { message_id: messageId, date: 0, chat: { id: GROUP }, ...extra },
});

describe('прикрепить сообщение из группы: «#123»', () => {
  it('триггер и ссылки', () => {
    expect(attachTrigger('#12')).toEqual({ taskId: 12, length: 3 });
    expect(attachTrigger('#12 и #13')).toEqual({ taskId: 12, length: 3 });
    expect(attachTrigger('#12а')).toBeNull();
    expect(attachTrigger('#решение #12')).toBeNull();
    expect(attachTrigger('см. #12')).toBeNull();
    expect(
      textWithLinks('цены в таблице, см.', [
        { type: 'text_link', offset: 7, length: 7, url: 'https://x.example' },
      ]),
    ).toBe('цены в таблице (https://x.example), см.');
  });

  it('ответ «#1» прикрепляет сообщение: автор, время, текст со ссылкой, ссылка на оригинал', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#1', { from: ALICE, topic: 12, extra: borisMessage() as never }),
    );
    await flushNotifications();
    expect(details(t).task.attachmentCount).toBe(1);
    expect(details(t).attachments).toEqual([
      expect.objectContaining({
        url: 'https://t.me/c/1234567890/12/50',
        authorId: BOB,
        authorName: 'Борис',
        text: 'Поставщик ответил: цены в таблице (https://docs.example/t)',
        media: null,
        sentAt: '2026-12-17T07:05:00.000Z',
        addedBy: ALICE,
      }),
    ]);
    // Один ответ бота под «#1», в «Задачник» — ничего.
    const sent = t.sent();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({
      chat_id: GROUP,
      message_thread_id: 12,
      text: '📎 Сообщение прикреплено к задаче #1: Обложка для SKU',
      reply_parameters: { message_id: 11 },
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Открыть', url: 'https://t.me/team_board_bot?startapp=task_1' }],
        ],
      },
    });
  });

  it('текст после номера прикрепляется вторым сообщением', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#1 это решение по ценам', {
        from: ALICE,
        topic: 12,
        extra: borisMessage() as never,
      }),
    );
    const list = details(t).attachments;
    expect(list.map((a) => [a.authorName, a.text])).toEqual([
      ['Алиса', 'это решение по ценам'],
      ['Борис', 'Поставщик ответил: цены в таблице (https://docs.example/t)'],
    ]);
    expect(t.sent()[0]?.payload.text).toBe(
      '📎 Прикреплено 2 сообщения к задаче #1: Обложка для SKU',
    );
  });

  it('без ответа: фото с подписью «#1 …» прикрепляется само, голое «#1» — подсказка', async () => {
    const t = await setup();
    await t.bot.handleUpdate(t.groupMessage('#1 готовая обложка', { from: BOB, caption: true }));
    expect(details(t).attachments).toEqual([
      expect.objectContaining({
        url: 'https://t.me/c/1234567890/11',
        authorName: 'Борис',
        text: 'готовая обложка',
        media: 'Фото',
      }),
    ]);
    await t.bot.handleUpdate(t.groupMessage('#1', { from: BOB }));
    expect(String(t.sent().at(-1)?.payload.text)).toMatch(/^Чтобы прикрепить сообщение к задаче/);
    expect(details(t).attachments).toHaveLength(1);
  });

  it('файл и пересланное в группу сообщение: подпись файла, исходный автор', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#1', {
        from: ALICE,
        extra: replyTo(60, {
          from: { id: BOB, is_bot: false, first_name: 'Boris' },
          document: { file_id: 'f', file_unique_id: 'u', file_name: 'прайс.xlsx' },
          forward_origin: { type: 'hidden_user', sender_user_name: 'Пётр Поставщик', date: SENT },
        }) as never,
      }),
    );
    expect(details(t).attachments[0]).toMatchObject({
      authorId: null,
      authorName: 'Пётр Поставщик',
      text: '',
      media: 'Файл: прайс.xlsx',
      sentAt: '2026-12-17T07:05:00.000Z',
    });
  });

  it('сообщения бота и исходное сообщение задачи не прикрепляются', async () => {
    const t = await setup();
    const bot = { from: { id: 1, is_bot: true, first_name: 'Доска' }, text: 'Задача #1 создана' };
    await t.bot.handleUpdate(
      t.groupMessage('#1', { from: ALICE, extra: replyTo(1000, bot) as never }),
    );
    await t.bot.handleUpdate(
      t.groupMessage('#1', {
        from: ALICE,
        topic: 12,
        extra: replyTo(10, { text: 'обложка' }) as never,
      }),
    );
    expect(t.sent().map((c) => c.payload.text)).toEqual([
      'В этом сообщении нечего прикрепить',
      'В этом сообщении нечего прикрепить',
    ]);
    // Ответ на сообщение бота с текстом — прикрепляется только сам текст.
    await t.bot.handleUpdate(
      t.groupMessage('#1 макет готов', { from: ALICE, extra: replyTo(1000, bot) as never }),
    );
    expect(details(t).attachments.map((a) => a.text)).toEqual(['макет готов']);
  });

  it('повтор, чужая задача, наблюдатель', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#1', { from: ALICE, topic: 12, extra: borisMessage() as never }),
    );
    await t.bot.handleUpdate(
      t.groupMessage('#1', { from: BOB, topic: 12, extra: borisMessage() as never }),
    );
    await t.bot.handleUpdate(
      t.groupMessage('#99', { from: ALICE, topic: 12, extra: borisMessage() as never }),
    );
    await t.bot.handleUpdate(
      t.groupMessage('#1', { from: VIEWER, topic: 12, extra: borisMessage() as never }),
    );
    expect(t.sent().map((c) => c.payload.text)).toEqual([
      '📎 Сообщение прикреплено к задаче #1: Обложка для SKU',
      'Это сообщение уже прикреплено к задаче #1',
      'Задачи #99 нет на доске',
      'Прикреплять сообщения могут участники доски',
    ]);
    expect(details(t).attachments).toHaveLength(1);
  });

  it('«#решение #1» ответом на сообщение с решением закрепляет то сообщение', async () => {
    const t = await setup();
    await t.bot.handleUpdate(
      t.groupMessage('#решение #1', { from: ALICE, topic: 12, extra: borisMessage() as never }),
    );
    expect(details(t).task.solution).toMatchObject({
      kind: 'solution',
      text: 'Поставщик ответил: цены в таблице (https://docs.example/t)',
      url: 'https://t.me/c/1234567890/12/50',
      byId: ALICE,
    });
    // Ответ на исходное сообщение задачи без текста — по-прежнему подсказка.
    await t.bot.handleUpdate(
      t.groupMessage('#выполнено #1', {
        from: ALICE,
        topic: 12,
        extra: replyTo(10, { text: 'обложка' }) as never,
      }),
    );
    expect(String(t.sent().at(-1)?.payload.text)).toMatch(/^Ответьте на сообщение задачи/);
    expect(details(t).task.status).toBe('new');
  });
});

describe('прикрепить пересланное боту в личку', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  let id = 500;
  const forward = (from: number, text: string, extra: Record<string, unknown> = {}): Update =>
    ({
      update_id: id++,
      message: {
        message_id: id,
        date: 0,
        chat: { id: from, type: 'private', first_name: 'Алиса' },
        from: { id: from, is_bot: false, first_name: 'Алиса' },
        forward_origin: {
          type: 'user',
          sender_user: { id: 777, is_bot: false, first_name: 'Пётр', last_name: 'Поставщик' },
          date: SENT,
        },
        text,
        ...extra,
      },
    }) as unknown as Update;

  const settle = async () => {
    await vi.advanceTimersByTimeAsync(BATCH_MS);
    await settleForwards();
  };

  it('переслали без номера — бот спрашивает задачу и предлагает кнопки', async () => {
    const t = await setup();
    await t.bot.handleUpdate(forward(ALICE, 'Цены с 20.12 растут на 5%'));
    await t.bot.handleUpdate(forward(ALICE, 'Прайс пришлю завтра'));
    expect(t.sent()).toHaveLength(0);
    await settle();
    expect(t.sent()).toHaveLength(1);
    expect(t.sent()[0]?.payload).toMatchObject({
      chat_id: ALICE,
      text: 'К какой задаче прикрепить 2 сообщения?\nВыберите или напишите номер задачи: 123',
      reply_markup: { inline_keyboard: [[{ text: '#1 Обложка для SKU', callback_data: 'att:1' }]] },
    });

    await t.bot.handleUpdate(t.callback('att:1', { from: ALICE, chatId: ALICE }));
    const list = details(t).attachments;
    expect(list.map((a) => [a.url, a.authorId, a.authorName, a.text])).toEqual([
      [null, 777, 'Пётр Поставщик', 'Цены с 20.12 растут на 5%'],
      [null, 777, 'Пётр Поставщик', 'Прайс пришлю завтра'],
    ]);
    expect(t.sent('editMessageText')[0]?.payload).toMatchObject({
      text: '📎 Прикреплено 2 сообщения к задаче #1: Обложка для SKU',
    });
    // Кнопка второй раз ничего не прикрепляет.
    await t.bot.handleUpdate(t.callback('att:1', { from: ALICE, chatId: ALICE }));
    expect(t.sent('answerCallbackQuery').at(-1)?.payload).toMatchObject({
      text: 'Пересланные сообщения устарели — перешлите их ещё раз',
    });
    expect(details(t).attachments).toHaveLength(2);
  });

  it('номер задачи комментарием к пересылке — прикрепляет сразу, один ответ', async () => {
    const t = await setup();
    await t.bot.handleUpdate(t.privateMessage('1', ALICE));
    await t.bot.handleUpdate(
      forward(ALICE, '', { text: undefined, photo: [{ file_id: 'p', file_unique_id: 'p' }] }),
    );
    await settle();
    expect(details(t).attachments).toEqual([
      expect.objectContaining({ text: '', media: 'Фото', authorName: 'Пётр Поставщик' }),
    ]);
    expect(t.sent().map((c) => c.payload.text)).toEqual([
      '📎 Сообщение прикреплено к задаче #1: Обложка для SKU',
    ]);
  });

  it('номер, потом пересылка: бот ждёт сообщения', async () => {
    const t = await setup();
    await t.bot.handleUpdate(t.privateMessage('#1', BOB));
    await settle();
    expect(t.sent()[0]?.payload.text).toBe(
      'Перешлите сюда сообщения — прикреплю их к задаче #1: Обложка для SKU',
    );
    await t.bot.handleUpdate(forward(BOB, 'Готово, фото в папке'));
    await settle();
    expect(details(t).attachments.map((a) => a.text)).toEqual(['Готово, фото в папке']);
    expect(t.sent().at(-1)?.payload.text).toBe(
      '📎 Сообщение прикреплено к задаче #1: Обложка для SKU',
    );
  });

  it('нет такой задачи, не участник, наблюдатель', async () => {
    const t = await setup();
    await t.bot.handleUpdate(t.privateMessage('99', ALICE));
    await t.bot.handleUpdate(forward(ALICE, 'текст'));
    await settle();
    await t.bot.handleUpdate(forward(999, 'текст'));
    await t.bot.handleUpdate(forward(VIEWER, 'текст'));
    expect(t.sent().map((c) => c.payload.text)).toEqual([
      'Задачи #99 нет на доске',
      'Прикреплять сообщения могут участники доски',
      'Прикреплять сообщения могут участники доски',
    ]);
    expect(details(t).attachments).toHaveLength(0);
  });
});
