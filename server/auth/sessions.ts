// Сессии: токен — 32 случайных байта, в базе только sha256 от него.
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { loginRequests, type MemberRow, members, sessions } from '../db/schema.js';

export const WEB_SESSION_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
/** Продлеваем браузерную сессию не чаще раза в час, чтобы не писать в базу на каждый опрос. */
const TOUCH_EVERY = 60 * 60 * 1000;

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function createSession(
  ctx: AppContext,
  memberId: number,
  kind: 'web' | 'miniapp',
  userAgent: string | null,
): { token: string; expiresAt: Date } {
  const token = newToken();
  const now = ctx.now();
  const expiresAt = new Date(now.getTime() + (kind === 'web' ? WEB_SESSION_DAYS : 1) * DAY);
  ctx.db
    .insert(sessions)
    .values({
      tokenHash: sha256(token),
      memberId,
      kind,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      lastUsedAt: now.toISOString(),
      userAgent: userAgent?.slice(0, 300) ?? null,
    })
    .run();
  return { token, expiresAt };
}

/** Активный участник по токену или null. Браузерная сессия продлевается при использовании. */
export function resolveSession(ctx: AppContext, token: string): MemberRow | null {
  const now = ctx.now();
  const row = ctx.db
    .select({ s: sessions, m: members })
    .from(sessions)
    .innerJoin(members, eq(members.id, sessions.memberId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, now.toISOString())))
    .get();
  if (!row || !row.m.isActive) return null;

  if (now.getTime() - Date.parse(row.s.lastUsedAt) > TOUCH_EVERY) {
    const set: Partial<typeof sessions.$inferInsert> = { lastUsedAt: now.toISOString() };
    if (row.s.kind === 'web') {
      set.expiresAt = new Date(now.getTime() + WEB_SESSION_DAYS * DAY).toISOString();
    }
    ctx.db.update(sessions).set(set).where(eq(sessions.tokenHash, row.s.tokenHash)).run();
    ctx.db
      .update(members)
      .set({ lastSeenAt: now.toISOString() })
      .where(eq(members.id, row.m.id))
      .run();
  }
  return row.m;
}

export function deleteSession(ctx: AppContext, token: string): void {
  ctx.db
    .delete(sessions)
    .where(eq(sessions.tokenHash, sha256(token)))
    .run();
}

export function deleteMemberSessions(ctx: AppContext, memberId: number): void {
  ctx.db.delete(sessions).where(eq(sessions.memberId, memberId)).run();
}

/** Ночная уборка: просроченные сессии и запросы входа. */
export function cleanupExpired(ctx: AppContext): { sessions: number; logins: number } {
  const now = ctx.now().toISOString();
  const s = ctx.db.delete(sessions).where(lt(sessions.expiresAt, now)).run();
  const l = ctx.db.delete(loginRequests).where(lt(loginRequests.expiresAt, now)).run();
  return { sessions: s.changes, logins: l.changes };
}
