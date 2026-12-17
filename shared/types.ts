// Общие типы фронта, сервера и бота.

export const STATUSES = ['new', 'in_progress', 'review', 'done'] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  new: 'Новая',
  in_progress: 'В работе',
  review: 'На проверке',
  done: 'Готово',
};

/** Заголовки колонок и вкладок. */
export const COLUMN_LABEL: Record<Status, string> = {
  new: 'Новые',
  in_progress: 'В работе',
  review: 'На проверке',
  done: 'Готово',
};

export const ROLES = ['owner', 'member', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Владелец',
  member: 'Участник',
  viewer: 'Наблюдатель',
};

export const PRIORITIES = ['normal', 'urgent'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const EVENT_TYPES = [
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
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Минимум, который нужен функции прав. */
export interface Actor {
  id: number;
  role: Role;
}

export interface Member {
  id: number;
  username: string | null;
  displayName: string;
  initials: string;
  role: Role;
  isActive: boolean;
}

export interface Direction {
  id: number;
  name: string;
  shortName: string;
  color: string;
  topicId: number | null;
  sortOrder: number;
  isDefault: boolean;
  archivedAt: string | null;
}

export const SOLUTION_KINDS = ['solution', 'done'] as const;
export type SolutionKind = (typeof SOLUTION_KINDS)[number];

export const SOLUTION_LABEL: Record<SolutionKind, string> = {
  solution: 'Решение',
  done: 'Выполнено',
};

/** Начало служебных заметок о закреплении: такие комментарии закрепить нельзя. */
export const PIN_NOTE_PREFIX = '📌 ';
/** Начало служебных заметок о просьбе перенести срок (добавлено 14.12). */
export const DUE_NOTE_PREFIX = '⏳ ';
/** Начало служебных заметок о прикреплённых сообщениях (добавлено 17.12). */
export const ATTACH_NOTE_PREFIX = '📎 ';

const SERVICE_NOTE_PREFIXES = [PIN_NOTE_PREFIX, DUE_NOTE_PREFIX, ATTACH_NOTE_PREFIX];

export function canPinNote(note: string | null): note is string {
  return !!note && !SERVICE_NOTE_PREFIXES.some((p) => note.startsWith(p));
}

/** Время в работе (добавлено 14.12): считается только в статусе «В работе». */
export interface TaskWork {
  /** Секунды в «В работе» за прошлые отрезки. */
  seconds: number;
  /** Начало текущего отрезка; null — сейчас задача не в работе. */
  since: string | null;
}

/** Просьба перенести срок (добавлено 14.12). Решают постановщик или владелец. */
export interface DueRequest {
  date: string;
  /** 'HH:MM' по Москве; null — до конца дня. */
  time: string | null;
  reason: string;
  byId: number;
  at: string;
}

/** Закреплённое решение задачи. */
export interface TaskSolution {
  kind: SolutionKind;
  text: string;
  /** Ссылка на сообщение в Telegram; у отмеченного комментария — null. */
  url: string | null;
  byId: number | null;
  at: string;
}

/** Сообщение из Telegram, прикреплённое к задаче (добавлено 17.12). */
export interface TaskAttachment {
  id: number;
  /** Ссылка на сообщение; у пересланного боту сообщения из группы — null. */
  url: string | null;
  /** Telegram ID автора, если известен: у участника доски совпадает с его ID. */
  authorId: number | null;
  authorName: string;
  text: string;
  /** Что ещё было в сообщении: «Фото», «Файл: прайс.xlsx». */
  media: string | null;
  /** Когда сообщение написали. */
  sentAt: string;
  addedBy: number;
  addedAt: string;
}

export interface Task {
  id: number;
  title: string;
  description: string;
  status: Status;
  directionId: number;
  assigneeId: number | null;
  creatorId: number;
  dueDate: string | null;
  /** Время срока 'HH:MM' по Москве; null — до конца дня. Без даты не бывает. */
  dueTime: string | null;
  priority: Priority;
  isBlocked: boolean;
  blockedReason: string | null;
  sourceUrl: string | null;
  solution: TaskSolution | null;
  /** Создана по расписанию из регулярной задачи (добавлено 10.12). */
  recurringId: number | null;
  /** null — задачу ещё не брали в работу. */
  work: TaskWork | null;
  /** Просьба перенести срок, которую ещё не решили. */
  dueRequest: DueRequest | null;
  /** Сколько сообщений прикреплено. */
  attachmentCount: number;
  createdAt: string;
  updatedAt: string;
  doneAt: string | null;
  version: number;
}

/** Расписание регулярной задачи. Дни недели — как Date.getDay(): 0 — воскресенье. */
export type Schedule =
  | { kind: 'daily' }
  | { kind: 'weekly'; days: number[] }
  | { kind: 'monthly'; day: number };

/** Регулярная задача: образец, по которому бот создаёт задачи по расписанию. */
export interface RecurringTask {
  id: number;
  title: string;
  description: string;
  directionId: number;
  assigneeId: number | null;
  priority: Priority;
  schedule: Schedule;
  /** Когда создавать задачу, 'HH:MM' по Москве. */
  createTime: string;
  /** Срок: через сколько дней после создания; null — без срока. */
  dueOffsetDays: number | null;
  dueTime: string | null;
  isActive: boolean;
  creatorId: number;
  createdAt: string;
}

export interface TaskEvent {
  id: number;
  actorId: number | null;
  at: string;
  type: EventType;
  fromValue: string | null;
  toValue: string | null;
  note: string | null;
}

export interface NotifySettings {
  assigned: boolean;
  review: boolean;
  returned: boolean;
  due: boolean;
  status: boolean;
  changes: boolean;
  comments: boolean;
}

/** Подписи уведомлений: на доске и в /settings бота. */
export const NOTIFY_LABEL: Record<keyof NotifySettings, string> = {
  assigned: 'Меня назначили исполнителем',
  review: 'Моя задача ушла на проверку',
  returned: 'Мою задачу вернули с проверки',
  due: 'Срок моей задачи — завтра',
  status: 'Сменился статус моей задачи',
  changes: 'Мою задачу изменили: срок, название, блокировка',
  comments: 'Комментарии и решения в моих задачах',
};

export interface Me {
  id: number;
  username: string | null;
  displayName: string;
  initials: string;
  role: Role;
  canDm: boolean;
  notify: NotifySettings;
  botUsername: string;
}

export interface BoardResponse {
  version: string;
  today: string;
  doneVisibleDays: number;
  tasks: Task[];
  directions: Direction[];
  members: Member[];
}

/** Где открыта доска: в браузере или в Telegram (добавлено 14.12). */
export type PresenceVia = 'web' | 'miniapp';

export interface PresenceEntry {
  memberId: number;
  /** Доска открыта, и человек что-то делал на ней в последние минуты. */
  online: boolean;
  via: PresenceVia | null;
  /** Последнее действие на доске; null — ещё не заходил(а). */
  lastSeenAt: string | null;
}

export interface PresenceResponse {
  /** false — присутствие видит только владелец, а для всей команды оно выключено. */
  visible: boolean;
  members: PresenceEntry[];
}

export interface TaskDetails {
  task: Task;
  events: TaskEvent[];
  /** Прикреплённые сообщения по времени написания. */
  attachments: TaskAttachment[];
}

export interface ArchiveResponse {
  tasks: Task[];
  nextCursor: string | null;
}

export interface AccessRequest {
  tgUserId: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
}

export interface BotLoginStart {
  id: string;
  tgUrl: string;
  httpsUrl: string;
  expiresAt: string;
}

export type BotLoginStatus =
  | { status: 'pending' }
  | { status: 'approved' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'no_access'; tgUserId: number };

export interface Settings {
  timezone: string;
  group_chat_id: number | null;
  digest_topic_id: number | null;
  weekly_topic_id: number | null;
  ignored_topic_ids: number[];
  digest_time: string;
  weekly_time: string;
  due_reminder_time: string;
  /** Пн–пт: список задач, не взятых в работу, в топик дайджеста. */
  evening_time: string;
  quiet_hours: { from: string; to: string };
  done_visible_days: number;
  /** Кто сейчас на доске: false — видит только владелец, true — вся команда (добавлено 14.12). */
  presence_visible_to_all: boolean;
}

export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'NO_ACCESS'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL';

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; tgUserId?: number };
}

export interface WebAppLoginResponse {
  token: string;
  me: Me;
}
