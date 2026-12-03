import type { z } from 'zod';
import type { ErrorCode } from '../shared/types.js';

const STATUS: Record<ErrorCode, number> = {
  UNAUTHORIZED: 401,
  NO_ACCESS: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

/** Ошибка API: превращается в {"error": {"code", "message"}}. Текст показывается пользователю. */
export class ApiError extends Error {
  readonly statusCode: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = STATUS[code];
  }
}

export const forbidden = (message = 'Недостаточно прав') => new ApiError('FORBIDDEN', message);
export const notFound = (message = 'Не найдено') => new ApiError('NOT_FOUND', message);

/** Проверка входных данных zod-схемой с ошибкой VALIDATION. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const issue = r.error.issues[0];
    const field = issue?.path.join('.');
    const message =
      issue?.code === 'unrecognized_keys'
        ? 'Лишние поля в запросе'
        : issue?.message && !/^Invalid|^Expected/.test(issue.message)
          ? issue.message
          : `Неверное значение${field ? `: ${field}` : ''}`;
    throw new ApiError('VALIDATION', message);
  }
  return r.data;
}
