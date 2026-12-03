import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';

export async function healthRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  // Docker проверяет здоровье каждые 30 секунд — в лог не пишем.
  app.get('/healthz', { logLevel: 'warn' }, async (_req, reply) => {
    let db = false;
    try {
      db = ctx.sqlite.prepare('SELECT 1 AS ok').get() !== undefined;
    } catch {
      db = false;
    }
    if (!db) reply.status(503);
    return { ok: db, db };
  });
}
