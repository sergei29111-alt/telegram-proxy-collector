import { describe, expect, it } from 'vitest';
import { formatLastSeen } from './dates.js';
import { presenceLabel } from './presence.js';

describe('присутствие: подписи', () => {
  // 14.12.2026 12:00 по Москве.
  const now = new Date('2026-12-14T09:00:00Z');

  it('был(а) …: минуты, сегодня, вчера, дата', () => {
    expect(formatLastSeen(null, now)).toBe('ещё не заходил(а)');
    expect(formatLastSeen('2026-12-14T08:59:31Z', now)).toBe('был(а) только что');
    // Часы на телефоне спешат — всё равно «только что».
    expect(formatLastSeen('2026-12-14T09:00:20Z', now)).toBe('был(а) только что');
    expect(formatLastSeen('2026-12-14T08:59:00Z', now)).toBe('был(а) 1 мин назад');
    expect(formatLastSeen('2026-12-14T08:45:00Z', now)).toBe('был(а) 15 мин назад');
    expect(formatLastSeen('2026-12-14T08:00:01Z', now)).toBe('был(а) 59 мин назад');
    expect(formatLastSeen('2026-12-14T07:15:00Z', now)).toBe('был(а) сегодня в 10:15');
    // 00:30 МСК 14.12 — ещё «сегодня», 23:40 МСК 13.12 — «вчера».
    expect(formatLastSeen('2026-12-13T21:30:00Z', now)).toBe('был(а) сегодня в 00:30');
    expect(formatLastSeen('2026-12-13T20:40:00Z', now)).toBe('был(а) вчера в 23:40');
    expect(formatLastSeen('2026-12-12T06:05:00Z', now)).toBe('был(а) 12.12 в 09:05');
  });

  it('на доске — где открыта; иначе — когда был(а)', () => {
    const base = { memberId: 1, lastSeenAt: '2026-12-14T08:59:50Z' };
    expect(presenceLabel({ ...base, online: true, via: 'miniapp' }, now)).toBe(
      'на доске · в Telegram',
    );
    expect(presenceLabel({ ...base, online: true, via: 'web' }, now)).toBe('на доске · в браузере');
    expect(presenceLabel({ ...base, online: false, via: null }, now)).toBe('был(а) только что');
    expect(presenceLabel(undefined, now)).toBe('ещё не заходил(а)');
  });
});
