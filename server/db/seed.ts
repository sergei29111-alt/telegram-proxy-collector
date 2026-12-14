// Начальные данные: направления, настройки, первый владелец. Повторный запуск ничего не ломает.
import { count, eq } from 'drizzle-orm';
import type { Settings } from '../../shared/types.js';
import type { Db } from './client.js';
import { directions, members, settings } from './schema.js';

export const SEED_DIRECTIONS = [
  { name: 'Инфографика', shortName: 'Инфографика', topicId: 12, color: '#7c3aed' },
  { name: 'SEO карточек', shortName: 'SEO', topicId: 2672, color: '#0e7490' },
  { name: 'Остатки WB', shortName: 'Остатки WB', topicId: 15, color: '#c2410c' },
  { name: 'Отгрузки Ozon', shortName: 'Отгрузки Ozon', topicId: 22151, color: '#1d4ed8' },
  { name: 'Закупки', shortName: 'Закупки', topicId: 171, color: '#15803d' },
  { name: 'Отзывы', shortName: 'Отзывы', topicId: 1411, color: '#be185d' },
  { name: 'Отчёты', shortName: 'Отчёты', topicId: 186, color: '#4b5563' },
  { name: 'Прочее', shortName: 'Прочее', topicId: 1, color: '#a16207', isDefault: true },
];

export function defaultSettings(groupChatId: number | null): Settings {
  return {
    timezone: 'Europe/Moscow',
    group_chat_id: groupChatId,
    digest_topic_id: 646,
    weekly_topic_id: 186,
    ignored_topic_ids: [22581],
    digest_time: '09:30',
    weekly_time: '18:00',
    due_reminder_time: '10:00',
    evening_time: '18:00',
    quiet_hours: { from: '21:00', to: '09:00' },
    done_visible_days: 7,
    presence_visible_to_all: false,
  };
}

export interface SeedOptions {
  ownerTgId: number;
  groupChatId: number | null;
  now?: Date;
}

export function seed(db: Db, opts: SeedOptions): void {
  const now = (opts.now ?? new Date()).toISOString();
  db.transaction((tx) => {
    const [{ n } = { n: 0 }] = tx.select({ n: count() }).from(directions).all();
    if (n === 0) {
      tx.insert(directions)
        .values(SEED_DIRECTIONS.map((d, i) => ({ ...d, sortOrder: i + 1 })))
        .run();
    }

    for (const [key, value] of Object.entries(defaultSettings(opts.groupChatId))) {
      tx.insert(settings)
        .values({ key, value: JSON.stringify(value) })
        .onConflictDoNothing()
        .run();
    }

    const owner = tx.select().from(members).where(eq(members.id, opts.ownerTgId)).get();
    if (!owner) {
      // Имя обновится при первом входе через бота.
      tx.insert(members)
        .values({
          id: opts.ownerTgId,
          firstName: 'Владелец',
          displayName: 'Владелец',
          initials: 'В',
          role: 'owner',
          createdAt: now,
        })
        .run();
    } else if (owner.role !== 'owner' || !owner.isActive) {
      // Владелец из .env всегда остаётся владельцем: иначе можно потерять доступ к настройкам.
      tx.update(members)
        .set({ role: 'owner', isActive: true })
        .where(eq(members.id, opts.ownerTgId))
        .run();
    }
  });
}
