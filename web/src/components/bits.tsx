import { type CSSProperties, type ReactNode, useEffect, useState } from 'react';
import { dueState, formatDue, formatShort, mskDate, mskTime } from '../../../shared/dates';
import type { Direction, Member, Task } from '../../../shared/types';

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
  return (
    <span className="av" style={style} title={member.displayName}>
      {member.initials}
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
