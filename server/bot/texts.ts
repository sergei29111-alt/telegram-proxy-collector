// Тексты бота собираются чистыми функциями (правило из CLAUDE.md).
import { formatDueDate } from '../../shared/dates.js';
import { SOLUTION_LABEL, type SolutionKind, type Status } from '../../shared/types.js';

export function startReply(): string {
  return 'Бот работает';
}

export function loginConfirmText(device: string): string {
  return [
    `Вход в доску задач с устройства: ${device}.`,
    '',
    'Если это вы только что нажали «Войти» — подтвердите.',
  ].join('\n');
}

export const LOGIN_BUTTON_OK = 'Войти';
export const LOGIN_BUTTON_NO = 'Это не я';

export function loginResultText(
  result: 'approved' | 'no_access' | 'denied' | 'expired',
  tgUserId: number,
): string {
  switch (result) {
    case 'approved':
      return 'Вход подтверждён. Вернитесь в браузер — доска откроется сама.';
    case 'no_access':
      return `Доступа пока нет, запрос отправлен владельцу.\nВаш Telegram ID: ${tgUserId}`;
    case 'denied':
      return 'Вход отменён. Если это были не вы — просто не обращайте внимания.';
    case 'expired':
      return 'Ссылка для входа устарела. Нажмите «Войти через Telegram» на сайте ещё раз.';
  }
}

/** Приветствие после включения уведомлений в Mini App (проверка, что бот может писать в личку). */
export function dmWelcomeText(): string {
  return [
    'Уведомления включены.',
    '',
    'Сюда придут задачи, которые вам назначили, возвраты с проверки и напоминания о сроках. Что присылать, можно выбрать в настройках доски.',
  ].join('\n');
}

export function boardButtonText(): string {
  return 'Доска задач команды';
}

export const OPEN_BOARD_BUTTON = 'Открыть доску';

// ── Задачи из сообщений группы ──

export const NO_RIGHTS_TEXT = 'Нет прав создавать задачи';
export const IGNORED_TOPIC_TEXT = 'В этом топике задачи не создаются';

export function taskHintText(): string {
  return [
    'Напишите задачу после команды или ответьте командой на сообщение. Например:',
    '/task @dasha инфографика для 3 новых SKU до 05.12 срочно',
  ].join('\n');
}

export interface TaskCardInfo {
  id: number;
  title: string;
  direction: string;
  assignee: string | null;
  dueDate: string | null;
  dueTime: string | null;
  urgent: boolean;
}

/** «Инфографика · Даша · до 05.12 · срочно» */
export function taskMetaLine(t: TaskCardInfo): string {
  return [
    t.direction,
    t.assignee,
    t.dueDate && `до ${formatDueDate(t.dueDate, t.dueTime)}`,
    t.urgent && 'срочно',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function taskCreatedText(t: TaskCardInfo, unknownMention: string | null = null): string {
  const lines = [`Задача #${t.id} создана: ${t.title}`, taskMetaLine(t)];
  if (unknownMention) lines.push(`${unknownMention} нет на доске`);
  return lines.join('\n');
}

export function taskCanceledText(t: Pick<TaskCardInfo, 'id' | 'title'>): string {
  return `Задача #${t.id} отменена: ${t.title}`;
}

export const OPEN_TASK_BUTTON = 'Открыть';
export const CANCEL_TASK_BUTTON = 'Отменить';

// ── Запросы доступа ──

export interface PersonInfo {
  id: number;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
}

export function personName(p: PersonInfo): string {
  const name = [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Без имени';
  return p.username ? `${name} (@${p.username})` : name;
}

export function accessRequestText(p: PersonInfo): string {
  return [`Запрос доступа к доске: ${personName(p)}`, `Telegram ID: ${p.id}`].join('\n');
}

export const ACCESS_BUTTON_OK = 'Дать доступ';
export const ACCESS_BUTTON_NO = 'Отклонить';

export function accessDecidedText(
  p: PersonInfo,
  decision: 'approved' | 'rejected' | 'already',
): string {
  switch (decision) {
    case 'approved':
      return `Доступ выдан: ${personName(p)}, роль «участник». Роль можно поменять в настройках доски.`;
    case 'rejected':
      return `Запрос отклонён: ${personName(p)}`;
    case 'already':
      return `Запрос уже рассмотрен: ${personName(p)}`;
  }
}

export function accessGrantedText(): string {
  return 'Доступ к доске открыт. Уведомления о ваших задачах будут приходить сюда.';
}

// ── Кнопки под задачей ──

export const CANCEL_LATE_TEXT = 'Удалите задачу на доске';
export const CANCEL_DENIED_TEXT = 'Отменить может постановщик или владелец';
export const TASK_GONE_TEXT = 'Задача уже удалена';

// ── Команды ──

export function idText(chatId: number, topic: number | null): string {
  const lines = [`ID чата: ${chatId}`];
  if (topic !== null) lines.push(`ID топика: ${topic}${topic === 1 ? ' (General)' : ''}`);
  return lines.join('\n');
}

export function memberStartText(): string {
  return 'Уведомления будут приходить сюда. Что присылать, можно выбрать командой /settings или в настройках доски.';
}

export function strangerStartText(
  state: 'requested' | 'pending' | 'disabled',
  tgUserId: number,
): string {
  switch (state) {
    case 'requested':
      return `Доступа к доске пока нет, запрос отправлен владельцу.\nВаш Telegram ID: ${tgUserId}`;
    case 'pending':
      return `Запрос доступа уже отправлен владельцу.\nВаш Telegram ID: ${tgUserId}`;
    case 'disabled':
      return 'Доступ к доске отключён. Если это ошибка, напишите владельцу.';
  }
}

export function settingsText(): string {
  return 'Какие уведомления присылать в личку. Нажмите, чтобы включить или выключить.';
}

export const NO_ACCESS_TEXT =
  'Доступа к доске нет. Нажмите /start, чтобы отправить запрос владельцу.';

// ── Личные уведомления ──

export function assignedText(t: TaskCardInfo, by: string): string {
  return [
    `Вам назначена задача #${t.id}: ${t.title}`,
    taskMetaLine({ ...t, assignee: null }),
    `От: ${by}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function reviewText(t: TaskCardInfo, by: string): string {
  return [`Задача #${t.id} ждёт проверки: ${t.title}`, taskMetaLine(t), `От: ${by}`]
    .filter(Boolean)
    .join('\n');
}

export function returnedText(t: TaskCardInfo, by: string, reason: string | null): string {
  return [
    `Задачу #${t.id} вернули с проверки: ${t.title}`,
    reason && `Причина: ${reason}`,
    `От: ${by}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function dueTomorrowText(t: TaskCardInfo): string {
  return [`Завтра срок задачи #${t.id}: ${t.title}`, taskMetaLine({ ...t, assignee: null })].join(
    '\n',
  );
}

// ── Решение и «Выполнено» ──

export function solutionAttachedText(
  t: { id: number; title: string },
  kind: SolutionKind,
  moved: Status | null,
): string {
  const lines = [`📌 ${SOLUTION_LABEL[kind]} — задача #${t.id}: ${t.title}`];
  if (moved === 'review') lines.push('Задача отправлена на проверку постановщику');
  if (moved === 'done') lines.push('Задача закрыта');
  return lines.join('\n');
}

export function solutionHintText(): string {
  return [
    'Ответьте на сообщение задачи и напишите #решение или #выполнено с текстом, файлом или ссылкой.',
    'Можно указать номер задачи: #решение #123 текст',
  ].join('\n');
}

export function taskNotFoundText(id: number): string {
  return `Задачи #${id} нет на доске`;
}
