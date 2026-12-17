// Тексты бота собираются чистыми функциями (правило из CLAUDE.md).
import { formatDueDate, plural } from '../../shared/dates.js';
import {
  type EventType,
  SOLUTION_LABEL,
  type SolutionKind,
  STATUS_LABEL,
  type Status,
} from '../../shared/types.js';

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
  return 'Доступ к доске открыт. Сообщения о задачах бот пишет в группу команды и упоминает вас там.';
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
  return 'Сообщения о задачах бот пишет в группу команды. Когда вас там упоминать, можно выбрать командой /settings или в настройках доски.';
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
  return 'Когда упоминать вас в сообщениях о задачах в группе. Нажмите, чтобы включить или выключить.';
}

export const NO_ACCESS_TEXT =
  'Доступа к доске нет. Нажмите /start, чтобы отправить запрос владельцу.';

// ── Сообщения о задачах в группе (решение владельца 10.12: всё в топик дайджеста) ──
// Тексты здесь — обычный текст; HTML и упоминания добавляет notify.ts.

const QUOTE_MAX = 1500;
const clip = (s: string) => (s.length > QUOTE_MAX ? `${s.slice(0, QUOTE_MAX)}…` : s);

/** Новая задача с доски или по расписанию. Исполнителя notify.ts добавит строкой с упоминанием. */
export function taskAnnouncedText(t: TaskCardInfo, by: string, scheduled: boolean): string {
  return [
    `${scheduled ? '🔁 Задача по расписанию' : '🆕 Новая задача'} #${t.id}: ${t.title}`,
    taskMetaLine({ ...t, assignee: null }),
    `От: ${by}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export interface SolutionNote {
  kind: SolutionKind;
  text: string;
}

/** «📌 Выполнено: текст» — когда статус сменили через «Выполнено». */
const solutionLine = (s: SolutionNote | undefined) =>
  s && (s.text ? `📌 ${SOLUTION_LABEL[s.kind]}: ${clip(s.text)}` : `📌 ${SOLUTION_LABEL[s.kind]}`);

export function reviewText(t: TaskCardInfo, by: string, solution?: SolutionNote): string {
  return [
    `Задача #${t.id} ждёт проверки: ${t.title}`,
    taskMetaLine(t),
    solutionLine(solution),
    `От: ${by}`,
  ]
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

// ── Остальные события задачи (решение владельца 10.12) ──

type TaskRef = { id: number; title: string };

export function statusChangedText(
  t: TaskRef,
  by: string,
  from: Status,
  to: Status,
  note: string | null,
  solution?: SolutionNote,
  /** Сколько задача была в работе: «1 д 3 ч». Только для закрытия. */
  worked?: string | null,
): string {
  const taken = from === 'new' && to === 'in_progress';
  const head = taken
    ? `Задачу #${t.id} взяли в работу: ${t.title}`
    : to === 'done'
      ? `Задачу #${t.id} закрыли: ${t.title}`
      : from === 'done'
        ? `Задачу #${t.id} снова открыли: ${t.title}`
        : `Задача #${t.id}: ${t.title}`;
  return [
    head,
    !taken && to !== 'done' && `Статус: ${STATUS_LABEL[from]} → ${STATUS_LABEL[to]}`,
    note && `Причина: ${note}`,
    solutionLine(solution),
    to === 'done' && worked && `⏱ В работе: ${worked}`,
    `От: ${by}`,
  ]
    .filter(Boolean)
    .join('\n');
}

// ── Перенос срока (добавлено 14.12) ──

export const DUE_APPROVE_BUTTON = '✅ Одобрить';
export const DUE_REJECT_BUTTON = '❌ Отклонить';

const dueRequestLines = (t: TaskRef, by: string, from: string, to: string, reason: string) => [
  `⏳ Просьба перенести срок — задача #${t.id}: ${t.title}`,
  `Срок: ${from} → ${to}`,
  reason && `Причина: ${clip(reason)}`,
  `От: ${by}`,
];

/** Просьба о переносе: в «Задачник» с кнопками для постановщика или владельца. */
export function dueRequestText(
  t: TaskRef,
  by: string,
  from: string,
  to: string,
  reason: string,
): string {
  return dueRequestLines(t, by, from, to, reason).filter(Boolean).join('\n');
}

/** То же сообщение, когда просьбу решили или она стала не нужна: без кнопок, с итогом. */
export function dueRequestClosedText(
  t: TaskRef,
  by: string,
  from: string,
  to: string,
  reason: string,
  result: string,
): string {
  return [...dueRequestLines(t, by, from, to, reason).filter(Boolean), '', result].join('\n');
}

export function dueDecidedText(
  t: TaskRef,
  by: string,
  approved: boolean,
  from: string,
  to: string,
  note: string | null,
): string {
  return (
    approved
      ? [`✅ Перенос срока одобрен — задача #${t.id}: ${t.title}`, `Срок: ${from} → ${to}`]
      : [
          `❌ Перенос срока отклонён — задача #${t.id}: ${t.title}`,
          `Срок остаётся: ${from}`,
          note && `Причина: ${note}`,
        ]
  )
    .concat(`От: ${by}`)
    .filter(Boolean)
    .join('\n');
}

/** Подсказка к «#перенос». */
export function dueRequestHintText(): string {
  return [
    'Ответьте на сообщение задачи: #перенос 20.12 причина. Можно со временем: #перенос 20.12 15:00 причина.',
    'Можно указать номер задачи: #перенос #123 20.12 причина',
  ].join('\n');
}

export function dueRequestSentText(t: TaskRef, to: string): string {
  return `⏳ Просьба перенести срок задачи #${t.id} на ${to} отправлена постановщику`;
}

export interface ChangeEventView {
  type: EventType;
  from?: string | number | null;
  to?: string | number | null;
}

export interface ChangeNames {
  direction: (id: number) => string;
  member: (id: number) => string;
}

/** «2026-12-10 15:00» → «10.12 15:00»; нет срока — «без срока». */
const dueLabel = (v: string | number | null | undefined) => {
  if (v === null || v === undefined) return 'без срока';
  const [date = '', time] = String(v).split(' ');
  return formatDueDate(date, time);
};

/** Строки «что изменилось» для уведомления о правке задачи. */
export function changeLines(events: ChangeEventView[], names: ChangeNames): string[] {
  const id = (v: string | number | null | undefined) =>
    v === null || v === undefined ? null : Number(v);
  const lines: string[] = [];
  for (const e of events) {
    if (e.type === 'title') lines.push(`Название: «${e.from}» → «${e.to}»`);
    if (e.type === 'description') lines.push('Описание обновлено');
    if (e.type === 'direction') {
      lines.push(
        `Направление: ${names.direction(id(e.from) ?? 0)} → ${names.direction(id(e.to) ?? 0)}`,
      );
    }
    if (e.type === 'assignee') {
      const who = (v: number | null) => (v === null ? 'нет' : names.member(v));
      lines.push(`Исполнитель: ${who(id(e.from))} → ${who(id(e.to))}`);
    }
    if (e.type === 'due') lines.push(`Срок: ${dueLabel(e.from)} → ${dueLabel(e.to)}`);
    if (e.type === 'priority') lines.push(e.to === 'urgent' ? 'Стала срочной' : 'Срочность снята');
  }
  return lines;
}

export function taskEditedText(t: TaskRef, by: string, changes: string[]): string {
  return [`Задачу #${t.id} изменили: ${t.title}`, ...changes, `От: ${by}`].join('\n');
}

export function blockedText(t: TaskRef, by: string, reason: string): string {
  return [`Задачу #${t.id} заблокировали: ${t.title}`, `Причина: ${reason}`, `От: ${by}`].join(
    '\n',
  );
}

export function unblockedText(t: TaskRef, by: string): string {
  return [`С задачи #${t.id} сняли блокировку: ${t.title}`, `От: ${by}`].join('\n');
}

export function commentText(t: TaskRef, by: string, text: string): string {
  return [`Комментарий к задаче #${t.id}: ${t.title}`, `${by}: ${clip(text)}`].join('\n');
}

export function solutionPinnedText(t: TaskRef, by: string, kind: SolutionKind, text: string) {
  return [
    `📌 ${SOLUTION_LABEL[kind]} в задаче #${t.id}: ${t.title}`,
    text && clip(text),
    `От: ${by}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function solutionUnpinnedText(t: TaskRef, by: string, kind: SolutionKind): string {
  return [`«${SOLUTION_LABEL[kind]}» откреплено в задаче #${t.id}: ${t.title}`, `От: ${by}`].join(
    '\n',
  );
}

export function deletedText(t: TaskRef, by: string): string {
  return [`Задачу #${t.id} удалили: ${t.title}`, `От: ${by}`].join('\n');
}

/** Ответ в группе на сообщение, из которого создали задачу. */
export function taskClosedGroupText(t: TaskRef): string {
  return `✅ Задача #${t.id} закрыта: ${t.title}`;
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
    'Решение уже есть в чате — ответьте на него: #решение #123',
  ].join('\n');
}

export function taskNotFoundText(id: number): string {
  return `Задачи #${id} нет на доске`;
}

// ── Прикреплённые сообщения (добавлено 17.12) ──

const messagesWord = (n: number) => plural(n, ['сообщение', 'сообщения', 'сообщений']);

export function attachedText(t: { id: number; title: string }, count: number): string {
  const what =
    count === 1 ? 'Сообщение прикреплено' : `Прикреплено ${count} ${messagesWord(count)}`;
  return `📎 ${what} к задаче #${t.id}: ${t.title}`;
}

export function attachDuplicateText(id: number): string {
  return `Это сообщение уже прикреплено к задаче #${id}`;
}

export function attachHintText(): string {
  return [
    'Чтобы прикрепить сообщение к задаче, ответьте на него номером задачи: #123',
    'Или перешлите сообщение боту в личку.',
  ].join('\n');
}

export const ATTACH_EMPTY_TEXT = 'В этом сообщении нечего прикрепить';
export const ATTACH_DENIED_TEXT = 'Прикреплять сообщения могут участники доски';

/** Личка: переслали сообщения, а задачу не назвали. */
export function attachAskText(count: number, hasChoices: boolean): string {
  const what = count === 1 ? 'пересланное сообщение' : `${count} ${messagesWord(count)}`;
  return [
    `К какой задаче прикрепить ${what}?`,
    hasChoices ? 'Выберите или напишите номер задачи: 123' : 'Напишите номер задачи: 123',
  ].join('\n');
}

/** Личка: назвали задачу, а пересланных сообщений нет. */
export function attachWaitText(t: { id: number; title: string }): string {
  return `Перешлите сюда сообщения — прикреплю их к задаче #${t.id}: ${t.title}`;
}

export const ATTACH_STALE_TEXT = 'Пересланные сообщения устарели — перешлите их ещё раз';
