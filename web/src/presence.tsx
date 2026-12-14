// Кто сейчас на доске (добавлено 14.12 по просьбе владельца). Пока страница видна, раз
// в 20 секунд отмечаемся на сервере и сообщаем, сколько секунд человек ничего не делал.
// В ответ — присутствие команды, если его можно видеть: владельцу всегда, остальным —
// если владелец включил в настройках.
import { useQuery } from '@tanstack/react-query';
import { createContext, type ReactNode, useContext, useMemo } from 'react';
import { PRESENCE_PING_MS } from '../../shared/presence';
import type { Member, PresenceEntry, PresenceResponse } from '../../shared/types';
import { api } from './api/client';

let lastAction = Date.now();
const markAction = () => {
  lastAction = Date.now();
};
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll']) {
  window.addEventListener(type, markAction, { capture: true, passive: true });
}
// Вернулся на доску — тоже действие.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') markAction();
});

export const presenceKey = ['presence'] as const;

interface PresenceValue {
  selfId: number;
  members: Member[];
  entries: Map<number, PresenceEntry>;
}

const PresenceContext = createContext<PresenceValue | null>(null);

export function PresenceProvider({
  selfId,
  members,
  children,
}: {
  selfId: number;
  members: Member[];
  children: ReactNode;
}) {
  // Отметки идут только пока страница видна: в фоне TanStack Query интервал не запускает.
  const q = useQuery({
    queryKey: presenceKey,
    queryFn: () =>
      api<PresenceResponse>('/api/presence', 'POST', {
        idleSec: Math.max(0, Math.floor((Date.now() - lastAction) / 1000)),
      }),
    refetchInterval: PRESENCE_PING_MS,
    refetchOnWindowFocus: true,
    staleTime: 0,
    retry: false,
  });
  const data = q.data;
  const value = useMemo(
    () =>
      data?.visible
        ? { selfId, members, entries: new Map(data.members.map((e) => [e.memberId, e])) }
        : null,
    [data, selfId, members],
  );
  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

/** Присутствие команды; null — его не видно. */
export function usePresence(): PresenceValue | null {
  return useContext(PresenceContext);
}
