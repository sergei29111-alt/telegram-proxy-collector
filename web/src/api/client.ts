import type { ApiErrorBody, ErrorCode, Me, WebAppLoginResponse } from '../../../shared/types';
import { initData, isMiniApp } from '../tg';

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

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

// Mini App: токен сессии только в памяти, в заголовке Authorization. Без cookie.
let token: string | null = null;
let loginInFlight: Promise<Me> | null = null;

/** Вход в Mini App по initData. Параллельные вызовы ждут один запрос. */
export function webAppLogin(): Promise<Me> {
  loginInFlight ??= request<WebAppLoginResponse>('/api/auth/webapp', 'POST', { initData })
    .then((r) => {
      token = r.token;
      return r.me;
    })
    .finally(() => {
      loginInFlight = null;
    });
  return loginInFlight;
}

export async function api<T>(path: string, method: Method = 'GET', body?: unknown): Promise<T> {
  if (!isMiniApp) return request<T>(path, method, body);
  if (!token) await webAppLogin();
  try {
    return await request<T>(path, method, body);
  } catch (e) {
    // Сессия Mini App истекла — повторный вход с тем же initData.
    if (!(e instanceof ApiFailure && e.status === 401)) throw e;
    token = null;
    await webAppLogin();
    return request<T>(path, method, body);
  }
}

async function request<T>(path: string, method: Method, body?: unknown): Promise<T> {
  const mutating = method !== 'GET';
  const headers: Record<string, string> = mutating ? { 'content-type': 'application/json' } : {};
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      credentials: isMiniApp ? 'omit' : 'same-origin',
      headers,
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
