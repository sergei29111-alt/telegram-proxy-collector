// zod-схемы запросов API. Общие для сервера и фронта; тексты ошибок — по-русски.
import { z } from 'zod';
import { isDateString } from './dates.js';
import { PRIORITIES, ROLES, SOLUTION_KINDS, STATUSES } from './types.js';

const id = z.number({ error: 'Нужен числовой ID' }).int().positive();

const title = z
  .string({ error: 'Укажите название' })
  .trim()
  .min(1, 'Укажите название')
  .max(200, 'Название — не длиннее 200 символов');

const description = z.string().max(5000, 'Описание — не длиннее 5000 символов');

const dueDate = z.string().refine(isDateString, 'Срок — дата в формате ГГГГ-ММ-ДД').nullable();
const dueTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время срока — в формате ЧЧ:ММ')
  .nullable();

const reason = z
  .string({ error: 'Укажите причину' })
  .trim()
  .min(1, 'Укажите причину')
  .max(500, 'Причина — не длиннее 500 символов');

export const CreateTaskInput = z.object({
  title,
  description: description.default(''),
  directionId: id,
  assigneeId: id.nullable().default(null),
  dueDate: dueDate.default(null),
  dueTime: dueTime.default(null),
  priority: z.enum(PRIORITIES).default('normal'),
});
export type CreateTaskInput = z.infer<typeof CreateTaskInput>;

export const SolutionInput = z.object({
  commentId: z.number().int().positive(),
  kind: z.enum(SOLUTION_KINDS, { error: 'Неизвестная пометка' }),
});

export const UpdateTaskInput = z
  .object({
    expectedVersion: z.number({ error: 'Нет версии задачи' }).int().positive(),
    title: title.optional(),
    description: description.optional(),
    directionId: id.optional(),
    assigneeId: id.nullable().optional(),
    dueDate: dueDate.optional(),
    dueTime: dueTime.optional(),
    priority: z.enum(PRIORITIES).optional(),
  })
  .strict();
export type UpdateTaskInput = z.infer<typeof UpdateTaskInput>;

export const StatusInput = z.object({
  status: z.enum(STATUSES, { error: 'Неизвестный статус' }),
  note: z.string().trim().max(500, 'Причина — не длиннее 500 символов').optional(),
  expectedVersion: z.number().int().positive().optional(),
});
export type StatusInput = z.infer<typeof StatusInput>;

// Просьба перенести срок (добавлено 14.12).
export const DueRequestInput = z.object({
  dueDate: z
    .string({ error: 'Укажите новый срок' })
    .refine(isDateString, 'Срок — дата в формате ГГГГ-ММ-ДД'),
  dueTime: dueTime.default(null),
  reason,
});
export type DueRequestInput = z.infer<typeof DueRequestInput>;

export const DueDecisionInput = z.object({
  approve: z.boolean({ error: 'Одобрить или отклонить?' }),
  note: z.string().trim().max(500, 'Причина — не длиннее 500 символов').optional(),
});
export type DueDecisionInput = z.infer<typeof DueDecisionInput>;

export const BlockInput = z.object({ reason });
export type BlockInput = z.infer<typeof BlockInput>;

export const CommentInput = z.object({
  text: z
    .string({ error: 'Напишите комментарий' })
    .trim()
    .min(1, 'Напишите комментарий')
    .max(2000, 'Комментарий — не длиннее 2000 символов'),
});

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Цвет — в формате #RRGGBB');
const topicId = z.number().int().positive('ID топика — положительное число').nullable();

export const DirectionInput = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(60, 'Название — до 60 символов'),
  shortName: z.string().trim().min(1, 'Укажите тег').max(30, 'Тег — до 30 символов'),
  color,
  topicId: topicId.default(null),
});

export const DirectionPatch = z
  .object({
    name: DirectionInput.shape.name.optional(),
    shortName: DirectionInput.shape.shortName.optional(),
    color: color.optional(),
    topicId: topicId.optional(),
    sortOrder: z.number().int().optional(),
    archived: z.boolean().optional(),
  })
  .strict();

const displayName = z.string().trim().min(1, 'Укажите имя').max(40, 'Имя — до 40 символов');
const initials = z.string().trim().min(1, 'Укажите инициалы').max(2, 'Инициалы — 1–2 буквы');

export const MemberInput = z.object({
  id: z
    .number({ error: 'Укажите Telegram ID' })
    .int()
    .positive('Telegram ID — положительное число'),
  displayName,
  initials: initials.optional(),
  role: z.enum(ROLES),
});

export const MemberPatch = z
  .object({
    displayName: displayName.optional(),
    initials: initials.optional(),
    role: z.enum(ROLES).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const ApproveInput = z.object({
  role: z.enum(['member', 'viewer']).default('member'),
  displayName: displayName.optional(),
});

export const MePatch = z
  .object({
    notify: z
      .object({
        assigned: z.boolean(),
        review: z.boolean(),
        returned: z.boolean(),
        due: z.boolean(),
        status: z.boolean(),
        changes: z.boolean(),
        comments: z.boolean(),
      })
      .partial(),
  })
  .strict();

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Время — в формате ЧЧ:ММ');

export const SettingsPatch = z
  .object({
    digest_topic_id: topicId,
    weekly_topic_id: topicId,
    ignored_topic_ids: z.array(z.number().int().positive()),
    digest_time: time,
    weekly_time: time,
    due_reminder_time: time,
    evening_time: time,
    quiet_hours: z.object({ from: time, to: time }),
    done_visible_days: z.number().int().min(1).max(60),
    presence_visible_to_all: z.boolean(),
  })
  .partial()
  .strict();

/** Отметка открытой доски: сколько секунд человек ничего не делал (добавлено 14.12). */
export const PresencePing = z
  .object({
    idleSec: z
      .number()
      .int()
      .min(0)
      .max(366 * 24 * 60 * 60),
  })
  .strict();

export const ArchiveQuery = z.object({
  q: z.string().trim().max(200).optional(),
  direction: z.coerce.number().int().positive().optional(),
  cursor: z.string().max(100).optional(),
});

/** Вход в Mini App: строка initData как есть, без разбора на клиенте. */
export const WebAppLoginInput = z
  .object({ initData: z.string({ error: 'Нет данных входа' }).min(1).max(8192) })
  .strict();

// ── Регулярные задачи (добавлено 10.12) ──

const ScheduleInput = z.discriminatedUnion(
  'kind',
  [
    z.object({ kind: z.literal('daily') }),
    z.object({
      kind: z.literal('weekly'),
      days: z
        .array(z.number().int().min(0).max(6))
        .min(1, 'Выберите хотя бы один день недели')
        .max(7)
        .transform((d) => [...new Set(d)].sort((a, b) => a - b)),
    }),
    z.object({
      kind: z.literal('monthly'),
      day: z.number({ error: 'Укажите число месяца' }).int().min(1).max(31, 'Число — от 1 до 31'),
    }),
  ],
  { error: 'Укажите расписание' },
);

export const RecurringInput = z
  .object({
    title,
    description: description.default(''),
    directionId: id,
    assigneeId: id.nullable().default(null),
    priority: z.enum(PRIORITIES).default('normal'),
    schedule: ScheduleInput,
    createTime: time.default('10:00'),
    dueOffsetDays: z
      .number()
      .int()
      .min(0, 'Срок — от 0 до 60 дней')
      .max(60, 'Срок — от 0 до 60 дней')
      .nullable()
      .default(0),
    dueTime: dueTime.default(null),
    isActive: z.boolean().default(true),
  })
  .strict();
export type RecurringInput = z.infer<typeof RecurringInput>;
