import { z } from 'zod';

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const required = (name: string) =>
  z
    .string({ error: `${name}: не задана` })
    .trim()
    .min(1, { error: `${name}: пустое значение`, abort: true });

const telegramId = (name: string) => required(name).regex(/^-?\d+$/, `${name}: должно быть числом`);

const ConfigSchema = z
  .object({
    NODE_ENV: optional(z.enum(['development', 'production', 'test'])).default('development'),
    HOST: optional(z.string()).default('0.0.0.0'),
    PORT: optional(z.coerce.number().int().min(1).max(65535)).default(3000),
    DOMAIN: optional(z.string()),
    PUBLIC_URL: optional(
      z.url({ error: 'PUBLIC_URL: нужен полный адрес, например https://board.example.ru' }),
    ),
    DATABASE_PATH: optional(z.string()).default('./data/board.db'),
    BACKUP_DIR: optional(z.string()).default('./backups'),
    BOT_TOKEN: required('BOT_TOKEN').regex(/^\d+:[\w-]+$/, 'BOT_TOKEN: неверный формат токена'),
    BOT_USERNAME: required('BOT_USERNAME').transform((v) => v.replace(/^@/, '')),
    TELEGRAM_API_ROOT: optional(z.url({ error: 'TELEGRAM_API_ROOT: нужен полный адрес' }))
      .default('https://api.telegram.org')
      .transform((v) => v.replace(/\/+$/, '')),
    // HTTP-прокси для запросов бота, если сервер не достаёт до Telegram напрямую.
    TELEGRAM_PROXY: optional(
      z.url({ error: 'TELEGRAM_PROXY: нужен адрес вида http://127.0.0.1:8118' }),
    ),
    GROUP_CHAT_ID: optional(telegramId('GROUP_CHAT_ID')),
    OWNER_TG_ID: telegramId('OWNER_TG_ID'),
    LOG_LEVEL: optional(z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])).default(
      'info',
    ),
  })
  .superRefine((c, ctx) => {
    if (c.NODE_ENV !== 'production') return;
    if (!c.PUBLIC_URL)
      ctx.addIssue({ code: 'custom', message: 'PUBLIC_URL: обязательна в production' });
    if (!c.DOMAIN) ctx.addIssue({ code: 'custom', message: 'DOMAIN: обязательна в production' });
  });

export type Config = z.infer<typeof ConfigSchema>;

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(
      `Приложение не запущено: ошибки в переменных окружения (.env):\n${problems.map((p) => `  - ${p}`).join('\n')}\nПример всех переменных — в .env.example.`,
    );
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((i) => i.message));
  }
  return result.data;
}
