// Бэкапы базы: онлайн-копия через better-sqlite3, проверка целостности, gzip, ротация.
// Хранится 14 последних ежедневных копий и 8 последних воскресных (раздел 11 плана).
import { createReadStream, createWriteStream, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import Database from 'better-sqlite3';
import { mskDate } from '../../shared/dates.js';

const DAILY = /^board-(\d{4}-\d{2}-\d{2})\.db\.gz$/;
const PRE_MIGRATION = /^board-premigrate-.+\.db\.gz$/;
export const KEEP_DAILY = 14;
export const KEEP_SUNDAYS = 8;
const KEEP_PRE_MIGRATION = 5;

/** Копирует базу в `<dir>/<name>`, проверяет копию и сжимает её. Возвращает путь к .gz. */
export async function backupTo(sqlite: Database.Database, dir: string, name: string) {
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.${name}.tmp`);
  const file = join(dir, `${name}.gz`);
  try {
    await sqlite.backup(tmp);
    const copy = new Database(tmp, { readonly: true });
    try {
      const result = copy.pragma('integrity_check', { simple: true });
      if (result !== 'ok') throw new Error(`integrity_check: ${String(result)}`);
    } finally {
      copy.close();
    }
    await pipeline(createReadStream(tmp), createGzip({ level: 9 }), createWriteStream(file));
    return file;
  } finally {
    // Копия базы в режиме WAL: открытие для проверки оставляет рядом -wal и -shm.
    for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) rmSync(f, { force: true });
  }
}

/** Ежедневная копия `board-YYYY-MM-DD.db.gz` (дата по Москве) и ротация. */
export async function dailyBackup(sqlite: Database.Database, dir: string, now = new Date()) {
  const file = await backupTo(sqlite, dir, `board-${mskDate(now)}.db`);
  const removed = rotate(dir);
  return { file, removed };
}

/** Внеплановая копия перед миграцией. */
export async function preMigrationBackup(sqlite: Database.Database, dir: string, now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const file = await backupTo(sqlite, dir, `board-premigrate-${stamp}.db`);
  rotate(dir);
  return file;
}

const isSunday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() === 0;

/** Удаляет лишние копии. Возвращает имена удалённых файлов. */
export function rotate(dir: string): string[] {
  const names = readdirSync(dir);
  const daily = names
    .map((n) => DAILY.exec(n))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ name: m[0], date: m[1] as string }))
    .sort((a, b) => b.date.localeCompare(a.date));

  const keep = new Set(daily.slice(0, KEEP_DAILY).map((f) => f.name));
  for (const f of daily.filter((f) => isSunday(f.date)).slice(0, KEEP_SUNDAYS)) keep.add(f.name);

  const pre = names
    .filter((n) => PRE_MIGRATION.test(n))
    .sort()
    .reverse();
  for (const n of pre.slice(0, KEEP_PRE_MIGRATION)) keep.add(n);

  const removed = [...daily.map((f) => f.name), ...pre].filter((n) => !keep.has(n));
  for (const n of removed) rmSync(join(dir, n), { force: true });
  return removed;
}
