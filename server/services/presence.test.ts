import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { members } from '../db/schema.js';
import { ALICE, alice, BOB, OWNER, owner, testContext, VIEWER } from '../test-utils.js';
import { getPresence, listPresence, pingPresence } from './presence.js';
import { updateSettings } from './settings.js';

function setup() {
  let now = new Date('2026-12-14T09:00:00Z');
  const ctx = testContext({ now: () => now });
  const at = (sec: number) => {
    now = new Date(Date.parse('2026-12-14T09:00:00Z') + sec * 1000);
  };
  const entry = (id: number) => listPresence(ctx).find((e) => e.memberId === id);
  const saved = (id: number) =>
    ctx.db.select().from(members).where(eq(members.id, id)).get()?.lastSeenAt;
  return { ctx, at, entry, saved };
}

describe('присутствие', () => {
  it('открыл доску — на доске; закрыл — был(а) с временем последнего действия', () => {
    const { ctx, at, entry } = setup();
    expect(entry(ALICE)).toEqual({
      memberId: ALICE,
      online: false,
      via: null,
      lastSeenAt: null,
    });

    pingPresence(ctx, ALICE, 'miniapp', 0);
    expect(entry(ALICE)).toMatchObject({ online: true, via: 'miniapp' });

    at(20);
    pingPresence(ctx, ALICE, 'miniapp', 5);
    // Отметок нет 49 секунд — ещё на доске, 50 — уже нет.
    at(69);
    expect(entry(ALICE)?.online).toBe(true);
    at(70);
    expect(entry(ALICE)).toEqual({
      memberId: ALICE,
      online: false,
      via: null,
      lastSeenAt: '2026-12-14T09:00:15.000Z',
    });
  });

  it('доска открыта, но 5 минут без действий — точка гаснет', () => {
    const { ctx, at, entry } = setup();
    pingPresence(ctx, BOB, 'web', 0);
    at(280);
    pingPresence(ctx, BOB, 'web', 280);
    expect(entry(BOB)?.online).toBe(true);
    at(300);
    pingPresence(ctx, BOB, 'web', 300);
    expect(entry(BOB)).toMatchObject({ online: false, lastSeenAt: '2026-12-14T09:00:00.000Z' });
    // Снова что-то сделал — снова на доске.
    at(320);
    pingPresence(ctx, BOB, 'web', 1);
    expect(entry(BOB)).toMatchObject({ online: true, via: 'web' });
  });

  it('браузер без дела и Telegram в работе — на доске в Telegram', () => {
    const { ctx, at, entry } = setup();
    pingPresence(ctx, ALICE, 'miniapp', 0);
    at(10);
    pingPresence(ctx, ALICE, 'web', 900);
    expect(entry(ALICE)).toMatchObject({
      online: true,
      via: 'miniapp',
      lastSeenAt: '2026-12-14T09:00:00.000Z',
    });
  });

  it('время последнего действия пишется в базу не чаще раза в минуту и переживает перезапуск', () => {
    const { ctx, at, saved } = setup();
    pingPresence(ctx, ALICE, 'web', 0);
    expect(saved(ALICE)).toBe('2026-12-14T09:00:00.000Z');
    at(40);
    pingPresence(ctx, ALICE, 'web', 0);
    expect(saved(ALICE)).toBe('2026-12-14T09:00:00.000Z');
    at(61);
    pingPresence(ctx, ALICE, 'web', 0);
    expect(saved(ALICE)).toBe('2026-12-14T09:01:01.000Z');

    // Перезапуск: память пуста, «был(а)» берётся из базы.
    const fresh = testContext({ now: () => new Date('2026-12-14T10:00:00Z') });
    fresh.db
      .update(members)
      .set({ lastSeenAt: saved(ALICE) })
      .where(eq(members.id, ALICE))
      .run();
    expect(listPresence(fresh).find((e) => e.memberId === ALICE)).toMatchObject({
      online: false,
      lastSeenAt: '2026-12-14T09:01:01.000Z',
    });
  });

  it('отключённых нет в списке', () => {
    const { ctx } = setup();
    ctx.db.update(members).set({ isActive: false }).where(eq(members.id, BOB)).run();
    const ids = listPresence(ctx).map((e) => e.memberId);
    expect(ids).toEqual(expect.arrayContaining([OWNER, ALICE, VIEWER]));
    expect(ids).not.toContain(BOB);
  });

  it('видит владелец; команда — только если владелец включил', () => {
    const { ctx } = setup();
    expect(getPresence(ctx, owner).visible).toBe(true);
    expect(getPresence(ctx, alice)).toEqual({ visible: false, members: [] });
    updateSettings(ctx, { presence_visible_to_all: true });
    expect(getPresence(ctx, alice).visible).toBe(true);
    expect(getPresence(ctx, alice).members.length).toBeGreaterThan(0);
  });
});
