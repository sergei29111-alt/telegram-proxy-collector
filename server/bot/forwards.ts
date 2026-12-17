// Пересылка боту в личку (добавлено 17.12): переслать сообщения и назвать задачу. Номер можно
// написать до пересылки (комментарием к пересылаемым сообщениям) или после — тогда бот спросит,
// к какой задаче прикрепить, и предложит кнопки с задачами человека. Пересланные сообщения бот
// держит в памяти, пока не выбрана задача, и не дольше 10 минут.
// Ссылки на оригинал у сообщения из группы нет: Telegram её при пересылке не передаёт.
import { and, desc, eq, isNull, ne, or } from 'drizzle-orm';
import { type Bot, InlineKeyboard } from 'grammy';
import type { MessageOrigin } from 'grammy/types';
import { can } from '../../shared/permissions.js';
import type { AppContext } from '../context.js';
import { tasks } from '../db/schema.js';
import { ApiError } from '../errors.js';
import { findMember } from '../services/task-info.js';
import { type AttachInput, attachMessage, type Source } from '../services/tasks.js';
import { messageAuthor, messageContent } from './attachments.js';
import { taskAppLink } from './links.js';
import {
  ATTACH_DENIED_TEXT,
  ATTACH_STALE_TEXT,
  attachAskText,
  attachedText,
  attachWaitText,
  OPEN_TASK_BUTTON,
  taskNotFoundText,
} from './texts.js';

/** Пересланные одной пачкой приходят почти разом: ждём тишины, потом отвечаем один раз. */
export const BATCH_MS = 1500;
/** Сколько пересланные сообщения ждут выбора задачи. */
const ITEMS_TTL_MS = 10 * 60_000;
/** Сколько ждём пересылку после номера задачи. */
const TARGET_TTL_MS = 2 * 60_000;
/** Сколько задач предложить кнопками. */
const CHOICES = 6;

const NUMBER = /^#?(\d{1,9})$/;
const PICK = /^att:(\d+)$/;

interface Session {
  /** Пересланные сообщения, которые ещё не прикрепили. */
  items: AttachInput[];
  /** Сколько из них пришло после последнего вопроса «к какой задаче». */
  unasked: number;
  /** Задача, которую назвали номером. */
  target: { taskId: number; at: number } | null;
  timer: ReturnType<typeof setTimeout> | null;
  touchedAt: number;
}

// Ответы после паузы уходят в фоне. Тесты дожидаются их через settleForwards.
const running = new Set<Promise<unknown>>();

export async function settleForwards(): Promise<void> {
  while (running.size > 0) await Promise.all([...running]);
}

/** У сообщения из канала есть адрес — по нему будет ссылка. У сообщений людей адреса нет. */
function sourceOf(o: MessageOrigin): Source | null {
  return o.type === 'channel'
    ? { chatId: o.chat.id, threadId: null, messageId: o.message_id }
    : null;
}

const openButton = (ctx: AppContext, id: number) =>
  new InlineKeyboard().url(OPEN_TASK_BUTTON, taskAppLink(ctx.config.BOT_USERNAME, id));

function liveTask(ctx: AppContext, id: number) {
  return ctx.db
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .where(and(eq(tasks.id, id), isNull(tasks.deletedAt)))
    .get();
}

/** Незакрытые задачи человека — исполнителя или постановщика, свежие сверху. */
function choices(ctx: AppContext, memberId: number) {
  return ctx.db
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .where(
      and(
        isNull(tasks.deletedAt),
        ne(tasks.status, 'done'),
        or(eq(tasks.assigneeId, memberId), eq(tasks.creatorId, memberId)),
      ),
    )
    .orderBy(desc(tasks.updatedAt), desc(tasks.id))
    .limit(CHOICES)
    .all();
}

const buttonLabel = (t: { id: number; title: string }) => {
  const label = `#${t.id} ${t.title}`;
  return label.length > 40 ? `${label.slice(0, 39)}…` : label;
};

const canAttach = (ctx: AppContext, userId: number) => {
  const member = findMember(ctx, userId);
  return member?.isActive && can(member, 'task.comment') ? member : null;
};

export function registerForwards(bot: Bot, ctx: AppContext): void {
  const sessions = new Map<number, Session>();

  const session = (userId: number): Session => {
    const now = ctx.now().getTime();
    for (const [id, s] of sessions) {
      if (now - s.touchedAt > ITEMS_TTL_MS && !s.timer) sessions.delete(id);
    }
    let s = sessions.get(userId);
    if (!s) {
      s = { items: [], unasked: 0, target: null, timer: null, touchedAt: now };
      sessions.set(userId, s);
    }
    s.touchedAt = now;
    return s;
  };

  /** Прикрепить все ждущие сообщения. Ответ — текст для человека. */
  const attachAll = (userId: number, s: Session, taskId: number) => {
    const member = canAttach(ctx, userId);
    if (!member) return { text: ATTACH_DENIED_TEXT, ok: false };
    const task = liveTask(ctx, taskId);
    if (!task) return { text: taskNotFoundText(taskId), ok: false };
    const count = s.items.length;
    try {
      // Повтор того же сообщения из канала не задваивается: attachMessage его пропустит.
      for (const item of s.items) attachMessage(ctx, member, taskId, item);
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      return { text: e.message, ok: false };
    }
    s.items = [];
    s.unasked = 0;
    return { text: attachedText(task, count), ok: true };
  };

  /** Пауза после последнего сообщения прошла: прикрепить или спросить, к какой задаче. */
  const flush = async (userId: number) => {
    const s = sessions.get(userId);
    if (!s) return;
    s.timer = null;
    const now = ctx.now().getTime();
    if (s.target && now - s.target.at > TARGET_TTL_MS) s.target = null;

    if (s.target) {
      const { taskId } = s.target;
      if (s.items.length === 0) {
        const task = liveTask(ctx, taskId);
        if (!task) {
          s.target = null;
          await bot.api.sendMessage(userId, taskNotFoundText(taskId));
          return;
        }
        await bot.api.sendMessage(userId, attachWaitText(task));
        return;
      }
      s.target = null;
      const result = attachAll(userId, s, taskId);
      await bot.api.sendMessage(userId, result.text, {
        ...(result.ok && { reply_markup: openButton(ctx, taskId) }),
      });
      return;
    }

    if (s.unasked === 0) return;
    s.unasked = 0;
    const list = choices(ctx, userId);
    const kb = new InlineKeyboard();
    list.forEach((t, i) => {
      if (i > 0) kb.row();
      kb.text(buttonLabel(t), `att:${t.id}`);
    });
    await bot.api.sendMessage(userId, attachAskText(s.items.length, list.length > 0), {
      ...(list.length > 0 && { reply_markup: kb }),
    });
  };

  const schedule = (userId: number, s: Session) => {
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      const p = flush(userId).catch(() => {});
      running.add(p);
      void p.finally(() => running.delete(p));
    }, BATCH_MS);
    s.timer.unref?.();
  };

  const pm = bot.chatType('private');

  pm.on('message', async (c, next) => {
    const msg = c.message;
    const origin = msg.forward_origin;
    if (!origin) return next();
    if (!canAttach(ctx, c.from.id)) {
      await c.reply(ATTACH_DENIED_TEXT);
      return;
    }
    const content = messageContent(msg);
    if (!content.text && !content.media) return;
    const s = session(c.from.id);
    s.items.push({ source: sourceOf(origin), ...messageAuthor(ctx, msg), ...content });
    s.unasked++;
    schedule(c.from.id, s);
  });

  pm.hears(NUMBER, async (c, next) => {
    if (!canAttach(ctx, c.from.id)) return next();
    const s = session(c.from.id);
    s.target = { taskId: Number(c.match[1]), at: ctx.now().getTime() };
    schedule(c.from.id, s);
  });

  bot.callbackQuery(PICK, async (c) => {
    const taskId = Number(c.match[1]);
    const s = sessions.get(c.from.id);
    if (!s || s.items.length === 0) {
      await c.answerCallbackQuery({ text: ATTACH_STALE_TEXT, show_alert: true });
      await c.editMessageReplyMarkup().catch(() => {});
      return;
    }
    const result = attachAll(c.from.id, s, taskId);
    if (!result.ok) {
      await c.answerCallbackQuery({ text: result.text, show_alert: true });
      return;
    }
    await c.answerCallbackQuery();
    await c.editMessageText(result.text, { reply_markup: openButton(ctx, taskId) });
  });
}
