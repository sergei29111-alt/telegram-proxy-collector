import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { addDays } from '../../shared/dates.js';
import { openDb, runMigrations } from '../db/client.js';
import { seed } from '../db/seed.js';
import { JOBS } from '../jobs/scheduler.js';
import { testContext } from '../test-utils.js';
import { dailyBackup, preMigrationBackup, rotate } from './backup.js';

describe('бэкапы', () => {
  it('копия восстанавливается и содержит данные', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bk-'));
    const h = openDb(join(dir, 'board.db'));
    runMigrations(h);
    seed(h.db, { ownerTgId: 42, groupChatId: null });
    const { file } = await dailyBackup(
      h.sqlite,
      join(dir, 'backups'),
      new Date('2026-12-03T00:30:00Z'),
    );
    expect(file.endsWith('board-2026-12-03.db.gz')).toBe(true);

    const restored = join(dir, 'restored.db');
    writeFileSync(restored, gunzipSync(readFileSync(file)));
    const db = new Database(restored, { readonly: true });
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(db.prepare('SELECT count(*) AS n FROM directions').get()).toEqual({ n: 8 });
    db.close();
    // Временных файлов (.tmp, -wal, -shm) не остаётся.
    expect(readdirSync(join(dir, 'backups'))).toEqual(['board-2026-12-03.db.gz']);
  });

  it('ротация: 14 последних дней и 8 последних воскресений', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rot-'));
    // 120 дней копий, 2026-12-06 — воскресенье.
    for (let i = 0; i < 120; i++) {
      writeFileSync(join(dir, `board-${addDays('2026-12-06', -i)}.db.gz`), '');
    }
    for (let i = 0; i < 7; i++)
      writeFileSync(join(dir, `board-premigrate-2026-12-0${i}.db.gz`), '');
    writeFileSync(join(dir, 'чужой-файл.txt'), '');
    rotate(dir);
    const left = readdirSync(dir).sort();
    const daily = left.filter((n) => /^board-\d/.test(n));
    // 14 последних (включают 2 воскресенья) + ещё 6 воскресений = 20
    expect(daily).toHaveLength(20);
    expect(daily).toContain('board-2026-12-06.db.gz');
    expect(daily).toContain('board-2026-11-23.db.gz');
    expect(daily).toContain('board-2026-11-22.db.gz'); // воскресенье
    expect(daily).not.toContain('board-2026-11-21.db.gz');
    const sundays = daily.filter((n) => new Date(`${n.slice(6, 16)}T12:00:00Z`).getUTCDay() === 0);
    expect(sundays).toHaveLength(8);
    expect(left.filter((n) => n.includes('premigrate'))).toHaveLength(5);
    expect(left).toContain('чужой-файл.txt');
  });

  it('копия перед миграцией', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pre-'));
    const h = openDb(join(dir, 'board.db'));
    runMigrations(h);
    const file = await preMigrationBackup(h.sqlite, dir);
    expect(file).toMatch(/board-premigrate-.+\.db\.gz$/);
  });

  it('ошибка бэкапа — сообщение владельцу', async () => {
    const ctx = testContext();
    const messages: string[] = [];
    const blocked = join(mkdtempSync(join(tmpdir(), 'bad-')), 'file');
    writeFileSync(blocked, ''); // папка бэкапов указывает на файл — mkdir упадёт
    await expect(
      JOBS.backup({
        ctx,
        backupDir: blocked,
        log: { info: () => {}, error: () => {} },
        notifyOwner: async (t) => messages.push(t),
      }),
    ).rejects.toThrow();
    expect(messages[0]).toMatch(/^⚠️ Бэкап доски не удался/);
  });
});
