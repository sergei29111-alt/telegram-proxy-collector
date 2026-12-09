// Кнопки под сообщением «Задача создана»: выбор направления и отмена в течение 10 минут.
import type { Bot } from 'grammy';
import { can } from '../../shared/permissions.js';
import type { Task } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { ApiError } from '../errors.js';
import { cardInfo, findMember } from '../services/task-info.js';
import { deleteTask, getTaskDetails, updateTask } from '../services/tasks.js';
import { isDefaultDirection, taskKeyboard } from './group-tasks.js';
import {
  CANCEL_DENIED_TEXT,
  CANCEL_LATE_TEXT,
  TASK_GONE_TEXT,
  taskCanceledText,
  taskCreatedText,
} from './texts.js';

export const CANCEL_WINDOW_MS = 10 * 60 * 1000;

const DIR = /^dir:(\d+):(\d+)$/;
const CANCEL = /^cancel:(\d+)$/;

function loadTask(ctx: AppContext, id: number): Task | null {
  try {
    return getTaskDetails(ctx, id).task;
  } catch {
    return null;
  }
}

function activeMember(ctx: AppContext, id: number) {
  const m = findMember(ctx, id);
  return m?.isActive ? m : null;
}

export function registerTaskButtons(bot: Bot, ctx: AppContext): void {
  bot.callbackQuery(DIR, async (c) => {
    const taskId = Number(c.match[1]);
    const directionId = Number(c.match[2]);
    const actor = activeMember(ctx, c.from.id);
    if (!actor || !can(actor, 'task.edit')) {
      await c.answerCallbackQuery({ text: 'Нет прав менять задачи', show_alert: true });
      return;
    }
    const task = loadTask(ctx, taskId);
    if (!task) {
      await c.answerCallbackQuery({ text: TASK_GONE_TEXT, show_alert: true });
      return;
    }
    let updated: Task;
    try {
      updated = updateTask(ctx, actor, taskId, { expectedVersion: task.version, directionId });
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      await c.answerCallbackQuery({ text: e.message, show_alert: true });
      return;
    }
    const info = cardInfo(ctx, updated);
    await c.answerCallbackQuery({ text: `Направление: ${info.direction}` });
    await c.editMessageText(taskCreatedText(info), {
      reply_markup: taskKeyboard(ctx, updated, isDefaultDirection(ctx, updated.directionId)),
    });
  });

  bot.callbackQuery(CANCEL, async (c) => {
    const taskId = Number(c.match[1]);
    const task = loadTask(ctx, taskId);
    if (!task) {
      await c.answerCallbackQuery({ text: TASK_GONE_TEXT, show_alert: true });
      return;
    }
    const actor = activeMember(ctx, c.from.id);
    if (!actor || !can(actor, 'task.delete', task)) {
      await c.answerCallbackQuery({ text: CANCEL_DENIED_TEXT, show_alert: true });
      return;
    }
    if (ctx.now().getTime() - Date.parse(task.createdAt) > CANCEL_WINDOW_MS) {
      await c.answerCallbackQuery({ text: CANCEL_LATE_TEXT, show_alert: true });
      return;
    }
    deleteTask(ctx, actor, taskId);
    await c.answerCallbackQuery({ text: 'Задача отменена' });
    await c.editMessageText(taskCanceledText(task));
  });
}
