import type { ApiErrorBody, ErrorCode } from '../../../shared/types';

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK',
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiFailure';
  }
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export async function api<T>(path: string, method: Method = 'GET', body?: unknown): Promise<T> {
  const mutating = method !== 'GET';
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: mutating ? { 'content-type': 'application/json' } : {},
      body: mutating ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch {
    throw new ApiFailure(0, 'NETWORK', 'Нет связи с сервером. Не сохранилось, повторите');
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const err = (data as ApiErrorBody | null)?.error;
    throw new ApiFailure(
      res.status,
      err?.code ?? 'INTERNAL',
      err?.message ?? 'Не сохранилось, повторите',
      (err ?? {}) as Record<string, unknown>,
    );
  }
  return data as T;
}

export const errorText = (e: unknown) =>
  e instanceof ApiFailure ? e.message : 'Не сохранилось, повторите';
