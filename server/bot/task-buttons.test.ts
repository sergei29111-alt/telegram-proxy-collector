import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { requestAccess, startLogin } from '../auth/bot-login.js';
import { accessRequests, members, tasks } from '../db/schema.js';
import { ALICE, BOB, OWNER, VIEWER } from '../test-utils.js';
import { notifyOwnersAboutAccess } from './access.js';
import { GROUP, testBot } from './test-bot.js';

let now = new Date('2026-12-09T09:00:00Z');

async function withTask() {
  now = new Date('2026-12-09T09:00:00Z');
  const t = testBot({ now: () => now });
  await t.bot.handleUpdate(t.groupMessage('#задача проверить цены', { from: ALICE }));
  t.calls.length = 0;
  return t;
}

const answer = (t: Awaited<ReturnType<typeof withTask>>) =>
  t.sent('answerCallbackQuery')[0]?.payload;
const task = (t: Awaited<ReturnType<typeof withTask>>) =>
  t.ctx.db.select().from(tasks).where(eq(tasks.id, 1)).get();

describe('кнопки направлений', () => {
  it('участник выбирает направление — сообщение обновляется без кнопок направлений', async () => {
    const t = await withTask();
    await t.bot.handleUpdate(t.callback('dir:1:3', { from: BOB }));
    expect(task(t)?.directionId).toBe(3);
    expect(answer(t)).toMatchObject({ text: 'Направление: Остатки WB' });
    expect(t.sent('editMessageText')[0]?.payload).toEqual({
      chat_id: GROUP,
      message_id: 1000,
      text: 'Задача #1 создана: Проверить цены\nОстатки WB',
      reply_markup: {
        inline_keyboard: [
          [
            { text: 'Открыть', url: 'https://t.me/team_board_bot?startapp=task_1' },
            { text: 'Отменить', callback_data: 'cancel:1' },
          ],
        ],
      },
    });
  });

  it('наблюдатель не может выбрать направление', async () => {
    const t = await withTask();
    await t.bot.handleUpdate(t.callback('dir:1:3', { from: VIEWER }));
    expect(task(t)?.directionId).toBe(8);
    expect(answer(t)).toMatchObject({ text: 'Нет прав менять задачи', show_alert: true });
    expect(t.sent('editMessageText')).toHaveLength(0);
  });
});

describe('отмена задачи', () => {
  it('постановщик отменяет в течение 10 минут', async () => {
    const t = await withTask();
    now = new Date('2026-12-09T09:09:00Z');
    await t.bot.handleUpdate(t.callback('cancel:1', { from: ALICE }));
    expect(task(t)?.deletedAt).not.toBeNull();
    expect(t.sent('editMessageText')[0]?.payload).toEqual({
      chat_id: GROUP,
      message_id: 1000,
      text: 'Задача #1 отменена: Проверить цены',
    });
  });

  it('владелец тоже может отменить', async () => {
    const t = await withTask();
    await t.bot.handleUpdate(t.callback('cancel:1', { from: OWNER }));
    expect(task(t)?.deletedAt).not.toBeNull();
  });

  it('чужой участник не может отменить задачу', async () => {
    const t = await withTask();
    await t.bot.handleUpdate(t.callback('cancel:1', { from: BOB }));
    expect(task(t)?.deletedAt).toBeNull();
    expect(answer(t)).toMatchObject({
      text: 'Отменить может постановщик или владелец',
      show_alert: true,
    });
  });

  it('после 10 минут — «Удалите задачу на доске»', async () => {
    const t = await withTask();
    now = new Date('2026-12-09T09:10:01Z');
    await t.bot.handleUpdate(t.callback('cancel:1', { from: ALICE }));
    expect(task(t)?.deletedAt).toBeNull();
    expect(answer(t)).toMatchObject({ text: 'Удалите задачу на доске', show_alert: true });
  });

  it('повторная отмена — задача уже удалена', async () => {
    const t = await withTask();
    await t.bot.handleUpdate(t.callback('cancel:1', { from: ALICE }));
    t.calls.length = 0;
    await t.bot.handleUpdate(t.callback('cancel:1', { from: ALICE }));
    expect(answer(t)).toMatchObject({ text: 'Задача уже удалена' });
  });
});

describe('запросы доступа из лички владельца', () => {
  const STRANGER = 999;
  const person = { id: STRANGER, firstName: 'Пётр', lastName: 'Иванов', username: 'petya' };

  function withRequest() {
    const t = testBot();
    requestAccess(t.ctx, {
      id: STRANGER,
      first_name: 'Пётр',
      last_name: 'Иванов',
      username: 'petya',
    });
    return t;
  }

  it('владельцы получают сообщение с кнопками', async () => {
    const t = withRequest();
    await notifyOwnersAboutAccess(t.ctx, person);
    expect(t.sent()).toEqual([
      {
        method: 'sendMessage',
        payload: {
          chat_id: OWNER,
          text: 'Запрос доступа к доске: Пётр Иванов (@petya)\nTelegram ID: 999',
          reply_markup: {
            inline_keyboard: [
              [
                { text: 'Дать доступ', callback_data: 'access:ok:999' },
                { text: 'Отклонить', callback_data: 'access:no:999' },
              ],
            ],
          },
        },
      },
    ]);
  });

  it('посторонний входит через бота — владелец получает запрос один раз', async () => {
    const t = testBot();
    for (let i = 0; i < 2; i++) {
      const { id } = startLogin(t.ctx, 'Mozilla/5.0 (Macintosh) Chrome/130');
      await t.bot.handleUpdate(t.callback(`login:ok:${id}`, { from: STRANGER, chatId: STRANGER }));
    }
    const toOwner = t.sent().filter((c) => c.payload.chat_id === OWNER);
    expect(toOwner).toHaveLength(1);
    expect(String(toOwner[0]?.payload.text)).toMatch(/^Запрос доступа к доске: Алиса/);
  });

  it('[Дать доступ] — участник с ролью «участник» и приветствие ему в личку', async () => {
    const t = withRequest();
    await t.bot.handleUpdate(t.callback('access:ok:999', { from: OWNER, chatId: OWNER }));
    const m = t.ctx.db.select().from(members).where(eq(members.id, STRANGER)).get();
    expect(m).toMatchObject({ role: 'member', isActive: true, displayName: 'Пётр Иванов' });
    expect(t.sent('editMessageText')[0]?.payload.text).toBe(
      'Доступ выдан: Пётр Иванов (@petya), роль «участник». Роль можно поменять в настройках доски.',
    );
    expect(t.sent()[0]?.payload).toMatchObject({
      chat_id: STRANGER,
      text: 'Доступ к доске открыт. Сообщения о задачах бот пишет в группу команды и упоминает вас там.',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Открыть доску', web_app: { url: 'https://board.example.ru/' } }],
        ],
      },
    });
  });

  it('[Отклонить] — запрос отклонён, участника нет', async () => {
    const t = withRequest();
    await t.bot.handleUpdate(t.callback('access:no:999', { from: OWNER, chatId: OWNER }));
    const req = t.ctx.db
      .select()
      .from(accessRequests)
      .where(eq(accessRequests.tgUserId, STRANGER))
      .get();
    expect(req?.status).toBe('rejected');
    expect(t.ctx.db.select().from(members).where(eq(members.id, STRANGER)).get()).toBeUndefined();
    expect(t.sent('editMessageText')[0]?.payload.text).toBe(
      'Запрос отклонён: Пётр Иванов (@petya)',
    );
  });

  it('не владелец не может решить, повторное нажатие — «уже рассмотрен»', async () => {
    const t = withRequest();
    await t.bot.handleUpdate(t.callback('access:ok:999', { from: ALICE, chatId: ALICE }));
    expect(t.sent('answerCallbackQuery')[0]?.payload).toMatchObject({
      text: 'Решает только владелец',
    });
    await t.bot.handleUpdate(t.callback('access:no:999', { from: OWNER, chatId: OWNER }));
    await t.bot.handleUpdate(t.callback('access:ok:999', { from: OWNER, chatId: OWNER }));
    expect(t.sent('editMessageText').map((c) => c.payload.text)).toEqual([
      'Запрос отклонён: Пётр Иванов (@petya)',
      'Запрос уже рассмотрен: Пётр Иванов (@petya)',
    ]);
  });
});
