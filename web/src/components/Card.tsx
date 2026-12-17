import { useDraggable } from '@dnd-kit/core';
import { nextStep } from '../../../shared/board';
import { can, canMove } from '../../../shared/permissions';
import type { Direction, Me, Member, Task } from '../../../shared/types';
import {
  AttachmentMark,
  Avatar,
  colorVar,
  Due,
  DueRequestMark,
  Tag,
  Urgent,
  WorkTime,
} from './bits';

export interface CardProps {
  task: Task;
  me: Me;
  today: string;
  /** Сейчас по Москве, 'HH:MM'. */
  time?: string;
  direction: Direction | undefined;
  assignee: Member | undefined;
  onOpen: (task: Task) => void;
  onMove: (task: Task, to: Task['status']) => void;
  onTake: (task: Task) => void;
  draggable?: boolean;
  overlay?: boolean;
}

export function Card(props: CardProps) {
  const { task, me, today, direction, assignee, onOpen, onMove, onTake } = props;
  const drag = useDraggable({
    id: task.id,
    data: { task },
    disabled: !props.draggable || !can(me, 'task.edit'),
  });
  const step = nextStep(task.status);
  const showStep = step && canMove(me, task, step.to);
  const canTake = task.assigneeId === null && task.status !== 'done' && can(me, 'task.edit');

  return (
    // Клик по карточке открывает её; с клавиатуры — кнопка-название внутри.
    // biome-ignore lint/a11y/useKeyWithClickEvents: есть кнопка-название
    // biome-ignore lint/a11y/noStaticElementInteractions: есть кнопка-название
    <article
      ref={drag.setNodeRef}
      {...drag.listeners}
      className={`card${task.status === 'done' ? ' card-done' : ''}${drag.isDragging && !props.overlay ? ' card-dragging' : ''}${props.overlay ? ' card-overlay' : ''}`}
      style={colorVar(direction)}
      onClick={() => onOpen(task)}
    >
      <button type="button" className="card-title">
        {task.recurringId !== null && (
          <span className="recurring-mark" title="Регулярная задача">
            🔁{' '}
          </span>
        )}
        {task.title}
      </button>
      <div className="meta">
        {task.priority === 'urgent' && <Urgent />}
        <Tag direction={direction} />
        <Avatar member={assignee} />
        <Due task={task} today={today} time={props.time} />
        <WorkTime task={task} />
        <DueRequestMark task={task} />
        <AttachmentMark task={task} />
        {task.sourceUrl && (
          <a
            className="link"
            href={task.sourceUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
          >
            → сообщение
          </a>
        )}
      </div>
      {task.isBlocked && <div className="block">⛔ ждёт: {task.blockedReason}</div>}
      {(showStep || canTake) && (
        // biome-ignore lint/a11y/noStaticElementInteractions: только гасит клик по карточке
        // biome-ignore lint/a11y/useKeyWithClickEvents: кнопки внутри доступны с клавиатуры
        <div className="card-actions" onClick={(e) => e.stopPropagation()}>
          {canTake && (
            <button type="button" className="btn btn-small" onClick={() => onTake(task)}>
              Взять себе
            </button>
          )}
          {showStep && step && (
            <button type="button" className="btn btn-small" onClick={() => onMove(task, step.to)}>
              {step.label}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
