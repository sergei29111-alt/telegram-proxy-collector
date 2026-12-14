// Проверки для всех /api: формат запроса, Origin для cookie-сессий, сессия участника.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from '../context.js';
import type { MemberRow } from '../db/schema.js';
import { ApiError } from '../errors.js';
import { resolveSession } from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    member: MemberRow | null;
    sessionToken: string | null;
  }
}

export const SID_COOKIE = 'sid';
export const LR_COOKIE = 'lr';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  return h?.startsWith('Bearer ') ? h.slice(7).trim() || null : null;
}

export function allowedOrigin(ctx: AppContext, req: FastifyRequest): string {
  if (ctx.config.PUBLIC_URL) return new URL(ctx.config.PUBLIC_URL).origin;
  return `${req.protocol}://${req.host}`;
}

export function registerAuth(app: FastifyInstance, ctx: AppContext): void {
  app.decorateRequest('member', null);
  app.decorateRequest('sessionToken', null);

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    if (!MUTATING.has(req.method)) return;

    const type = req.headers['content-type'] ?? '';
    if (!type.toLowerCase().startsWith('application/json')) {
      throw new ApiError('VALIDATION', 'Запрос должен быть в формате JSON');
    }
    // Cookie-сессия: защита от запросов с чужих сайтов.
    if (!bearer(req) && req.headers.origin !== allowedOrigin(ctx, req)) {
      throw new ApiError('FORBIDDEN', 'Запрос с чужого сайта отклонён');
    }
  });
}

/** preHandler: нужен вошедший активный участник. */
export function requireMember(ctx: AppContext) {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    const token = bearer(req) ?? req.cookies[SID_COOKIE] ?? null;
    const member = token ? resolveSession(ctx, token) : null;
    if (!member || !token) throw new ApiError('UNAUTHORIZED', 'Нужно войти');
    req.member = member;
    req.sessionToken = token;
  };
}

/** Участник из запроса после requireMember. */
export function me(req: FastifyRequest): MemberRow {
  if (!req.member) throw new ApiError('UNAUTHORIZED', 'Нужно войти');
  return req.member;
}
