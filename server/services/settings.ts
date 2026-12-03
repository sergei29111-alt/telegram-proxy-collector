import type { z } from 'zod';
import type { SettingsPatch } from '../../shared/schemas.js';
import type { Settings } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { settings } from '../db/schema.js';
import { defaultSettings } from '../db/seed.js';

export function getSettings(ctx: AppContext): Settings {
  const groupChatId = ctx.config.GROUP_CHAT_ID ? Number(ctx.config.GROUP_CHAT_ID) : null;
  const result = defaultSettings(groupChatId) as unknown as Record<string, unknown>;
  for (const row of ctx.db.select().from(settings).all()) {
    try {
      result[row.key] = JSON.parse(row.value);
    } catch {
      // Битое значение — остаётся значение по умолчанию.
    }
  }
  return result as unknown as Settings;
}

export function updateSettings(ctx: AppContext, patch: z.infer<typeof SettingsPatch>): Settings {
  ctx.db.transaction((tx) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      const v = JSON.stringify(value);
      tx.insert(settings)
        .values({ key, value: v })
        .onConflictDoUpdate({ target: settings.key, set: { value: v } })
        .run();
    }
  });
  ctx.version.bump();
  return getSettings(ctx);
}
