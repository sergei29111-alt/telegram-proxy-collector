import type { FastifyInstance } from 'fastify';
import type { BotLoginStart } from '../../shared/types.js';
import { pollLogin, startLogin } from '../auth/bot-login.js';
import { LR_COOKIE, SID_COOKIE } from '../auth/plugin.js';
import { deleteSession } from '../auth/sessions.js';
import { loginLinks } from '../bot/links.js';
import type { AppContext } from '../context.js';

export async function authRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  const secure = ctx.config.NODE_ENV === 'production';

  app.post(
    '/api/auth/bot-login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply): Promise<BotLoginStart> => {
      const { id, secret, expiresAt } = startLogin(ctx, req.headers['user-agent'] ?? null);
      reply.setCookie(LR_COOKIE, secret, {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: '/api/auth',
        expires: expiresAt,
      });
      return { id, ...loginLinks(ctx.config.BOT_USERNAME, id), expiresAt: expiresAt.toISOString() };
    },
  );

  app.get('/api/auth/bot-login', { logLevel: 'warn' }, async (req, reply) => {
    const { result, token, expiresAt } = pollLogin(
      ctx,
      req.cookies[LR_COOKIE],
      req.headers['user-agent'] ?? null,
    );
    reply.header('cache-control', 'no-store');
    if (result.status !== 'pending') reply.clearCookie(LR_COOKIE, { path: '/api/auth' });
    if (token && expiresAt) {
      reply.setCookie(SID_COOKIE, token, {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: '/',
        expires: expiresAt,
      });
    }
    return result;
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[SID_COOKIE];
    if (token) deleteSession(ctx, token);
    const auth = req.headers.authorization;
    if (auth?.startsWith('Bearer ')) deleteSession(ctx, auth.slice(7).trim());
    reply.clearCookie(SID_COOKIE, { path: '/' });
    return { ok: true };
  });
}
