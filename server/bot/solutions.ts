// «Решение» и «Выполнено» из группы: ответ на сообщение задачи с #решение или #выполнено
// закрепляет это сообщение в задаче. «Выполнено» вдобавок двигает задачу по статусам.
// «#решение #123» ответом на другое сообщение закрепляет то сообщение (добавлено 17.12).
import { and, desc, eq, isNull } from 'drizzle-orm';
import { type Bot, InlineKeyboard } from 'grammy';
import type { Message } from 'grammy/types';
import { can } from '../../shared/permissions.js';
import type { SolutionKind } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { tasks } from '../db/schema.js';
import { ApiError } from '../errors.js';
import { notifyTopic, sameTopic } from '../services/notify.js';
import { findMember } from '../services/task-info.js';
import { attachSolution, getTaskDetails } from '../services/tasks.js';
import { messageContent } from './attachments.js';
import {
  type GroupTaskOptions,
  repliedMessage,
  SERVICE_TTL_MS,
  serviceReply,
  topicOf,
} from './group-tasks.js';
import { taskAppLink } from './links.js';
import {
  OPEN_TASK_BUTTON,
  solutionAttachedText,
  solutionHintText,
  taskNotFoundText,
} from './texts.js';

const TRIGGER = /^#(решение|выполнено)(?![\p{L}\p{N}_])/iu;
const EXPLICIT_ID = /^\s*#(\d+)(?![\p{L}\p{N}_])/u;

export function solutionTrigger(text: string): { kind: SolutionKind; length: number } | null {
  const m = TRIGGER.exec(text);
  if (!m?.[1]) return null;
  return { kind: m[1].toLowerCase() === 'решение' ? 'solution' : 'done', length: m[0].length };
}

export const hasMedia = (m: Message) =>
  Boolean(m.photo || m.document || m.video || m.audio || m.voice || m.animation || m.video_note);

/** Задача по ответу: на сообщение бота о задаче («Задача #123 …») или на исходное сообщение. */
export function taskByReply(ctx: AppContext, msg: Message, botId: number): number | null {
  const reply = repliedMessage(msg);
  if (!reply) return null;
  if (reply.from?.id === botId) {
    const ref = /#(\d+)/.exec(reply.text ?? '');
    if (ref?.[1]) return Number(ref[1]);
  }
  const row = ctx.db
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.srcChatId, msg.chat.id),
        eq(tasks.srcMessageId, reply.message_id),
        isNull(tasks.deletedAt),
      ),
    )
    .orderBy(desc(tasks.id))
    .get();
  return row?.id ?? null;
}

export function registerSolutions(bot: Bot, ctx: AppContext, opts: GroupTaskOptions = {}): void {
  const ttl = opts.serviceTtlMs ?? SERVICE_TTL_MS;
  const group = bot
    .chatType(['group', 'supergroup'])
    .filter((c) => String(c.chat.id) === ctx.config.GROUP_CHAT_ID);

  group.on(['message:text', 'message:caption'], async (c, next) => {
    const msg = c.message;
    const text = msg.text ?? msg.caption ?? '';
    const trigger = solutionTrigger(text);
    if (!trigger) return next();

    const member = findMember(ctx, msg.from.id);
    if (!member?.isActive || !can(member, 'task.edit')) {
      await serviceReply(c, msg, 'Нет прав менять задачи', ttl);
      return;
    }

    let body = text.slice(trigger.length);
    const explicit = EXPLICIT_ID.exec(body);
    if (explicit) body = body.slice(explicit[0].length);
    body = body.trim();

    const taskId = explicit?.[1] ? Number(explicit[1]) : taskByReply(ctx, msg, c.me.id);
    // «#решение #123» без текста ответом на чужое сообщение (добавлено 17.12): решение уже
    // есть в чате — закрепляется само это сообщение со ссылкой на него.
    let source: Message = msg;
    if (taskId !== null && explicit && !body && !hasMedia(msg)) {
      const reply = repliedMessage(msg);
      if (reply && reply.from?.id !== c.me.id && taskByReply(ctx, msg, c.me.id) !== taskId) {
        const content = messageContent(reply);
        if (content.text || content.media) {
          source = reply;
          body = content.text;
        }
      }
    }
    if (taskId === null || (!body && !hasMedia(source))) {
      await serviceReply(c, msg, solutionHintText(), ttl);
      return;
    }
    try {
      getTaskDetails(ctx, taskId);
    } catch {
      await serviceReply(c, msg, taskNotFoundText(taskId), ttl);
      return;
    }

    let result: ReturnType<typeof attachSolution>;
    try {
      result = attachSolution(ctx, member, taskId, {
        kind: trigger.kind,
        text: body,
        source: { chatId: msg.chat.id, threadId: topicOf(msg), messageId: source.message_id },
      });
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      await serviceReply(c, msg, e.message, ttl);
      return;
    }
    // В топике, куда бот пишет о задачах, ответом станет само сообщение о событии — с упоминаниями.
    if (sameTopic(topicOf(msg), notifyTopic(ctx))) return;
    await c.reply(solutionAttachedText(result.task, trigger.kind, result.moved), {
      reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
      reply_markup: new InlineKeyboard().url(
        OPEN_TASK_BUTTON,
        taskAppLink(ctx.config.BOT_USERNAME, taskId),
      ),
    });
  });
}
