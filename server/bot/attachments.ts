// Прикреплённые сообщения (добавлено 17.12): в группе ответить на сообщение номером задачи «#123».
// Прикрепляется сообщение, на которое ответили, и текст или файл из самого сообщения с «#123».
// Без ответа голое «#123» получает подсказку. Пересылка боту в личку — в forwards.ts.
import { eq } from 'drizzle-orm';
import { type Bot, InlineKeyboard } from 'grammy';
import type { Chat, Message, MessageEntity, MessageOrigin, User } from 'grammy/types';
import { can } from '../../shared/permissions.js';
import type { AppContext } from '../context.js';
import { tasks } from '../db/schema.js';
import { ApiError } from '../errors.js';
import { findMember } from '../services/task-info.js';
import { type AttachInput, attachMessage, type Source } from '../services/tasks.js';
import {
  type GroupTaskOptions,
  repliedMessage,
  SERVICE_TTL_MS,
  serviceReply,
  topicOf,
} from './group-tasks.js';
import { taskAppLink } from './links.js';
import {
  ATTACH_DENIED_TEXT,
  ATTACH_EMPTY_TEXT,
  attachDuplicateText,
  attachedText,
  attachHintText,
  OPEN_TASK_BUTTON,
  taskNotFoundText,
} from './texts.js';

const TRIGGER = /^#(\d{1,9})(?![\p{L}\p{N}_])/u;

/** «#123 …» в начале текста: номер задачи и длина триггера. */
export function attachTrigger(text: string): { taskId: number; length: number } | null {
  const m = TRIGGER.exec(text);
  if (!m?.[1]) return null;
  return { taskId: Number(m[1]), length: m[0].length };
}

/** Текст со ссылками: у «скрытых» ссылок (text_link) адрес дописывается в скобках. */
export function textWithLinks(text: string, entities: MessageEntity[] = []): string {
  const links = entities
    .filter((e): e is MessageEntity.TextLinkMessageEntity => e.type === 'text_link')
    .sort((a, b) => a.offset - b.offset);
  let out = '';
  let pos = 0;
  for (const e of links) {
    const end = e.offset + e.length;
    if (end <= pos) continue;
    out += `${text.slice(pos, end)} (${e.url})`;
    pos = end;
  }
  return out + text.slice(pos);
}

/** Что, кроме текста, есть в сообщении. Сам файл остаётся в Telegram. */
export function mediaLabel(m: Message): string | null {
  if (m.photo) return 'Фото';
  if (m.animation) return 'GIF';
  if (m.video) return 'Видео';
  if (m.video_note) return 'Видеосообщение';
  if (m.voice) return 'Голосовое сообщение';
  if (m.audio) return `Аудио: ${m.audio.title ?? m.audio.file_name ?? 'без названия'}`;
  if (m.document) return `Файл: ${m.document.file_name ?? 'без названия'}`;
  if (m.sticker) return `Стикер ${m.sticker.emoji ?? ''}`.trim();
  if (m.poll) return `Опрос: ${m.poll.question}`;
  if (m.location || m.venue) return 'Геопозиция';
  if (m.contact) return 'Контакт';
  return null;
}

export interface MessageContent {
  text: string;
  media: string | null;
}

/** Текст (или подпись к файлу) и вложение. skip — длина триггера в начале текста. */
export function messageContent(m: Message, skip = 0): MessageContent {
  const raw = m.text ?? m.caption ?? '';
  const entities = m.entities ?? m.caption_entities ?? [];
  return { text: textWithLinks(raw, entities).slice(skip).trim(), media: mediaLabel(m) };
}

const isEmpty = (c: MessageContent) => !c.text && !c.media;

const chatTitle = (chat: Chat) => ('title' in chat && chat.title) || 'Без имени';

const withSignature = (name: string, signature?: string) =>
  signature ? `${name} (${signature})` : name;

function personName(ctx: AppContext, user: User): string {
  return (
    findMember(ctx, user.id)?.displayName ??
    [user.first_name, user.last_name].filter(Boolean).join(' ')
  );
}

const iso = (unixSeconds: number) => new Date(unixSeconds * 1000).toISOString();

/** Автор и время сообщения. У пересланного — исходный автор и время. */
export function messageAuthor(
  ctx: AppContext,
  m: Message,
): Pick<AttachInput, 'authorId' | 'authorName' | 'sentAt'> {
  const o: MessageOrigin | undefined = m.forward_origin;
  if (o) {
    const sentAt = iso(o.date);
    switch (o.type) {
      case 'user':
        return { authorId: o.sender_user.id, authorName: personName(ctx, o.sender_user), sentAt };
      case 'hidden_user':
        return { authorId: null, authorName: o.sender_user_name, sentAt };
      case 'chat':
        return {
          authorId: null,
          authorName: withSignature(chatTitle(o.sender_chat), o.author_signature),
          sentAt,
        };
      case 'channel':
        return {
          authorId: null,
          authorName: withSignature(chatTitle(o.chat), o.author_signature),
          sentAt,
        };
    }
  }
  const sentAt = iso(m.date);
  // Анонимный администратор или канал пишут от имени чата.
  if (m.sender_chat) return { authorId: null, authorName: chatTitle(m.sender_chat), sentAt };
  if (m.from) return { authorId: m.from.id, authorName: personName(ctx, m.from), sentAt };
  return { authorId: null, authorName: 'Без имени', sentAt };
}

/** Сообщение — исходное сообщение этой задачи: прикреплять его незачем, ссылка уже есть. */
function isTaskSource(ctx: AppContext, taskId: number, chatId: number, messageId: number) {
  const row = ctx.db
    .select({ chatId: tasks.srcChatId, messageId: tasks.srcMessageId })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .get();
  return row?.chatId === chatId && row.messageId === messageId;
}

function taskTitle(ctx: AppContext, id: number): string | null {
  const row = ctx.db
    .select({ title: tasks.title, deletedAt: tasks.deletedAt })
    .from(tasks)
    .where(eq(tasks.id, id))
    .get();
  return row && !row.deletedAt ? row.title : null;
}

export function registerAttachments(bot: Bot, ctx: AppContext, opts: GroupTaskOptions = {}): void {
  const ttl = opts.serviceTtlMs ?? SERVICE_TTL_MS;
  const group = bot
    .chatType(['group', 'supergroup'])
    .filter((c) => String(c.chat.id) === ctx.config.GROUP_CHAT_ID);

  group.on(['message:text', 'message:caption'], async (c, next) => {
    const msg = c.message;
    const trigger = attachTrigger(msg.text ?? msg.caption ?? '');
    if (!trigger) return next();
    const { taskId } = trigger;

    const reply = repliedMessage(msg);
    const own = messageContent(msg, trigger.length);
    if (!reply && isEmpty(own)) {
      await serviceReply(c, msg, attachHintText(), ttl);
      return;
    }
    const member = findMember(ctx, msg.from.id);
    if (!member?.isActive || !can(member, 'task.comment')) {
      await serviceReply(c, msg, ATTACH_DENIED_TEXT, ttl);
      return;
    }
    const title = taskTitle(ctx, taskId);
    if (title === null) {
      await serviceReply(c, msg, taskNotFoundText(taskId), ttl);
      return;
    }

    // Что прикрепить: сообщение, на которое ответили (кроме сообщений бота и исходного сообщения
    // задачи), и текст или файл из самого сообщения с номером.
    const topic = topicOf(msg);
    const items: AttachInput[] = [];
    const source = (messageId: number): Source => ({
      chatId: msg.chat.id,
      threadId: topic,
      messageId,
    });
    if (
      reply &&
      reply.from?.id !== c.me.id &&
      !isTaskSource(ctx, taskId, msg.chat.id, reply.message_id)
    ) {
      const content = messageContent(reply);
      if (!isEmpty(content)) {
        items.push({ source: source(reply.message_id), ...messageAuthor(ctx, reply), ...content });
      }
    }
    if (!isEmpty(own)) {
      items.push({ source: source(msg.message_id), ...messageAuthor(ctx, msg), ...own });
    }
    if (items.length === 0) {
      await serviceReply(c, msg, ATTACH_EMPTY_TEXT, ttl);
      return;
    }

    let added = 0;
    try {
      for (const item of items) {
        if (!attachMessage(ctx, member, taskId, item).duplicate) added++;
      }
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      await serviceReply(c, msg, e.message, ttl);
      return;
    }
    if (added === 0) {
      await serviceReply(c, msg, attachDuplicateText(taskId), ttl);
      return;
    }
    await c.reply(attachedText({ id: taskId, title }, added), {
      reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
      reply_markup: new InlineKeyboard().url(
        OPEN_TASK_BUTTON,
        taskAppLink(ctx.config.BOT_USERNAME, taskId),
      ),
    });
  });
}
