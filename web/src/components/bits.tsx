import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import {
  dueState,
  formatDue,
  formatDueDate,
  formatDuration,
  formatShort,
  mskDate,
  mskTime,
  workSeconds,
} from '../../../shared/dates';
import { presenceLabel } from '../../../shared/presence';
import type { Direction, Member, Task } from '../../../shared/types';
import { usePresence } from '../presence';

export function Avatar({ member, size = 22 }: { member: Member | undefined; size?: number }) {
  const style = { width: size, height: size, fontSize: size * 0.45 };
  if (!member) {
    return (
      <span
        className="av av-empty"
        style={style}
        title="Не назначена"
        role="img"
        aria-label="Не назначена"
      >
        ?
      </span>
    );
  }
  return <MemberAvatar member={member} style={style} />;
}

/** Аватар участника; зелёная точка — сейчас на доске (себе точку не показываем). */
function MemberAvatar({ member, style }: { member: Member; style: CSSProperties }) {
  const presence = usePresence();
  const entry = presence?.entries.get(member.id);
  const dot = !!entry?.online && member.id !== presence?.selfId;
  const title = entry
    ? `${member.displayName} — ${presenceLabel(entry, new Date())}`
    : member.displayName;
  return (
    <span className="av" style={style} title={title}>
      {member.initials}
      {dot && <span className="av-dot" />}
    </span>
  );
}

export const colorVar = (d: Direction | undefined) =>
  ({ '--c': d?.color ?? '#6b7280' }) as CSSProperties;

export function Tag({ direction }: { direction: Direction | undefined }) {
  return (
    <span className="tag" style={colorVar(direction)}>
      {direction?.shortName ?? '—'}
    </span>
  );
}

/** Время по Москве 'HH:MM', обновляется раз в 30 секунд: срок со временем вовремя становится просроченным. */
export function useMskTime(): string {
  const [time, setTime] = useState(() => mskTime(new Date()));
  useEffect(() => {
    const id = setInterval(() => setTime(mskTime(new Date())), 30_000);
    return () => clearInterval(id);
  }, []);
  return time;
}

export function Due({ task, today, time }: { task: Task; today: string; time?: string }) {
  if (task.status === 'done') {
    return task.doneAt ? <span className="due">✓ {formatShort(mskDate(task.doneAt))}</span> : null;
  }
  if (!task.dueDate) return null;
  const state = dueState(task, today, time);
  return <span className={`due due-${state}`}>{formatDue(task, today, time)}</span>;
}

/**
 * Сколько задача в работе: «⏱ 2 ч 15 мин». Пересчитывается при каждой отрисовке — доска
 * перерисовывается раз в минуту вместе с часами useMskTime.
 */
export function WorkTime({ task }: { task: Task }) {
  if (!task.work || task.status === 'new') return null;
  const running = task.work.since !== null;
  const text = formatDuration(workSeconds(task.work, new Date()));
  return (
    <span
      className={`work${running ? ' work-running' : ''}`}
      title={running ? 'В работе' : task.status === 'done' ? 'Сделано за' : 'В работе (пауза)'}
    >
      ⏱ {text}
    </span>
  );
}

/** Значок просьбы о переносе на карточке. */
export function DueRequestMark({ task }: { task: Task }) {
  if (!task.dueRequest) return null;
  const to = formatDueDate(task.dueRequest.date, task.dueRequest.time);
  return (
    <span className="due-request-mark" title={`Просят перенести срок на ${to}`}>
      ⏳ перенос на {to}
    </span>
  );
}

/** Значок прикреплённых сообщений на карточке (добавлено 17.12). */
export function AttachmentMark({ task }: { task: Task }) {
  if (task.attachmentCount === 0) return null;
  return (
    <span className="attach-mark" title="Прикреплённые сообщения из Telegram">
      📎 {task.attachmentCount}
    </span>
  );
}

const URL_RE = /(https?:\/\/[^\s<>"«»]+[^\s<>"«».,;:!?)\]])/g;

/** Текст с кликабельными ссылками. */
export function Linkify({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: части текста не переставляются
          <a key={i} className="link" href={part} target="_blank" rel="noreferrer">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function Urgent() {
  return <span className="urgent">Срочно</span>;
}

export function Modal({
  title,
  onClose,
  children,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: закрытие по клику на фон, есть кнопка «×»
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' modal-wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function useLookup<T extends { id: number }>(list: T[] | undefined): Map<number, T> {
  return new Map((list ?? []).map((x) => [x.id, x]));
}
