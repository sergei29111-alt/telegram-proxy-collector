// Кто сейчас на доске (добавлено 14.12 по просьбе владельца). Открытая и видимая доска раз
// в 20 секунд отмечается на сервере и сообщает, сколько секунд человек ничего не делал.
import { formatLastSeen } from './dates.js';
import type { PresenceEntry } from './types.js';

/** Как часто открытая доска отмечается на сервере. */
export const PRESENCE_PING_MS = 20_000;
/** Отметок нет дольше — доску закрыли или свернули. */
export const PRESENCE_GONE_MS = 50_000;
/** Ничего не делал дольше — точка гаснет, хотя доска открыта. */
export const PRESENCE_IDLE_MS = 5 * 60_000;

/** «на доске · в Telegram» или «был(а) 15 мин назад». */
export function presenceLabel(entry: PresenceEntry | undefined, now: Date): string {
  if (entry?.online) {
    return entry.via === 'miniapp' ? 'на доске · в Telegram' : 'на доске · в браузере';
  }
  return formatLastSeen(entry?.lastSeenAt ?? null, now);
}
