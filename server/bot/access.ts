// Запросы доступа: сообщение владельцам с кнопками [Дать доступ] [Отклонить].
import { and, eq } from 'drizzle-orm';
import { type Bot, InlineKeyboard } from 'grammy';
import type { AppContext } from '../context.js';
import { accessRequests, members } from '../db/schema.js';
import { approveAccess, rejectAccess } from '../services/admin.js';
import { sendDm } from '../services/notify.js';
import { findMember } from '../services/task-info.js';
import { boardKeyboard } from './board.js';
import {
  ACCESS_BUTTON_NO,
  ACCESS_BUTTON_OK,
  accessDecidedText,
  accessGrantedText,
  accessRequestText,
  type PersonInfo,
} from './texts.js';

const ACCESS = /^access:(ok|no):(\d+)$/;

export function hasPendingRequest(ctx: AppContext, tgUserId: number): boolean {
  const row = ctx.db
    .select({ status: accessRequests.status })
    .from(accessRequests)
    .where(eq(accessRequests.tgUserId, tgUserId))
    .get();
  return row?.status === 'pending';
}

/** Сообщение всем владельцам о новом запросе доступа. */
export async function notifyOwnersAboutAccess(ctx: AppContext, person: PersonInfo): Promise<void> {
  const owners = ctx.db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.role, 'owner'), eq(members.isActive, true)))
    .all();
  const keyboard = new InlineKeyboard()
    .text(ACCESS_BUTTON_OK, `access:ok:${person.id}`)
    .text(ACCESS_BUTTON_NO, `access:no:${person.id}`);
  for (const o of owners) {
    await sendDm(ctx, o.id, accessRequestText(person), { reply_markup: keyboard });
  }
}

export function registerAccess(bot: Bot, ctx: AppContext): void {
  bot.callbackQuery(ACCESS, async (c) => {
    const approve = c.match[1] === 'ok';
    const id = Number(c.match[2]);
    const owner = findMember(ctx, c.from.id);
    if (!owner?.isActive || owner.role !== 'owner') {
      await c.answerCallbackQuery({ text: 'Решает только владелец', show_alert: true });
      return;
    }
    const req = ctx.db.select().from(accessRequests).where(eq(accessRequests.tgUserId, id)).get();
    if (!req) {
      await c.answerCallbackQuery({ text: 'Запрос не найден', show_alert: true });
      return;
    }
    const person: PersonInfo = {
      id,
      firstName: req.firstName,
      lastName: req.lastName,
      username: req.username,
    };
    if (req.status !== 'pending') {
      await c.answerCallbackQuery();
      await c.editMessageText(accessDecidedText(person, 'already'));
      return;
    }
    if (approve) {
      approveAccess(ctx, owner, id, { role: 'member' });
      await c.answerCallbackQuery({ text: 'Доступ выдан' });
      await c.editMessageText(accessDecidedText(person, 'approved'));
      await sendDm(ctx, id, accessGrantedText(), {
        reply_markup: boardKeyboard(ctx.config, 'private'),
      });
    } else {
      rejectAccess(ctx, owner, id);
      await c.answerCallbackQuery({ text: 'Запрос отклонён' });
      await c.editMessageText(accessDecidedText(person, 'rejected'));
    }
  });
}
