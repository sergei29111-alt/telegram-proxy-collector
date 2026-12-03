// Вход в браузере через бота (раздел 7 плана).
// 1) браузер создаёт запрос и получает cookie `lr`; 2) человек открывает бота по ссылке
// и подтверждает вход; 3) браузер по cookie `lr` получает сессию. Запрос живёт 5 минут.
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { BotLoginStatus } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { accessRequests, loginRequests, members } from '../db/schema.js';
import { createSession, newToken, sha256 } from './sessions.js';

export const LOGIN_TTL_MS = 5 * 60 * 1000;

export interface TgUser {
  id: number;
  username?: string;
  first_name: string;
  last_name?: string;
}

export function startLogin(ctx: AppContext, userAgent: string | null) {
  const id = randomBytes(12).toString('base64url'); // 16 символов: влезает в start-параметр
  const secret = newToken();
  const now = ctx.now();
  const expiresAt = new Date(now.getTime() + LOGIN_TTL_MS);
  ctx.db
    .insert(loginRequests)
    .values({
      id,
      browserSecretHash: sha256(secret),
      userAgent: userAgent?.slice(0, 300) ?? null,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    })
    .run();
  return { id, secret, expiresAt };
}

/**
 * Статус запроса по секрету из cookie `lr`. При `approved` создаёт сессию: её получит только
 * тот браузер, что создал запрос.
 */
export function pollLogin(
  ctx: AppContext,
  secret: string | undefined,
  userAgent: string | null,
): { result: BotLoginStatus; token?: string; expiresAt?: Date } {
  if (!secret) return { result: { status: 'expired' } };
  const req = ctx.db
    .select()
    .from(loginRequests)
    .where(eq(loginRequests.browserSecretHash, sha256(secret)))
    .get();
  if (!req || req.status === 'used') return { result: { status: 'expired' } };
  if (req.status === 'denied') {
    return req.tgUserId
      ? { result: { status: 'no_access', tgUserId: req.tgUserId } }
      : { result: { status: 'denied' } };
  }
  if (Date.parse(req.expiresAt) <= ctx.now().getTime()) return { result: { status: 'expired' } };
  if (req.status === 'pending' || req.tgUserId === null) return { result: { status: 'pending' } };

  // approved: участник мог быть отключён за эти секунды.
  const member = ctx.db.select().from(members).where(eq(members.id, req.tgUserId)).get();
  ctx.db.update(loginRequests).set({ status: 'used' }).where(eq(loginRequests.id, req.id)).run();
  if (!member?.isActive) return { result: { status: 'no_access', tgUserId: req.tgUserId } };
  const { token, expiresAt } = createSession(ctx, member.id, 'web', userAgent);
  return { result: { status: 'approved' }, token, expiresAt };
}

export type LoginPrompt =
  | { kind: 'confirm'; device: string }
  | { kind: 'expired' }
  | { kind: 'not_found' };

/** Бот получил /start login_<id>: можно ли спрашивать подтверждение. */
export function loginPrompt(ctx: AppContext, id: string): LoginPrompt {
  const req = ctx.db.select().from(loginRequests).where(eq(loginRequests.id, id)).get();
  if (!req) return { kind: 'not_found' };
  if (req.status !== 'pending' || Date.parse(req.expiresAt) <= ctx.now().getTime()) {
    return { kind: 'expired' };
  }
  return { kind: 'confirm', device: describeDevice(req.userAgent) };
}

export type ConfirmResult = 'approved' | 'no_access' | 'denied' | 'expired';

/** Нажата кнопка [Войти] или [Это не я]. */
export function confirmLogin(
  ctx: AppContext,
  id: string,
  user: TgUser,
  approve: boolean,
): ConfirmResult {
  const now = ctx.now();
  const result = ctx.db.transaction((tx): ConfirmResult => {
    const req = tx.select().from(loginRequests).where(eq(loginRequests.id, id)).get();
    if (!req || req.status !== 'pending' || Date.parse(req.expiresAt) <= now.getTime()) {
      return 'expired';
    }
    if (!approve) {
      tx.update(loginRequests).set({ status: 'denied' }).where(eq(loginRequests.id, id)).run();
      return 'denied';
    }
    const member = tx.select().from(members).where(eq(members.id, user.id)).get();
    if (!member?.isActive) {
      tx.update(loginRequests)
        .set({ status: 'denied', tgUserId: user.id })
        .where(eq(loginRequests.id, id))
        .run();
      if (!member) requestAccessTx(tx, user, now);
      return 'no_access';
    }
    // Человек сам нажал Start — значит, бот может писать ему в личку.
    tx.update(members)
      .set({
        username: user.username ?? null,
        firstName: user.first_name,
        lastName: user.last_name ?? null,
        canDm: true,
        lastSeenAt: now.toISOString(),
        // Имя-заглушку владельца из сида заменяем настоящим.
        ...(member.displayName === 'Владелец' && member.firstName === 'Владелец'
          ? { displayName: user.first_name, initials: (user.first_name[0] ?? '?').toUpperCase() }
          : {}),
      })
      .where(eq(members.id, user.id))
      .run();
    tx.update(loginRequests)
      .set({ status: 'approved', tgUserId: user.id })
      .where(eq(loginRequests.id, id))
      .run();
    return 'approved';
  });
  // Новый запрос доступа должен сразу появиться в настройках владельца.
  if (result === 'no_access') ctx.version.bump();
  return result;
}

type Tx = Parameters<Parameters<AppContext['db']['transaction']>[0]>[0];

function requestAccessTx(tx: Tx, user: TgUser, now: Date) {
  const values = {
    username: user.username ?? null,
    firstName: user.first_name,
    lastName: user.last_name ?? null,
    status: 'pending' as const,
    requestedAt: now.toISOString(),
    decidedAt: null,
    decidedBy: null,
  };
  tx.insert(accessRequests)
    .values({ tgUserId: user.id, ...values })
    .onConflictDoUpdate({ target: accessRequests.tgUserId, set: values })
    .run();
}

/** Запрос доступа от человека, которого нет в списке. */
export function requestAccess(ctx: AppContext, user: TgUser): void {
  ctx.db.transaction((tx) => requestAccessTx(tx, user, ctx.now()));
  ctx.version.bump();
}

/** «Chrome, macOS» — коротко, без версий. */
export function describeDevice(ua: string | null): string {
  if (!ua) return 'неизвестное устройство';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /YaBrowser/.test(ua)
      ? 'Яндекс Браузер'
      : /OPR\//.test(ua)
        ? 'Opera'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'браузер';
  const os = /iPhone|iPad/.test(ua)
    ? 'iOS'
    : /Android/.test(ua)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(ua)
        ? 'macOS'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'другая ОС';
  return `${browser}, ${os}`;
}
