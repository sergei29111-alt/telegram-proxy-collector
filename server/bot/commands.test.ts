import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { accessRequests, members } from '../db/schema.js';
import { ALICE, addMember, OWNER } from '../test-utils.js';
import { GROUP, testBot } from './test-bot.js';

const STRANGER = 999;

describe('/id', () => {
  it('владельцу — ID группы и топика', async () => {
    const t = testBot();
    await t.bot.handleUpdate(t.groupMessage('/id', { from: OWNER, topic: 646 }));
    await t.bot.handleUpdate(t.groupMessage('/id', { from: OWNER }));
    expect(t.sent().map((c) => c.payload.text)).toEqual([
      `ID чата: ${GROUP}\nID топика: 646`,
      `ID чата: ${GROUP}\nID топика: 1 (General)`,
    ]);
  });

  it('остальным бот молчит', async () => {
    const t = testBot();
    await t.bot.handleUpdate(t.groupMessage('/id', { from: ALICE }));
    await t.bot.handleUpdate(t.privateMessage('/id', STRANGER));
    expect(t.calls).toEqual([]);
  });
});

describe('/start в личке', () => {
  it('участнику — приветствие и кнопка доски, бот запоминает, что может писать', async () => {
    const t = testBot();
    await t.bot.handleUpdate(t.privateMessage('/start', ALICE, { username: 'alice' }));
    expect(t.sent()[0]?.payload).toEqual({
      chat_id: ALICE,
      text: 'Сообщения о задачах бот пишет в группу команды. Когда вас там упоминать, можно выбрать командой /settings или в настройках доски.',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Открыть доску', web_app: { url: 'https://board.example.ru/' } }],
        ],
      },
    });
    const m = t.ctx.db.select().from(members).where(eq(members.id, ALICE)).get();
    expect(m).toMatchObject({ canDm: true, username: 'alice' });
  });

  it('новый человек нажимает Start — владелец получает сообщение с кнопкой [Дать доступ]', async () => {
    const t = testBot();
    await t.bot.handleUpdate(t.privateMessage('/start', STRANGER, { username: 'petya' }));
    await t.bot.handleUpdate(t.privateMessage('/start', STRANGER, { username: 'petya' }));
    expect(t.sent().map((c) => [c.payload.chat_id, c.payload.text])).toEqual([
      [STRANGER, 'Доступа к доске пока нет, запрос отправлен владельцу.\nВаш Telegram ID: 999'],
      [OWNER, 'Запрос доступа к доске: Алиса (@petya)\nTelegram ID: 999'],
      [STRANGER, 'Запрос доступа уже отправлен владельцу.\nВаш Telegram ID: 999'],
    ]);
    const ownerMsg = t.sent()[1]?.payload.reply_markup as {
      inline_keyboard: { text: string }[][];
    };
    expect(ownerMsg.inline_keyboard[0]?.map((b) => b.text)).toEqual(['Дать доступ', 'Отклонить']);
    const req = t.ctx.db
      .select()
      .from(accessRequests)
      .where(eq(accessRequests.tgUserId, STRANGER))
      .get();
    expect(req).toMatchObject({ status: 'pending', username: 'petya' });
  });

  it('отключённому участнику — без запроса доступа', async () => {
    const t = testBot();
    addMember(t.ctx, STRANGER, 'Бывший', 'member');
    t.ctx.db.update(members).set({ isActive: false }).where(eq(members.id, STRANGER)).run();
    await t.bot.handleUpdate(t.privateMessage('/start', STRANGER));
    expect(t.sent().map((c) => c.payload.text)).toEqual([
      'Доступ к доске отключён. Если это ошибка, напишите владельцу.',
    ]);
  });

  it('/start login_… по-прежнему подтверждает вход', async () => {
    const t = testBot();
    await t.bot.handleUpdate(t.privateMessage('/start login_unknown123', ALICE));
    expect(t.sent()[0]?.payload.text).toMatch(/Ссылка для входа устарела/);
  });
});

describe('/settings', () => {
  it('показывает уведомления и переключает их кнопками', async () => {
    const t = testBot();
    await t.bot.handleUpdate(t.privateMessage('/settings', ALICE));
    const markup = t.sent()[0]?.payload.reply_markup as {
      inline_keyboard: { text: string; callback_data: string }[][];
    };
    expect(markup.inline_keyboard.map((r) => r[0]?.text)).toEqual([
      '✅ Меня назначили исполнителем',
      '✅ Моя задача ушла на проверку',
      '✅ Мою задачу вернули с проверки',
      '✅ Срок моей задачи — завтра',
      '✅ Сменился статус моей задачи',
      '✅ Мою задачу изменили: срок, название, блокировка',
      '✅ Комментарии и решения в моих задачах',
    ]);

    await t.bot.handleUpdate(t.callback('notify:due', { from: ALICE, chatId: ALICE }));
    const m = t.ctx.db.select().from(members).where(eq(members.id, ALICE)).get();
    expect(m?.notifyDue).toBe(false);
    expect(t.sent('answerCallbackQuery')[0]?.payload).toMatchObject({ text: 'Выключено' });
    const edited = t.sent('editMessageReplyMarkup')[0]?.payload.reply_markup as typeof markup;
    expect(edited.inline_keyboard[3]?.[0]?.text).toBe('⬜️ Срок моей задачи — завтра');
  });

  it('посторонний — подсказка нажать /start', async () => {
    const t = testBot();
    await t.bot.handleUpdate(t.privateMessage('/settings', STRANGER));
    expect(t.sent()[0]?.payload.text).toBe(
      'Доступа к доске нет. Нажмите /start, чтобы отправить запрос владельцу.',
    );
  });
});
