// Перенос срока (добавлено 14.12): «#перенос 20.12 причина» ответом на сообщение задачи и кнопки
// [Одобрить] [Отклонить] под просьбой в «Задачнике». Решают постановщик или владелец.
import { type Bot, InlineKeyboard } from 'grammy';
import { formatDueDate, mskTime, todayMsk } from '../../shared/dates.js';
import { parseDueText } from '../../shared/parse-task-text.js';
import { can } from '../../shared/permissions.js';
import type { Task } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { ApiError } from '../errors.js';
import { notifyTopic, sameTopic } from '../services/notify.js';
import { findMember } from '../services/task-info.js';
import { decideDue, getTaskDetails, requestDue } from '../services/tasks.js';
import { type GroupTaskOptions, SERVICE_TTL_MS, serviceReply, topicOf } from './group-tasks.js';
import { taskAppLink } from './links.js';
import { taskByReply } from './solutions.js';
import {
  dueRequestHintText,
  dueRequestSentText,
  OPEN_TASK_BUTTON,
  TASK_GONE_TEXT,
  taskNotFoundText,
} from './texts.js';

const TRIGGER = /^#перенос(?![\p{L}\p{N}_])/iu;
const EXPLICIT_ID = /^\s*#(\d+)(?![\p{L}\p{N}_])/u;
const DECIDE = /^due:(ok|no):(\d+):(\d+)$/;

export const DUE_STALE_TEXT = 'Эта просьба уже неактуальна';
export const DUE_DENIED_TEXT = 'Решить перенос может постановщик или владелец';

function loadTask(ctx: AppContext, id: number): Task | null {
  try {
    return getTaskDetails(ctx, id).task;
  } catch {
    return null;
  }
}

export function registerDueRequests(bot: Bot, ctx: AppContext, opts: GroupTaskOptions = {}): void {
  const ttl = opts.serviceTtlMs ?? SERVICE_TTL_MS;
  const group = bot
    .chatType(['group', 'supergroup'])
    .filter((c) => String(c.chat.id) === ctx.config.GROUP_CHAT_ID);

  group.on(['message:text', 'message:caption'], async (c, next) => {
    const msg = c.message;
    const text = msg.text ?? msg.caption ?? '';
    const trigger = TRIGGER.exec(text);
    if (!trigger) return next();

    const member = findMember(ctx, msg.from.id);
    if (!member?.isActive || !can(member, 'task.edit')) {
      await serviceReply(c, msg, 'Нет прав менять задачи', ttl);
      return;
    }
    let body = text.slice(trigger[0].length);
    const explicit = EXPLICIT_ID.exec(body);
    if (explicit) body = body.slice(explicit[0].length);
    const taskId = explicit?.[1] ? Number(explicit[1]) : taskByReply(ctx, msg, c.me.id);
    const now = ctx.now();
    const parsed = parseDueText(body.trim(), todayMsk(now), mskTime(now));
    if (taskId === null || !parsed.dueDate || !parsed.rest) {
      await serviceReply(c, msg, dueRequestHintText(), ttl);
      return;
    }
    if (!loadTask(ctx, taskId)) {
      await serviceReply(c, msg, taskNotFoundText(taskId), ttl);
      return;
    }
    let task: Task;
    try {
      task = requestDue(
        ctx,
        member,
        taskId,
        { dueDate: parsed.dueDate, dueTime: parsed.dueTime, reason: parsed.rest.slice(0, 500) },
        { chatId: msg.chat.id, threadId: topicOf(msg), messageId: msg.message_id },
      );
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      await serviceReply(c, msg, e.message, ttl);
      return;
    }
    // В «Задачнике» ответом станет сама просьба с кнопками.
    if (sameTopic(topicOf(msg), notifyTopic(ctx))) return;
    await c.reply(dueRequestSentText(task, formatDueDate(parsed.dueDate, parsed.dueTime)), {
      reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
      reply_markup: new InlineKeyboard().url(
        OPEN_TASK_BUTTON,
        taskAppLink(ctx.config.BOT_USERNAME, taskId),
      ),
    });
  });

  bot.callbackQuery(DECIDE, async (c) => {
    const approve = c.match[1] === 'ok';
    const taskId = Number(c.match[2]);
    const requestAt = new Date(Number(c.match[3])).toISOString();
    const task = loadTask(ctx, taskId);
    if (!task) {
      await c.answerCallbackQuery({ text: TASK_GONE_TEXT, show_alert: true });
      return;
    }
    if (task.dueRequest?.at !== requestAt) {
      await c.answerCallbackQuery({ text: DUE_STALE_TEXT, show_alert: true });
      // Кнопки больше не нужны.
      await c
        .editMessageReplyMarkup({
          reply_markup: new InlineKeyboard().url(
            OPEN_TASK_BUTTON,
            taskAppLink(ctx.config.BOT_USERNAME, taskId),
          ),
        })
        .catch(() => {});
      return;
    }
    const actor = findMember(ctx, c.from.id);
    if (!actor?.isActive || !can(actor, 'task.due_decide', task)) {
      await c.answerCallbackQuery({ text: DUE_DENIED_TEXT, show_alert: true });
      return;
    }
    try {
      decideDue(ctx, actor, taskId, { approve, requestAt });
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      await c.answerCallbackQuery({ text: e.message, show_alert: true });
      return;
    }
    // Сообщение с просьбой поправит сервис: допишет итог и уберёт кнопки.
    await c.answerCallbackQuery({ text: approve ? 'Перенос одобрен' : 'Перенос отклонён' });
  });
}
