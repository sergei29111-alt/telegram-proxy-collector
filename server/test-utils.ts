// Помощники для тестов: база в памяти с миграциями и сидом, участники разных ролей.
import type { Role } from '../shared/types.js';
import { type AppContext, createContext } from './context.js';
import { openDb, runMigrations } from './db/client.js';
import { members } from './db/schema.js';
import { seed } from './db/seed.js';

export const TEST_BOT_TOKEN = '123456:test-token';
export const OWNER = 100;
export const ALICE = 201; // участник
export const BOB = 202; // участник
export const VIEWER = 300;

export function testContext(opts: { now?: () => Date } = {}): AppContext {
  const handle = openDb(':memory:');
  runMigrations(handle);
  seed(handle.db, { ownerTgId: OWNER, groupChatId: -1001234567890 });
  const ctx = createContext(
    handle,
    {
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
      BOT_TOKEN: TEST_BOT_TOKEN,
      BOT_USERNAME: 'team_board_bot',
      OWNER_TG_ID: String(OWNER),
      GROUP_CHAT_ID: '-1001234567890',
      PUBLIC_URL: undefined,
    },
    opts,
  );
  addMember(ctx, ALICE, 'Алиса', 'member');
  addMember(ctx, BOB, 'Борис', 'member');
  addMember(ctx, VIEWER, 'Вера', 'viewer');
  return ctx;
}

export function addMember(ctx: AppContext, id: number, name: string, role: Role) {
  ctx.db
    .insert(members)
    .values({
      id,
      firstName: name,
      displayName: name,
      initials: name[0] ?? '?',
      role,
      createdAt: new Date().toISOString(),
    })
    .run();
}

export const actor = (id: number, role: Role) => ({ id, role });
export const owner = actor(OWNER, 'owner');
export const alice = actor(ALICE, 'member');
export const bob = actor(BOB, 'member');
export const viewer = actor(VIEWER, 'viewer');
