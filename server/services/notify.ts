// Личные сообщения участникам. Ответ 403 (бота заблокировали или не запускали) → can_dm = 0,
// удачная отправка → can_dm = 1: плашка «Включите уведомления» на доске пропадает сама.
import { eq } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { members } from '../db/schema.js';

export type DmResult = 'sent' | 'blocked' | 'failed';

export async function sendDm(
  ctx: AppContext,
  memberId: number,
  text: string,
  other?: object,
): Promise<DmResult> {
  if (!ctx.telegram) return 'failed';
  try {
    await ctx.telegram.sendMessage(memberId, text, other);
    setCanDm(ctx, memberId, true);
    return 'sent';
  } catch (e) {
    const code = (e as { error_code?: number }).error_code;
    // 400 «chat not found» — человек ни разу не открывал бота.
    if (code === 403 || code === 400) {
      setCanDm(ctx, memberId, false);
      return 'blocked';
    }
    return 'failed';
  }
}

function setCanDm(ctx: AppContext, id: number, canDm: boolean) {
  ctx.db.update(members).set({ canDm }).where(eq(members.id, id)).run();
}
