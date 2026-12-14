// Права — одна функция can(): её вызывают и сервер, и фронт (раздел 7 плана).
import type { Actor, Status } from './types.js';

export type Action =
  | 'board.view'
  | 'task.create'
  | 'task.edit'
  | 'task.block'
  | 'task.comment'
  | 'task.delete'
  | 'task.due'
  | 'task.due_decide'
  | 'task.due_request'
  | 'recurring.create'
  | 'recurring.edit'
  | 'presence.view'
  | 'admin';

export type StatusMove =
  | 'move' // «Новая» ↔ «В работе»
  | 'submit' // на проверку
  | 'accept' // в «Готово»: принять или закрыть
  | 'return' // с проверки обратно
  | 'reopen'; // из «Готово» обратно

interface TaskRef {
  creatorId: number;
  assigneeId?: number | null;
  dueDate?: string | null;
}

const isOwner = (a: Actor) => a.role === 'owner';
const canWrite = (a: Actor) => a.role === 'owner' || a.role === 'member';

export function can(actor: Actor | null | undefined, action: Action, task?: TaskRef): boolean {
  if (!actor) return false;
  switch (action) {
    case 'board.view':
      return true;
    case 'task.create':
    case 'task.edit':
    case 'task.block':
    case 'task.comment':
      return canWrite(actor);
    case 'task.delete':
      return isOwner(actor) || (canWrite(actor) && task?.creatorId === actor.id);
    // Срок (решение владельца 14.12): уже назначенный срок меняют постановщик и владелец,
    // остальные просят перенос. Поставить срок задаче без срока может любой участник.
    case 'task.due':
      return (
        isOwner(actor) || (canWrite(actor) && (task?.creatorId === actor.id || !task?.dueDate))
      );
    case 'task.due_decide':
      return isOwner(actor) || (canWrite(actor) && task?.creatorId === actor.id);
    case 'task.due_request':
      return canWrite(actor) && !!task?.dueDate && !can(actor, 'task.due_decide', task);
    // Регулярные задачи: создают владелец и участники, меняют автор и владелец.
    case 'recurring.create':
      return canWrite(actor);
    case 'recurring.edit':
      return isOwner(actor) || (canWrite(actor) && task?.creatorId === actor.id);
    // Кто сейчас на доске: владелец всегда; всей команде — если владелец включил в настройках.
    case 'presence.view':
      return isOwner(actor);
    case 'admin':
      return isOwner(actor);
  }
}

/** Какой это переход. null — статус не меняется. */
export function statusMove(from: Status, to: Status): StatusMove | null {
  if (from === to) return null;
  if (to === 'done') return 'accept';
  if (from === 'done') return 'reopen';
  if (from === 'review') return 'return';
  if (to === 'review') return 'submit';
  return 'move';
}

/** Можно ли перевести задачу из её статуса в `to`. */
export function canMove(
  actor: Actor | null | undefined,
  task: TaskRef & { status: Status },
  to: Status,
) {
  if (!actor || !canWrite(actor)) return false;
  const move = statusMove(task.status, to);
  if (!move) return false;
  const creator = task.creatorId === actor.id;
  switch (move) {
    case 'move':
    case 'submit':
      return true;
    case 'accept':
    case 'reopen':
      return isOwner(actor) || creator;
    case 'return':
      return isOwner(actor) || creator || task.assigneeId === actor.id;
  }
}

/**
 * Возврат с проверки требует причину. Исключение — исполнитель возвращает свою задачу:
 * ему причина не нужна.
 */
export function returnNeedsNote(actor: Actor, task: TaskRef & { status: Status }, to: Status) {
  return statusMove(task.status, to) === 'return' && task.assigneeId !== actor.id;
}

/** Текст отказа для ответа API и подсказки во фронте. */
export function moveDeniedMessage(actor: Actor, task: { status: Status }, to: Status): string {
  if (actor.role === 'viewer') return 'Наблюдатель не может менять задачи';
  const move = statusMove(task.status, to);
  if (move === 'accept') return 'Принять задачу может постановщик или владелец';
  if (move === 'reopen') return 'Вернуть из «Готово» может постановщик или владелец';
  if (move === 'return') return 'Вернуть с проверки может постановщик, исполнитель или владелец';
  return 'Недостаточно прав';
}
