// Команды /id, /start и /settings (раздел 8 плана, «Остальные команды»).
import { eq } from 'drizzle-orm';
import { type Bot, InlineKeyboard } from 'grammy';
import { NOTIFY_LABEL, type NotifySettings } from '../../shared/types.js';
import { requestAccess } from '../auth/bot-login.js';
import type { AppContext } from '../context.js';
import { type MemberRow, members } from '../db/schema.js';
import { findMember } from '../services/task-info.js';
import { hasPendingRequest, notifyOwnersAboutAccess } from './access.js';
import { boardKeyboard } from './board.js';
import { topicOf } from './group-tasks.js';
import {
  idText,
  memberStartText,
  NO_ACCESS_TEXT,
  settingsText,
  strangerStartText,
} from './texts.js';

const NOTIFY_COLUMN = {
  assigned: 'notifyAssigned',
  review: 'notifyReview',
  returned: 'notifyReturned',
  due: 'notifyDue',
} as const satisfies Record<keyof NotifySettings, keyof MemberRow>;

type NotifyKey = keyof typeof NOTIFY_COLUMN;
const NOTIFY_CALLBACK = /^notify:(assigned|review|returned|due)$/;

export function settingsKeyboard(m: MemberRow): InlineKeyboard {
  const kb = new InlineKeyboard();
  (Object.keys(NOTIFY_COLUMN) as NotifyKey[]).forEach((key, i) => {
    if (i > 0) kb.row();
    const on = m[NOTIFY_COLUMN[key]];
    kb.text(`${on ? '✅' : '⬜️'} ${NOTIFY_LABEL[key]}`, `notify:${key}`);
  });
  return kb;
}

export function registerCommands(bot: Bot, ctx: AppContext): void {
  // /id — только владельцу, остальным бот молчит.
  bot.command('id', async (c) => {
    const m = c.from ? findMember(ctx, c.from.id) : undefined;
    if (!m?.isActive || m.role !== 'owner') return;
    const topic = c.chat.type === 'private' ? null : topicOf(c.msg);
    await c.reply(idText(c.chat.id, topic));
  });

  const pm = bot.chatType('private');

  // /start без параметра (вход через бота обрабатывается раньше, в login.ts).
  pm.command('start', async (c) => {
    const user = c.from;
    const m = findMember(ctx, user.id);
    if (m?.isActive) {
      // Человек сам нажал Start — бот может писать ему в личку.
      ctx.db
        .update(members)
        .set({ canDm: true, username: user.username ?? null })
        .where(eq(members.id, user.id))
        .run();
      await c.reply(memberStartText(), { reply_markup: boardKeyboard(ctx.config, 'private') });
      return;
    }
    if (m) {
      await c.reply(strangerStartText('disabled', user.id));
      return;
    }
    if (hasPendingRequest(ctx, user.id)) {
      await c.reply(strangerStartText('pending', user.id));
      return;
    }
    requestAccess(ctx, user);
    await c.reply(strangerStartText('requested', user.id));
    await notifyOwnersAboutAccess(ctx, {
      id: user.id,
      firstName: user.first_name,
      lastName: user.last_name ?? null,
      username: user.username ?? null,
    });
  });

  pm.command('settings', async (c) => {
    const m = findMember(ctx, c.from.id);
    if (!m?.isActive) {
      await c.reply(NO_ACCESS_TEXT);
      return;
    }
    await c.reply(settingsText(), { reply_markup: settingsKeyboard(m) });
  });

  bot.callbackQuery(NOTIFY_CALLBACK, async (c) => {
    const key = c.match[1] as NotifyKey;
    const m = findMember(ctx, c.from.id);
    if (!m?.isActive) {
      await c.answerCallbackQuery({ text: NO_ACCESS_TEXT, show_alert: true });
      return;
    }
    const column = NOTIFY_COLUMN[key];
    const updated = ctx.db
      .update(members)
      .set({ [column]: !m[column] })
      .where(eq(members.id, m.id))
      .returning()
      .get();
    await c.answerCallbackQuery({ text: updated[column] ? 'Включено' : 'Выключено' });
    await c.editMessageReplyMarkup({ reply_markup: settingsKeyboard(updated) });
  });
}
