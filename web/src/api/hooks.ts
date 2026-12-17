import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import type {
  AccessRequest,
  ArchiveResponse,
  BoardResponse,
  Me,
  Settings,
  SolutionKind,
  Task,
  TaskDetails,
} from '../../../shared/types';
import { isMiniApp } from '../tg';
import { useToast } from '../toast';
import { ApiFailure, api, errorText } from './client';

export const keys = {
  me: ['me'] as const,
  board: ['board'] as const,
  task: (id: number) => ['task', id] as const,
  archive: (q: string, direction: number | null) => ['archive', q, direction] as const,
  requests: ['access-requests'] as const,
  settings: ['settings'] as const,
};

/** Текущий участник; null — не вошёл. */
export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return await api<Me>('/api/me');
      } catch (e) {
        // В браузере 401 — экран входа. В Mini App вход автоматический, 401 — ошибка.
        if (e instanceof ApiFailure && e.status === 401 && !isMiniApp) return null;
        throw e;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

export function useBoard() {
  return useQuery({ queryKey: keys.board, queryFn: () => api<BoardResponse>('/api/board') });
}

/**
 * Раз в 5 секунд, пока страница видна, спрашиваем версию доски. Изменилась — перечитываем доску
 * и открытую карточку. При возврате на страницу проверяем сразу.
 */
export function useVersionPolling() {
  const qc = useQueryClient();
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== 'visible') return;
      const board = qc.getQueryData<BoardResponse>(keys.board);
      if (!board || qc.isMutating() > 0) return;
      try {
        const { version } = await api<{ version: string }>('/api/version');
        if (!stopped && version !== board.version) {
          await qc.invalidateQueries({ queryKey: keys.board });
          await qc.invalidateQueries({ queryKey: ['task'] });
          await qc.invalidateQueries({ queryKey: keys.requests });
        }
      } catch (e) {
        if (e instanceof ApiFailure && e.status === 401 && !isMiniApp)
          qc.setQueryData(keys.me, null);
      }
    };
    const timer = setInterval(check, 5000);
    const onVisible = () => void check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [qc]);
}

export function useTaskDetails(id: number | null) {
  return useQuery({
    queryKey: keys.task(id ?? 0),
    queryFn: () => api<TaskDetails>(`/api/tasks/${id}`),
    enabled: id !== null,
    retry: false,
  });
}

function patchBoardTask(qc: QueryClient, id: number, patch: Partial<Task> | null) {
  qc.setQueryData<BoardResponse>(keys.board, (b) =>
    b
      ? {
          ...b,
          tasks:
            patch === null
              ? b.tasks.filter((t) => t.id !== id)
              : b.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        }
      : b,
  );
}

interface TaskMutation<V> {
  id: number;
  vars: V;
  /** Оптимистичное изменение карточки на доске; null — убрать карточку. */
  optimistic?: Partial<Task> | null;
}

/**
 * Изменение задачи: показываем сразу, при ошибке откатываем и пишем «Не сохранилось, повторите»
 * или текст сервера. Конфликт версий — «Задачу уже изменили» и свежие данные.
 */
export function useTaskAction<V>(request: (id: number, vars: V) => Promise<unknown>) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ id, vars }: TaskMutation<V>) => request(id, vars),
    onMutate: async ({ id, optimistic }) => {
      await qc.cancelQueries({ queryKey: keys.board });
      const before = qc.getQueryData<BoardResponse>(keys.board);
      if (optimistic !== undefined) patchBoardTask(qc, id, optimistic);
      return { before };
    },
    onError: (e, _v, context) => {
      if (context?.before) qc.setQueryData(keys.board, context.before);
      toast(
        e instanceof ApiFailure && e.code === 'CONFLICT'
          ? 'Задачу уже изменили. Показаны свежие данные'
          : errorText(e),
      );
    },
    onSettled: (_d, _e, { id }) => {
      void qc.invalidateQueries({ queryKey: keys.board });
      void qc.invalidateQueries({ queryKey: keys.task(id) });
    },
  });
}

export const taskApi = {
  status: (id: number, v: { status: Task['status']; note?: string; expectedVersion?: number }) =>
    api<Task>(`/api/tasks/${id}/status`, 'POST', v),
  update: (id: number, v: Record<string, unknown>) => api<Task>(`/api/tasks/${id}`, 'PATCH', v),
  block: (id: number, v: { reason: string }) => api<Task>(`/api/tasks/${id}/block`, 'POST', v),
  unblock: (id: number) => api<Task>(`/api/tasks/${id}/unblock`, 'POST'),
  comment: (id: number, v: { text: string }) => api<Task>(`/api/tasks/${id}/comments`, 'POST', v),
  remove: (id: number) => api<unknown>(`/api/tasks/${id}`, 'DELETE'),
  pin: (id: number, v: { commentId: number; kind: SolutionKind }) =>
    api<Task>(`/api/tasks/${id}/solution`, 'POST', v),
  unpin: (id: number) => api<Task>(`/api/tasks/${id}/solution`, 'DELETE'),
  // Перенос срока (добавлено 14.12).
  requestDue: (id: number, v: { dueDate: string; dueTime: string | null; reason: string }) =>
    api<Task>(`/api/tasks/${id}/due-request`, 'POST', v),
  decideDue: (id: number, v: { approve: boolean; note?: string }) =>
    api<Task>(`/api/tasks/${id}/due-request/decision`, 'POST', v),
  cancelDue: (id: number) => api<Task>(`/api/tasks/${id}/due-request`, 'DELETE'),
  // Прикреплённые сообщения (добавлено 17.12).
  detach: (id: number, v: { attachmentId: number }) =>
    api<Task>(`/api/tasks/${id}/attachments/${v.attachmentId}`, 'DELETE'),
};

export function useArchive(q: string, direction: number | null) {
  return useInfiniteQuery({
    queryKey: keys.archive(q, direction),
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (q) p.set('q', q);
      if (direction) p.set('direction', String(direction));
      if (pageParam) p.set('cursor', pageParam);
      return api<ArchiveResponse>(`/api/archive?${p}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useAccessRequests(enabled: boolean) {
  return useQuery({
    queryKey: keys.requests,
    queryFn: () => api<AccessRequest[]>('/api/access-requests'),
    enabled,
  });
}

export function useSettings(enabled: boolean) {
  return useQuery({
    queryKey: keys.settings,
    queryFn: () => api<Settings>('/api/settings'),
    enabled,
  });
}

/** Простое изменение с перечитыванием доски и показом ошибки. */
export function useAdminAction<V>(request: (vars: V) => Promise<unknown>) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: request,
    onError: (e) => toast(errorText(e)),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.board });
      void qc.invalidateQueries({ queryKey: keys.requests });
      void qc.invalidateQueries({ queryKey: keys.me });
      void qc.invalidateQueries({ queryKey: keys.settings });
    },
  });
}
