// Вход в Mini App по initData (раздел 7 плана). initDataUnsafe не используется:
// всё, что нужно серверу, берётся из проверенной по подписи строки.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { members } from '../db/schema.js';
import { ApiError } from '../errors.js';
import { requestAccess, type TgUser } from './bot-login.js';
import { createSession } from './sessions.js';

export const INIT_DATA_MAX_AGE_SEC = 24 * 60 * 60;

export interface WebAppUser extends TgUser {
  allows_write_to_pm?: boolean;
}

export interface VerifiedInitData {
  user: WebAppUser;
  authDate: number;
  startParam: string | null;
}

/** Подпись initData по алгоритму Telegram. null — строка не подписана этим ботом или устарела. */
export function verifyInitData(
  initData: string,
  botToken: string,
  now: Date,
  maxAgeSec = INIT_DATA_MAX_AGE_SEC,
): VerifiedInitData | null {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  // Все поля, кроме hash (включая signature), по ключу, через перевод строки.
  const checkString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(checkString).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isInteger(authDate) || authDate <= 0) return null;
  const age = now.getTime() / 1000 - authDate;
  // Небольшой запас на расхождение часов.
  if (age > maxAgeSec || age < -300) return null;

  let user: WebAppUser;
  try {
    user = JSON.parse(params.get('user') ?? '') as WebAppUser;
  } catch {
    return null;
  }
  if (!Number.isSafeInteger(user?.id) || typeof user.first_name !== 'string') return null;
  return { user, authDate, startParam: params.get('start_param') };
}

/** Проверенный initData → сессия Mini App на 24 часа. Посторонний — 403 и запрос доступа. */
export function webAppLogin(ctx: AppContext, initData: string, userAgent: string | null) {
  const data = verifyInitData(initData, ctx.config.BOT_TOKEN, ctx.now());
  if (!data) throw new ApiError('UNAUTHORIZED', 'Не удалось проверить вход из Telegram');
  const { user } = data;
  const member = ctx.db.select().from(members).where(eq(members.id, user.id)).get();
  if (!member?.isActive) {
    if (!member) requestAccess(ctx, user);
    throw new ApiError('NO_ACCESS', 'Доступа пока нет, запрос отправлен владельцу', {
      tgUserId: user.id,
    });
  }
  const updated = ctx.db
    .update(members)
    .set({
      username: user.username ?? null,
      firstName: user.first_name,
      lastName: user.last_name ?? null,
      lastSeenAt: ctx.now().toISOString(),
      ...(typeof user.allows_write_to_pm === 'boolean' ? { canDm: user.allows_write_to_pm } : {}),
    })
    .where(eq(members.id, user.id))
    .returning()
    .get();
  const { token } = createSession(ctx, user.id, 'miniapp', userAgent);
  return { token, member: updated };
}
