import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { registerAuth } from './auth/plugin.js';
import type { AppContext } from './context.js';
import { ApiError } from './errors.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { boardRoutes } from './routes/board.js';
import { healthRoutes } from './routes/health.js';
import { recurringRoutes } from './routes/recurring.js';
import { taskRoutes } from './routes/tasks.js';
import { registerSecurityHeaders } from './security.js';

export interface AppOptions {
  ctx: AppContext;
  /** Папка собранного фронта. Если её нет (разработка), фронт отдаёт Vite. */
  webDir?: string;
  logger?: boolean;
}

export async function buildApp({
  ctx,
  webDir = resolve('dist/web'),
  logger = true,
}: AppOptions): Promise<FastifyInstance> {
  const { config } = ctx;
  const app = Fastify({
    logger: logger && {
      level: config.LOG_LEVEL,
      // В логи не попадают токены, cookie и initData.
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    trustProxy: true,
  });

  registerSecurityHeaders(app, { hsts: config.NODE_ENV === 'production' });

  app.setErrorHandler<FastifyError>((err, req, reply) => {
    if (err instanceof ApiError) {
      return reply
        .status(err.statusCode)
        .send({ error: { code: err.code, message: err.message, ...err.extra } });
    }
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    const known: Record<number, [string, string]> = {
      400: ['VALIDATION', 'Неверный запрос'],
      404: ['NOT_FOUND', 'Не найдено'],
      413: ['VALIDATION', 'Слишком большой запрос'],
      415: ['VALIDATION', 'Запрос должен быть в формате JSON'],
      429: ['RATE_LIMITED', 'Слишком много попыток, подождите минуту'],
    };
    const [code, message] = known[status] ?? ['INTERNAL', 'Внутренняя ошибка сервера'];
    return reply.status(status >= 500 ? 500 : status).send({ error: { code, message } });
  });

  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, { global: false });
  registerAuth(app, ctx);

  await app.register(healthRoutes, { ctx });
  await app.register(authRoutes, { ctx });
  await app.register(boardRoutes, { ctx });
  await app.register(taskRoutes, { ctx });
  await app.register(recurringRoutes, { ctx });
  await app.register(adminRoutes, { ctx });

  const hasWeb = existsSync(resolve(webDir, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, { root: webDir, wildcard: false });
  }

  app.setNotFoundHandler((req, reply) => {
    const isApi = req.url === '/api' || req.url.startsWith('/api/');
    if (!isApi && hasWeb && req.method === 'GET') {
      return reply.type('text/html').sendFile('index.html');
    }
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Не найдено' } });
  });

  return app;
}
