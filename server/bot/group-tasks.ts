// Задача из сообщения группы (раздел 8 плана): /task, /задача, #задача.
// Сообщения без триггера бот не сохраняет и не пишет в лог: обработчик сразу отдаёт их дальше.
import { and, eq, isNull, ne } from 'drizzle-orm';
import { type Api, type Bot, type Context, InlineKeyboard } from 'grammy';
import type { Message, MessageEntity } from 'grammy/types';
import { todayMsk } from '../../shared/dates.js';
import { cleanTitle, parseTaskText } from '../../shared/parse-task-text.js';
import { can } from '../../shared/permissions.js';
import type { Task } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { type DirectionRow, directions, type MemberRow, members } from '../db/schema.js';
import { ApiError } from '../errors.js';
import { getSettings } from '../services/settings.js';
import { createTask } from '../services/tasks.js';
import { taskAppLink } from './links.js';
import {
  CANCEL_TASK_BUTTON,
  IGNORED_TOPIC_TEXT,
  NO_RIGHTS_TEXT,
  OPEN_TASK_BUTTON,
  type TaskCardInfo,
  taskCreatedText,
  taskHintText,
} from './texts.js';

/** Служебные ответы (ошибки, подсказки) живут минуту, чтобы не засорять топики. */
export const SERVICE_TTL_MS = 60_000;
/** Сколько описания берём из сообщения: столько допускает база. */
const DESCRIPTION_MAX = 5000;
/** Топик General: у его сообщений нет message_thread_id. */
export const GENERAL_TOPIC = 1;

const TEXT_TRIGGER = /^[/#]задача(?![\p{L}\p{N}_])/iu;
const COMMAND_TRIGGER = /^\/task(?:@([A-Za-z0-9_]+))?(?![\p{L}\p{N}_@])/iu;

/**
 * Длина триггера в начале текста или null, если триггера нет.
 * `/task@другой_бот` — не нам.
 */
export function triggerLength(text: string, botUsername: string): number | null {
  const cmd = COMMAND_TRIGGER.exec(text);
  if (cmd) {
    if (cmd[1] && cmd[1].toLowerCase() !== botUsername.toLowerCase()) return null;
    return cmd[0].length;
  }
  return TEXT_TRIGGER.exec(text)?.[0].length ?? null;
}

/** Топик входящего сообщения. Сообщение относится к топику, только если is_topic_message. */
export function topicOf(msg: Message): number {
  return msg.is_topic_message && msg.message_thread_id ? msg.message_thread_id : GENERAL_TOPIC;
}

/**
 * Сообщение, на которое ответили. В форуме каждое сообщение топика формально — ответ на
 * служебное сообщение о создании топика; это не ответ.
 */
export function repliedMessage(msg: Message): Message | null {
  const r = msg.reply_to_message;
  if (!r || r.forum_topic_created) return null;
  if (msg.is_topic_message && r.message_id === msg.message_thread_id) return null;
  return r;
}

export function activeDirections(ctx: AppContext): DirectionRow[] {
  return ctx.db
    .select()
    .from(directions)
    .where(isNull(directions.archivedAt))
    .orderBy(directions.sortOrder, directions.id)
    .all();
}

export function findMember(ctx: AppContext, id: number): MemberRow | undefined {
  return ctx.db.select().from(members).where(eq(members.id, id)).get();
}

/** Кого можно назначить из текста: активные участники, кроме наблюдателей. */
function assignable(ctx: AppContext) {
  return ctx.db
    .select({ id: members.id, username: members.username })
    .from(members)
    .where(and(eq(members.isActive, true), ne(members.role, 'viewer')))
    .all();
}

export function cardInfo(ctx: AppContext, task: Task): TaskCardInfo {
  const direction = ctx.db
    .select()
    .from(directions)
    .where(eq(directions.id, task.directionId))
    .get();
  const assignee = task.assigneeId ? findMember(ctx, task.assigneeId) : undefined;
  return {
    id: task.id,
    title: task.title,
    direction: direction?.name ?? '—',
    assignee: assignee?.displayName ?? null,
    dueDate: task.dueDate,
    urgent: task.priority === 'urgent',
  };
}

/** [Открыть] [Отменить] и, если направление «Прочее», кнопки выбора направления. */
export function taskKeyboard(ctx: AppContext, task: Task, withDirections: boolean): InlineKeyboard {
  const kb = new InlineKeyboard()
    .url(OPEN_TASK_BUTTON, taskAppLink(ctx.config.BOT_USERNAME, task.id))
    .text(CANCEL_TASK_BUTTON, `cancel:${task.id}`);
  if (!withDirections) return kb;
  const list = activeDirections(ctx).filter((d) => !d.isDefault);
  list.forEach((d, i) => {
    if (i % 3 === 0) kb.row();
    kb.text(d.shortName, `dir:${task.id}:${d.id}`);
  });
  return kb;
}

export function isDefaultDirection(ctx: AppContext, directionId: number): boolean {
  const d = ctx.db.select().from(directions).where(eq(directions.id, directionId)).get();
  return d?.isDefault ?? false;
}

/** Отправить служебный ответ и удалить его через минуту. */
async function serviceReply(c: Context, msg: Message, text: string, ttlMs: number) {
  const sent = await c.reply(text, {
    reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
  });
  scheduleDelete(c.api, sent.chat.id, sent.message_id, ttlMs);
}

export function scheduleDelete(api: Api, chatId: number, messageId: number, ttlMs: number) {
  setTimeout(() => {
    api.deleteMessage(chatId, messageId).catch(() => {});
  }, ttlMs).unref?.();
}

type Outcome =
  | { kind: 'service'; text: string }
  | { kind: 'created'; task: Task; unknownMention: string | null };

/** Разбор сообщения с триггером и создание задачи. Без обращений к Telegram. */
export function taskFromMessage(ctx: AppContext, msg: Message, trigger: number): Outcome {
  const from = msg.from;
  const member = from ? findMember(ctx, from.id) : undefined;
  if (!member?.isActive || !can(member, 'task.create')) {
    return { kind: 'service', text: NO_RIGHTS_TEXT };
  }

  const topic = topicOf(msg);
  if (getSettings(ctx).ignored_topic_ids.includes(topic)) {
    return { kind: 'service', text: IGNORED_TOPIC_TEXT };
  }
  const dirs = activeDirections(ctx);
  const direction = dirs.find((d) => d.topicId === topic) ?? dirs.find((d) => d.isDefault);
  if (!direction)
    return { kind: 'service', text: 'Нет направления «Прочее» — проверьте настройки' };

  const text = msg.text ?? msg.caption ?? '';
  const entities: MessageEntity[] = msg.entities ?? msg.caption_entities ?? [];
  const parsed = parseTaskText(text.slice(trigger), {
    today: todayMsk(ctx.now()),
    members: assignable(ctx),
    textMentions: entities.flatMap((e) =>
      e.type === 'text_mention'
        ? [{ offset: e.offset - trigger, length: e.length, userId: e.user.id }]
        : [],
    ),
  });

  const reply = repliedMessage(msg);
  const replyText = reply ? (reply.text ?? reply.caption ?? '') : '';
  const title = parsed.title || cleanTitle(replyText.split('\n').find((l) => l.trim()) ?? '');
  if (!title) return { kind: 'service', text: taskHintText() };

  const source = reply ?? msg;
  try {
    const task = createTask(
      ctx,
      member,
      {
        title,
        description: [parsed.details, replyText]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, DESCRIPTION_MAX),
        directionId: direction.id,
        assigneeId: parsed.assigneeId,
        dueDate: parsed.dueDate,
        priority: parsed.priority,
      },
      { chatId: msg.chat.id, threadId: topic, messageId: source.message_id },
    );
    return { kind: 'created', task, unknownMention: parsed.unknownMention };
  } catch (e) {
    if (e instanceof ApiError) return { kind: 'service', text: e.message };
    throw e;
  }
}

export interface GroupTaskOptions {
  serviceTtlMs?: number;
}

export function registerGroupTasks(bot: Bot, ctx: AppContext, opts: GroupTaskOptions = {}): void {
  const ttl = opts.serviceTtlMs ?? SERVICE_TTL_MS;
  const group = bot
    .chatType(['group', 'supergroup'])
    .filter((c) => String(c.chat.id) === ctx.config.GROUP_CHAT_ID);

  group.on(['message:text', 'message:caption'], async (c, next) => {
    const msg = c.message;
    const trigger = triggerLength(msg.text ?? msg.caption ?? '', ctx.config.BOT_USERNAME);
    if (trigger === null) return next();

    const out = taskFromMessage(ctx, msg, trigger);
    if (out.kind === 'service') {
      await serviceReply(c, msg, out.text, ttl);
      return;
    }
    const { task, unknownMention } = out;
    await c.reply(taskCreatedText(cardInfo(ctx, task), unknownMention), {
      reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
      reply_markup: taskKeyboard(ctx, task, isDefaultDirection(ctx, task.directionId)),
    });
  });
}
