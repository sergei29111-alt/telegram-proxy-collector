// Кто сейчас на доске (добавлено 14.12). Отметки открытых досок живут в памяти. Время
// последнего действия раз в минуту пишется в members.last_seen_at, чтобы «был(а) …»
// пережило перезапуск.
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { can } from '../../shared/permissions.js';
import { PRESENCE_GONE_MS, PRESENCE_IDLE_MS } from '../../shared/presence.js';
import type { Actor, PresenceEntry, PresenceResponse, PresenceVia } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { members } from '../db/schema.js';
import { getSettings } from './settings.js';

/** last_seen_at обновляем не чаще раза в минуту на человека. */
const SAVE_EVERY_MS = 60_000;

interface Seen {
  /** Последняя отметка открытой доски. */
  pingAt: number;
  /** Последнее действие на доске. */
  activeAt: number;
  /** Где было последнее действие. */
  via: PresenceVia;
  savedAt: number;
}

export class PresenceStore {
  private readonly seen = new Map<number, Seen>();

  /** Запоминает отметку. true — пора записать время последнего действия в базу. */
  ping(memberId: number, via: PresenceVia, activeAt: number, now: number): boolean {
    const s = this.seen.get(memberId);
    if (!s) {
      this.seen.set(memberId, { pingAt: now, activeAt, via, savedAt: activeAt });
      return true;
    }
    s.pingAt = now;
    // Доска может быть открыта в браузере и в Telegram сразу: берём более свежее действие.
    if (activeAt >= s.activeAt) {
      s.activeAt = activeAt;
      s.via = via;
    }
    if (s.activeAt - s.savedAt < SAVE_EVERY_MS) return false;
    s.savedAt = s.activeAt;
    return true;
  }

  get(memberId: number): Readonly<Seen> | undefined {
    return this.seen.get(memberId);
  }
}

/** Отметка открытой доски: человек ничего не делал `idleSec` секунд. */
export function pingPresence(
  ctx: AppContext,
  memberId: number,
  via: PresenceVia,
  idleSec: number,
): void {
  const now = ctx.now().getTime();
  const activeAt = now - idleSec * 1000;
  if (!ctx.presence.ping(memberId, via, activeAt, now)) return;
  const iso = new Date(ctx.presence.get(memberId)?.activeAt ?? activeAt).toISOString();
  ctx.db
    .update(members)
    .set({ lastSeenAt: iso })
    .where(
      and(eq(members.id, memberId), or(isNull(members.lastSeenAt), lt(members.lastSeenAt, iso))),
    )
    .run();
}

/** Присутствие всех активных участников. */
export function listPresence(ctx: AppContext): PresenceEntry[] {
  const now = ctx.now().getTime();
  const rows = ctx.db
    .select({ id: members.id, lastSeenAt: members.lastSeenAt })
    .from(members)
    .where(eq(members.isActive, true))
    .all();
  return rows.map((r) => {
    const s = ctx.presence.get(r.id);
    const saved = r.lastSeenAt ? Date.parse(r.lastSeenAt) : null;
    const last = Math.max(saved ?? 0, s?.activeAt ?? 0);
    const online = !!s && now - s.pingAt < PRESENCE_GONE_MS && now - s.activeAt < PRESENCE_IDLE_MS;
    return {
      memberId: r.id,
      online,
      via: online && s ? s.via : null,
      lastSeenAt: last > 0 ? new Date(last).toISOString() : null,
    };
  });
}

/** Ответ на отметку: присутствие команды, если человеку его можно видеть. */
export function getPresence(ctx: AppContext, actor: Actor): PresenceResponse {
  const visible = can(actor, 'presence.view') || getSettings(ctx).presence_visible_to_all;
  return visible ? { visible, members: listPresence(ctx) } : { visible, members: [] };
}
