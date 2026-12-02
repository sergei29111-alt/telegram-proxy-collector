import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { Config } from './config.js';
import { healthRoutes } from './routes/health.js';
import { registerSecurityHeaders } from './security.js';

export interface AppOptions {
  config: Pick<Config, 'NODE_ENV' | 'LOG_LEVEL'>;
  /** Папка собранного фронта. Если её нет (разработка), фронт отдаёт Vite. */
  webDir?: string;
  logger?: boolean;
}

export async function buildApp({
  config,
  webDir = resolve('dist/web'),
  logger = true,
}: AppOptions): Promise<FastifyInstance> {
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
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    reply.status(status).send({
      error: {
        code: status >= 500 ? 'INTERNAL' : (err.code ?? 'BAD_REQUEST'),
        message: status >= 500 ? 'Внутренняя ошибка сервера' : err.message,
      },
    });
  });

  await app.register(healthRoutes);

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
