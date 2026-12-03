import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { ArchiveQuery, MePatch } from '../../shared/schemas.js';
import type { Me } from '../../shared/types.js';
import { me, requireMember } from '../auth/plugin.js';
import type { AppContext } from '../context.js';
import { type MemberRow, members } from '../db/schema.js';
import { parse } from '../errors.js';
import { getArchive, getBoard } from '../services/board.js';

function toMe(m: MemberRow, botUsername: string): Me {
  return {
    id: m.id,
    username: m.username,
    displayName: m.displayName,
    initials: m.initials,
    role: m.role,
    canDm: m.canDm,
    notify: {
      assigned: m.notifyAssigned,
      review: m.notifyReview,
      returned: m.notifyReturned,
      due: m.notifyDue,
    },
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
    const row = ctx.db
      .update(members)
      .set({
        notifyAssigned: notify.assigned,
        notifyReview: notify.review,
        notifyReturned: notify.returned,
        notifyDue: notify.due,
      })
      .where(eq(members.id, me(req).id))
      .returning()
      .get();
    return toMe(row, ctx.config.BOT_USERNAME);
  });

  app.get('/api/board', async () => getBoard(ctx));
  // Опрос раз в 5 секунд не засоряет лог.
  app.get('/api/version', { logLevel: 'warn' }, async () => ({ version: ctx.version.get() }));
  app.get('/api/archive', async (req) => getArchive(ctx, parse(ArchiveQuery, req.query)));
}
