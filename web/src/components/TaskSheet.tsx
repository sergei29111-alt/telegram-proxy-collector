import { useState } from 'react';
import { formatDateTime, formatDueDate, formatDuration, workSeconds } from '../../../shared/dates';
import { can, canMove } from '../../../shared/permissions';
import {
  type BoardResponse,
  canPinNote,
  type Me,
  SOLUTION_LABEL,
  type SolutionKind,
  STATUS_LABEL,
  STATUSES,
  type Status,
  type Task,
  type TaskEvent,
} from '../../../shared/types';
import { ApiFailure } from '../api/client';
import { taskApi, useTaskAction, useTaskDetails } from '../api/hooks';
import { useTelegramBack } from '../tg';
import { Attachments } from './Attachments';
import { Avatar, colorVar, Due, Linkify, Tag, Urgent, useLookup, useMskTime } from './bits';
import { DueRequestBlock, DueRequestDialog } from './DueRequest';
import { TaskForm } from './TaskForm';
import { ReasonDialog, useMove } from './useMove';

/** Подписи кнопок перехода из текущего статуса. */
function moveLabel(from: Status, to: Status): string {
  if (to === 'done') return from === 'review' ? 'Принять' : 'Закрыть';
  if (from === 'done') return `Вернуть: ${STATUS_LABEL[to]}`;
  if (from === 'review') return `Вернуть: ${STATUS_LABEL[to]}`;
  if (to === 'review') return 'На проверку';
  if (to === 'in_progress') return 'В работу';
  return 'В «Новые»';
}

export function TaskSheet({
  id,
  me,
  board,
  onClose,
}: {
  id: number;
  me: Me;
  board: BoardResponse;
  onClose: () => void;
}) {
  const details = useTaskDetails(id);
  useTelegramBack(true, onClose);
  const members = useLookup(board.members);
  const directions = useLookup(board.directions);
  const time = useMskTime();
  const { move, dialog } = useMove(me);
  const block = useTaskAction(taskApi.block);
  const unblock = useTaskAction(taskApi.unblock);
  const comment = useTaskAction(taskApi.comment);
  const remove = useTaskAction(taskApi.remove);
  const pin = useTaskAction(taskApi.pin);
  const unpin = useTaskAction(taskApi.unpin);
  const [editing, setEditing] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [askingDue, setAskingDue] = useState(false);
  const [text, setText] = useState('');

  // Карточку на доске берём свежей: она обновляется оптимистично раньше, чем журнал.
  const task: Task | undefined =
    board.tasks.find((t) => t.id === id) ?? details.data?.task ?? undefined;

  const name = (mid: number | null) =>
    mid === null ? '—' : (members.get(mid)?.displayName ?? `ID ${mid}`);

  let body: React.ReactNode;
  if (details.isError && !task) {
    const gone = details.error instanceof ApiFailure && details.error.status === 404;
    body = (
      <p className="muted">
        {gone ? 'Задача не найдена или удалена.' : 'Не удалось загрузить задачу.'}
      </p>
    );
  } else if (!task) {
    body = <p className="muted">Загружаем…</p>;
  } else {
    const direction = directions.get(task.directionId);
    const moves = STATUSES.filter((s) => s !== task.status && canMove(me, task, s));
    const writable = can(me, 'task.edit');
    body = (
      <>
        <div className="sheet-title" style={colorVar(direction)}>
          <h2>{task.title}</h2>
          <div className="meta">
            <span className={`status status-${task.status}`}>{STATUS_LABEL[task.status]}</span>
            {task.priority === 'urgent' && <Urgent />}
            <Tag direction={direction} />
            <Due task={task} today={board.today} time={time} />
          </div>
        </div>

        <dl className="fields">
          <dt>Исполнитель</dt>
          <dd>
            <Avatar member={task.assigneeId ? members.get(task.assigneeId) : undefined} />{' '}
            {task.assigneeId ? name(task.assigneeId) : 'не назначена'}
          </dd>
          <dt>Постановщик</dt>
          <dd>{name(task.creatorId)}</dd>
          <dt>Срок</dt>
          <dd>{task.dueDate ? formatDueDate(task.dueDate, task.dueTime) : 'без срока'}</dd>
          {task.work && (
            <>
              <dt>{task.status === 'done' ? 'Сделано за' : 'В работе'}</dt>
              <dd>
                ⏱ {formatDuration(workSeconds(task.work, new Date()))}
                {task.status !== 'done' && !task.work.since && (
                  <span className="muted"> · пауза</span>
                )}
              </dd>
            </>
          )}
          <dt>Создана</dt>
          <dd>{formatDateTime(task.createdAt)}</dd>
          {task.sourceUrl && (
            <>
              <dt>Источник</dt>
              <dd>
                <a className="link" href={task.sourceUrl} target="_blank" rel="noreferrer">
                  Открыть сообщение в Telegram
                </a>
              </dd>
            </>
          )}
        </dl>

        {task.description && <p className="description">{task.description}</p>}
        {task.isBlocked && <div className="block">⛔ ждёт: {task.blockedReason}</div>}
        {task.solution && (
          <div className="solution">
            <div className="journal-head">
              <b>📌 {SOLUTION_LABEL[task.solution.kind]}</b>
              <span className="muted">
                {name(task.solution.byId)} · {formatDateTime(task.solution.at)}
              </span>
              {writable && (
                <button
                  type="button"
                  className="btn btn-small solution-unpin"
                  disabled={unpin.isPending}
                  onClick={() => unpin.mutate({ id, vars: undefined })}
                >
                  Открепить
                </button>
              )}
            </div>
            {task.solution.text && (
              <div className="solution-text">
                <Linkify text={task.solution.text} />
              </div>
            )}
            {task.solution.url && (
              <a className="link" href={task.solution.url} target="_blank" rel="noreferrer">
                Открыть сообщение в Telegram
              </a>
            )}
          </div>
        )}

        <Attachments
          taskId={id}
          items={details.data?.attachments ?? []}
          members={members}
          name={name}
          writable={writable}
        />

        <DueRequestBlock task={task} me={me} name={name} />

        {writable && (
          <div className="sheet-actions">
            {moves.map((s) => (
              <button
                key={s}
                type="button"
                className={`btn${s === 'done' || s === 'review' ? ' btn-primary' : ''}`}
                onClick={() => move(task, s)}
              >
                {moveLabel(task.status, s)}
              </button>
            ))}
            <button type="button" className="btn" onClick={() => setEditing(true)}>
              Изменить
            </button>
            {can(me, 'task.due_request', task) && task.status !== 'done' && !task.dueRequest && (
              <button type="button" className="btn" onClick={() => setAskingDue(true)}>
                Попросить перенос
              </button>
            )}
            {task.isBlocked ? (
              <button
                type="button"
                className="btn"
                onClick={() =>
                  unblock.mutate({
                    id,
                    vars: undefined,
                    optimistic: { isBlocked: false, blockedReason: null },
                  })
                }
              >
                Снять блокировку
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => setBlocking(true)}>
                Заблокировать
              </button>
            )}
            {can(me, 'task.delete', task) &&
              (confirmDelete ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    remove.mutate({ id, vars: undefined, optimistic: null });
                    onClose();
                  }}
                >
                  Точно удалить?
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost-danger"
                  onClick={() => setConfirmDelete(true)}
                >
                  Удалить
                </button>
              ))}
          </div>
        )}

        <h3>Журнал</h3>
        <ol className="journal">
          {(details.data?.events ?? [])
            .slice()
            .reverse()
            .map((e) => (
              <li key={e.id} className={e.type === 'comment' ? 'journal-comment' : undefined}>
                <div className="journal-head">
                  <b>{e.actorId === null ? 'Система' : name(e.actorId)}</b>
                  <span className="muted">{formatDateTime(e.at)}</span>
                  {writable && e.type === 'comment' && canPinNote(e.note) && (
                    <span className="journal-pin">
                      {(['solution', 'done'] as SolutionKind[]).map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          className="btn btn-small"
                          title={
                            kind === 'done'
                              ? 'Закрепить и отправить на проверку (постановщик — сразу закрыть)'
                              : 'Закрепить как решение'
                          }
                          disabled={pin.isPending}
                          onClick={() => pin.mutate({ id, vars: { commentId: e.id, kind } })}
                        >
                          {SOLUTION_LABEL[kind]}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
                <div>{describeEvent(e, name, (d) => directions.get(d)?.name ?? `#${d}`)}</div>
                {e.note && e.type !== 'comment' && e.type !== 'blocked' && (
                  <div className="muted">{e.type === 'due' ? e.note : `Причина: ${e.note}`}</div>
                )}
              </li>
            ))}
        </ol>

        {can(me, 'task.comment') && (
          <form
            className="comment-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!text.trim()) return;
              comment.mutate({ id, vars: { text: text.trim() } }, { onSuccess: () => setText('') });
            }}
          >
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Комментарий"
              rows={2}
              maxLength={2000}
            />
            <button type="submit" className="btn" disabled={!text.trim() || comment.isPending}>
              Отправить
            </button>
          </form>
        )}

        {editing && (
          <TaskForm
            board={board}
            me={me}
            task={task}
            onClose={() => setEditing(false)}
            onSaved={() => setEditing(false)}
          />
        )}
        {askingDue && (
          <DueRequestDialog task={task} today={board.today} onClose={() => setAskingDue(false)} />
        )}
        {blocking && (
          <ReasonDialog
            title="Заблокировать задачу"
            placeholder="Чего ждём, например: фото от фотографа"
            submit="Заблокировать"
            onCancel={() => setBlocking(false)}
            onSubmit={(reason) => {
              setBlocking(false);
              block.mutate({
                id,
                vars: { reason },
                optimistic: { isBlocked: true, blockedReason: reason },
              });
            }}
          />
        )}
      </>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: закрытие по клику на фон, есть кнопка «×»
    <div
      className="overlay sheet-overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <aside className="sheet" aria-label="Карточка задачи">
        <div className="sheet-head">
          <span className="muted">Задача #{id}</span>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>
        {body}
        {dialog}
      </aside>
    </div>
  );
}

function describeEvent(
  e: TaskEvent,
  name: (id: number | null) => string,
  direction: (id: number) => string,
): string {
  const num = (v: string | null) => (v === null ? null : Number(v));
  // «2026-12-05» или «2026-12-05 15:00».
  const date = (v: string | null) =>
    v ? formatDueDate(v.slice(0, 10), v.slice(11) || null) : 'без срока';
  switch (e.type) {
    case 'created':
      return e.note ? `создал(а) задачу ${e.note}` : 'создал(а) задачу';
    case 'status':
      return `статус: ${STATUS_LABEL[e.fromValue as Status] ?? e.fromValue} → ${STATUS_LABEL[e.toValue as Status] ?? e.toValue}`;
    case 'assignee':
      return `исполнитель: ${name(num(e.fromValue))} → ${name(num(e.toValue))}`;
    case 'due':
      return `срок: ${date(e.fromValue)} → ${date(e.toValue)}`;
    case 'priority':
      return e.toValue === 'urgent' ? 'отметил(а) как срочную' : 'снял(а) срочность';
    case 'direction':
      return `направление: ${direction(Number(e.fromValue))} → ${direction(Number(e.toValue))}`;
    case 'title':
      return `название: «${e.fromValue}» → «${e.toValue}»`;
    case 'description':
      return 'изменил(а) описание';
    case 'blocked':
      return `заблокировал(а): ${e.note ?? ''}`;
    case 'unblocked':
      return 'снял(а) блокировку';
    case 'deleted':
      return 'удалил(а) задачу';
    case 'comment':
      return e.note ?? '';
  }
}
