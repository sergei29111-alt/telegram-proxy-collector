import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { ArchiveQuery, MePatch } from '../../shared/schemas.js';
import type { Me, NotifySettings } from '../../shared/types.js';
import { me, requireMember } from '../auth/plugin.js';
import { dmWelcomeText } from '../bot/texts.js';
import type { AppContext } from '../context.js';
import { type MemberRow, members } from '../db/schema.js';
import { ApiError, parse } from '../errors.js';
import { getArchive, getBoard } from '../services/board.js';
import { NOTIFY_COLUMN, notifySettingsOf } from '../services/notify.js';

export function toMe(m: MemberRow, botUsername: string): Me {
  return {
    id: m.id,
    username: m.username,
    displayName: m.displayName,
    initials: m.initials,
    role: m.role,
    canDm: m.canDm,
    notify: notifySettingsOf(m),
    botUsername,
  };
}

export async function boardRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  app.addHook('preHandler', requireMember(ctx));
  app.addHook('onSend', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
  });

  app.get('/api/me', async (req) => toMe(me(req), ctx.config.BOT_USERNAME));

  app.patch('/api/me', async (req) => {
    const { notify } = parse(MePatch, req.body);
    const set = Object.fromEntries(
      Object.entries(notify)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [NOTIFY_COLUMN[k as keyof NotifySettings], v]),
    );
    if (Object.keys(set).length === 0) return toMe(me(req), ctx.config.BOT_USERNAME);
    const row = ctx.db
      .update(members)
      .set(set)
      .where(eq(members.id, me(req).id))
      .returning()
      .get();
    return toMe(row, ctx.config.BOT_USERNAME);
  });

  // Бот пробует написать в личку: получилось — уведомления включены (раздел 8 плана).
  app.post('/api/me/dm-check', async (req) => {
    const member = me(req);
    if (!ctx.telegram) throw new ApiError('INTERNAL', 'Бот сейчас недоступен, попробуйте позже');
    let canDm: boolean;
    try {
      await ctx.telegram.sendMessage(member.id, dmWelcomeText());
      canDm = true;
    } catch (e) {
      const code = (e as { error_code?: number }).error_code;
      if (code !== 403 && code !== 400) {
        throw new ApiError('INTERNAL', 'Telegram не ответил, попробуйте через минуту');
      }
      canDm = false;
    }
    ctx.db.update(members).set({ canDm }).where(eq(members.id, member.id)).run();
    return { canDm };
  });

  app.get('/api/board', async () => getBoard(ctx));
  // Опрос раз в 5 секунд не засоряет лог.
  app.get('/api/version', { logLevel: 'warn' }, async () => ({ version: ctx.version.get() }));
  app.get('/api/archive', async (req) => getArchive(ctx, parse(ArchiveQuery, req.query)));
}
