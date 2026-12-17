// Схема базы по разделу 5 плана. Миграции: npm run db:generate.
import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

const bool = (name: string) => integer(name, { mode: 'boolean' });

export const members = sqliteTable(
  'members',
  {
    id: integer('id').primaryKey({ autoIncrement: false }),
    username: text('username'),
    firstName: text('first_name').notNull(),
    lastName: text('last_name'),
    displayName: text('display_name').notNull(),
    initials: text('initials').notNull(),
    role: text('role', { enum: ['owner', 'member', 'viewer'] }).notNull(),
    isActive: bool('is_active').notNull().default(true),
    canDm: bool('can_dm').notNull().default(false),
    notifyAssigned: bool('notify_assigned').notNull().default(true),
    notifyReview: bool('notify_review').notNull().default(true),
    notifyReturned: bool('notify_returned').notNull().default(true),
    notifyDue: bool('notify_due').notNull().default(true),
    notifyStatus: bool('notify_status').notNull().default(true),
    notifyChanges: bool('notify_changes').notNull().default(true),
    notifyComments: bool('notify_comments').notNull().default(true),
    createdAt: text('created_at').notNull(),
    lastSeenAt: text('last_seen_at'),
  },
  (t) => [
    index('members_username').on(sql`lower(${t.username})`),
    check('members_role', sql`${t.role} IN ('owner','member','viewer')`),
  ],
);

export const accessRequests = sqliteTable(
  'access_requests',
  {
    tgUserId: integer('tg_user_id').primaryKey({ autoIncrement: false }),
    username: text('username'),
    firstName: text('first_name'),
    lastName: text('last_name'),
    status: text('status', { enum: ['pending', 'approved', 'rejected'] })
      .notNull()
      .default('pending'),
    requestedAt: text('requested_at').notNull(),
    decidedAt: text('decided_at'),
    decidedBy: integer('decided_by').references(() => members.id),
  },
  (t) => [check('access_requests_status', sql`${t.status} IN ('pending','approved','rejected')`)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    memberId: integer('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['web', 'miniapp'] }).notNull(),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    lastUsedAt: text('last_used_at').notNull(),
    userAgent: text('user_agent'),
  },
  (t) => [
    check('sessions_kind', sql`${t.kind} IN ('web','miniapp')`),
    index('sessions_member').on(t.memberId),
  ],
);

export const loginRequests = sqliteTable(
  'login_requests',
  {
    id: text('id').primaryKey(),
    browserSecretHash: text('browser_secret_hash').notNull(),
    status: text('status', { enum: ['pending', 'approved', 'denied', 'used'] })
      .notNull()
      .default('pending'),
    tgUserId: integer('tg_user_id'),
    userAgent: text('user_agent'),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (t) => [
    check('login_requests_status', sql`${t.status} IN ('pending','approved','denied','used')`),
    index('login_requests_secret').on(t.browserSecretHash),
  ],
);

export const directions = sqliteTable('directions', {
  id: integer('id').primaryKey(),
  name: text('name').notNull().unique(),
  shortName: text('short_name').notNull(),
  color: text('color').notNull(),
  topicId: integer('topic_id').unique(),
  sortOrder: integer('sort_order').notNull().default(0),
  isDefault: bool('is_default').notNull().default(false),
  archivedAt: text('archived_at'),
});

export const tasks = sqliteTable(
  'tasks',
  {
    id: integer('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    directionId: integer('direction_id')
      .notNull()
      .references(() => directions.id),
    assigneeId: integer('assignee_id').references((): AnySQLiteColumn => members.id),
    creatorId: integer('creator_id')
      .notNull()
      .references(() => members.id),
    dueDate: text('due_date'),
    /** 'HH:MM' по Москве; null — до конца дня. */
    dueTime: text('due_time'),
    priority: text('priority', { enum: ['normal', 'urgent'] })
      .notNull()
      .default('normal'),
    status: text('status', { enum: ['new', 'in_progress', 'review', 'done'] })
      .notNull()
      .default('new'),
    isBlocked: bool('is_blocked').notNull().default(false),
    blockedReason: text('blocked_reason'),
    srcChatId: integer('src_chat_id'),
    srcThreadId: integer('src_thread_id'),
    srcMessageId: integer('src_message_id'),
    // Закреплённое решение (добавлено 09.12): из группы по #решение / #выполнено или
    // отмеченный комментарий на доске. У комментария нет сообщения в Telegram.
    solutionKind: text('solution_kind', { enum: ['solution', 'done'] }),
    solutionText: text('solution_text'),
    solutionChatId: integer('solution_chat_id'),
    solutionThreadId: integer('solution_thread_id'),
    solutionMessageId: integer('solution_message_id'),
    solutionBy: integer('solution_by'),
    solutionAt: text('solution_at'),
    // Создана по расписанию (добавлено 10.12). Без внешнего ключа: образец можно удалить.
    recurringId: integer('recurring_id'),
    // Время в работе (добавлено 14.12): секунды в «В работе» за прошлые отрезки и начало
    // текущего отрезка. Меняет только changeStatus.
    workSeconds: integer('work_seconds').notNull().default(0),
    workStartedAt: text('work_started_at'),
    // Просьба о переносе срока (добавлено 14.12): одна на задачу, пока её не решили.
    dueReqDate: text('due_req_date'),
    dueReqTime: text('due_req_time'),
    dueReqReason: text('due_req_reason'),
    dueReqBy: integer('due_req_by'),
    dueReqAt: text('due_req_at'),
    /** Сообщение в группе с кнопками [Одобрить] [Отклонить]. */
    dueReqMessageId: integer('due_req_message_id'),
    /** Сколько сообщений прикреплено (добавлено 17.12). Меняют только attachMessage/detachMessage. */
    attachmentCount: integer('attachment_count').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    doneAt: text('done_at'),
    deletedAt: text('deleted_at'),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    check('tasks_title', sql`length(${t.title}) BETWEEN 1 AND 200`),
    check('tasks_description', sql`length(${t.description}) <= 5000`),
    check('tasks_priority', sql`${t.priority} IN ('normal','urgent')`),
    check('tasks_status', sql`${t.status} IN ('new','in_progress','review','done')`),
    check('tasks_blocked', sql`${t.isBlocked} = 0 OR coalesce(length(${t.blockedReason}), 0) > 0`),
    check('tasks_done_at', sql`(${t.status} = 'done') = (${t.doneAt} IS NOT NULL)`),
    index('tasks_board').on(t.deletedAt, t.status, t.doneAt),
    index('tasks_assignee').on(t.assigneeId),
    index('tasks_due').on(t.dueDate),
  ],
);

// Регулярные задачи (добавлено 10.12): образец и расписание, по которому бот создаёт задачи.
export const recurringTasks = sqliteTable(
  'recurring_tasks',
  {
    id: integer('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    directionId: integer('direction_id')
      .notNull()
      .references(() => directions.id),
    assigneeId: integer('assignee_id').references(() => members.id),
    priority: text('priority', { enum: ['normal', 'urgent'] })
      .notNull()
      .default('normal'),
    scheduleKind: text('schedule_kind', { enum: ['daily', 'weekly', 'monthly'] }).notNull(),
    /** Дни недели через запятую, 0 — воскресенье: '1,3,5'. */
    weekdays: text('weekdays'),
    monthDay: integer('month_day'),
    createTime: text('create_time').notNull().default('10:00'),
    dueOffsetDays: integer('due_offset_days'),
    dueTime: text('due_time'),
    isActive: bool('is_active').notNull().default(true),
    creatorId: integer('creator_id')
      .notNull()
      .references(() => members.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    check('recurring_title', sql`length(${t.title}) BETWEEN 1 AND 200`),
    check('recurring_kind', sql`${t.scheduleKind} IN ('daily','weekly','monthly')`),
    check('recurring_priority', sql`${t.priority} IN ('normal','urgent')`),
  ],
);
// Прикреплённые сообщения (добавлено 17.12): из группы ответом «#123» или пересланные боту.
// Хранится текст и подпись к файлу, сам файл остаётся в Telegram.
export const taskAttachments = sqliteTable(
  'task_attachments',
  {
    id: integer('id').primaryKey(),
    taskId: integer('task_id')
      .notNull()
      .references(() => tasks.id),
    /** Сообщение в Telegram для ссылки; у пересланного боту сообщения из группы ссылки нет. */
    chatId: integer('chat_id'),
    threadId: integer('thread_id'),
    messageId: integer('message_id'),
    /** Telegram ID автора, если он известен; участник доски — тот же ID. */
    authorId: integer('author_id'),
    authorName: text('author_name').notNull(),
    text: text('text').notNull().default(''),
    /** Что ещё было в сообщении: «Фото», «Файл: прайс.xlsx». */
    media: text('media'),
    /** Когда сообщение написали. */
    sentAt: text('sent_at').notNull(),
    addedBy: integer('added_by')
      .notNull()
      .references(() => members.id),
    addedAt: text('added_at').notNull(),
  },
  (t) => [
    index('task_attachments_task').on(t.taskId, t.id),
    uniqueIndex('task_attachments_message').on(t.taskId, t.chatId, t.messageId),
  ],
);

export const taskEvents = sqliteTable(
  'task_events',
  {
    id: integer('id').primaryKey(),
    taskId: integer('task_id')
      .notNull()
      .references(() => tasks.id),
    actorId: integer('actor_id').references(() => members.id),
    at: text('at').notNull(),
    type: text('type', {
      enum: [
        'created',
        'status',
        'assignee',
        'due',
        'priority',
        'direction',
        'title',
        'description',
        'blocked',
        'unblocked',
        'deleted',
        'comment',
      ],
    }).notNull(),
    fromValue: text('from_value'),
    toValue: text('to_value'),
    note: text('note'),
  },
  (t) => [
    index('task_events_task').on(t.taskId, t.id),
    check(
      'task_events_type',
      sql`${t.type} IN ('created','status','assignee','due','priority','direction','title','description','blocked','unblocked','deleted','comment')`,
    ),
  ],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

export const sentLog = sqliteTable('sent_log', {
  key: text('key').primaryKey(),
  sentAt: text('sent_at').notNull(),
});

export type MemberRow = typeof members.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export type DirectionRow = typeof directions.$inferSelect;
export type RecurringRow = typeof recurringTasks.$inferSelect;
export type AttachmentRow = typeof taskAttachments.$inferSelect;
