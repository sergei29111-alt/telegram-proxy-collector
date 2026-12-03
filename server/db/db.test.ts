import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { count, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { hasPendingMigrations, openDb, runMigrations } from './client.js';
import { directions, members, settings, tasks } from './schema.js';
import { seed } from './seed.js';

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'db-'));
  const handle = openDb(join(dir, 'board.db'));
  return handle;
}

describe('база', () => {
  it('миграции и сид проходят на пустой базе, повторный сид ничего не дублирует', () => {
    const h = fresh();
    expect(hasPendingMigrations(h.sqlite)).toBe(true);
    runMigrations(h);
    expect(hasPendingMigrations(h.sqlite)).toBe(false);
    seed(h.db, { ownerTgId: 42, groupChatId: -100123 });
    seed(h.db, { ownerTgId: 42, groupChatId: -100123 });

    expect(h.db.select({ n: count() }).from(directions).get()?.n).toBe(8);
    const def = h.db.select().from(directions).where(eq(directions.isDefault, true)).all();
    expect(def.map((d) => d.name)).toEqual(['Прочее']);
    const owner = h.db.select().from(members).where(eq(members.id, 42)).get();
    expect(owner?.role).toBe('owner');
    const s = h.db.select().from(settings).where(eq(settings.key, 'group_chat_id')).get();
    expect(JSON.parse(s?.value ?? '')).toBe(-100123);
  });

  it('включены WAL и внешние ключи', () => {
    const h = fresh();
    expect(h.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(h.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('проверяет ограничения: done_at при done, причина при блокировке, внешние ключи', () => {
    const h = openDb(':memory:');
    runMigrations(h);
    seed(h.db, { ownerTgId: 42, groupChatId: null });
    const now = new Date().toISOString();
    const base = { title: 'Т', directionId: 1, creatorId: 42, createdAt: now, updatedAt: now };

    expect(() =>
      h.db
        .insert(tasks)
        .values({ ...base, status: 'done' })
        .run(),
    ).toThrow(/CHECK/);
    expect(() =>
      h.db
        .insert(tasks)
        .values({ ...base, status: 'new', doneAt: now })
        .run(),
    ).toThrow(/CHECK/);
    expect(() =>
      h.db
        .insert(tasks)
        .values({ ...base, isBlocked: true })
        .run(),
    ).toThrow(/CHECK/);
    expect(() =>
      h.db
        .insert(tasks)
        .values({ ...base, isBlocked: true, blockedReason: '' })
        .run(),
    ).toThrow(/CHECK/);
    expect(() =>
      h.db
        .insert(tasks)
        .values({ ...base, title: '' })
        .run(),
    ).toThrow(/CHECK/);
    expect(() =>
      h.db
        .insert(tasks)
        .values({ ...base, creatorId: 999 })
        .run(),
    ).toThrow(/FOREIGN KEY/);

    h.db
      .insert(tasks)
      .values({ ...base, status: 'done', doneAt: now, isBlocked: true, blockedReason: 'ждём' })
      .run();
    expect(h.db.select({ n: count() }).from(tasks).get()?.n).toBe(1);
  });

  it('владелец из .env восстанавливает роль при сиде', () => {
    const h = openDb(':memory:');
    runMigrations(h);
    seed(h.db, { ownerTgId: 42, groupChatId: null });
    h.db.update(members).set({ role: 'viewer', isActive: false }).run();
    seed(h.db, { ownerTgId: 42, groupChatId: null });
    const owner = h.db.select().from(members).where(eq(members.id, 42)).get();
    expect(owner).toMatchObject({ role: 'owner', isActive: true });
  });
});
