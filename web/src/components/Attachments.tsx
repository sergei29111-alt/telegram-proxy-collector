// Прикреплённые сообщения из Telegram в окне задачи (добавлено 17.12).
import { useState } from 'react';
import { formatDateTime } from '../../../shared/dates';
import type { Member, TaskAttachment } from '../../../shared/types';
import { taskApi, useTaskAction } from '../api/hooks';
import { Avatar, Linkify } from './bits';

/** Длинное сообщение сворачиваем: окно задачи не должно уезжать на несколько экранов. */
const LONG = 600;

export function Attachments({
  taskId,
  items,
  members,
  name,
  writable,
}: {
  taskId: number;
  items: TaskAttachment[];
  members: Map<number, Member>;
  name: (id: number | null) => string;
  writable: boolean;
}) {
  const detach = useTaskAction(taskApi.detach);
  if (items.length === 0) return null;
  return (
    <section className="attachments" aria-label="Прикреплённые сообщения">
      <h3>📎 Сообщения из Telegram · {items.length}</h3>
      <ol className="attachment-list">
        {items.map((a) => (
          <Attachment
            key={a.id}
            item={a}
            author={a.authorId !== null ? members.get(a.authorId) : undefined}
            addedBy={name(a.addedBy)}
            busy={detach.isPending}
            onDetach={
              writable
                ? () =>
                    detach.mutate({
                      id: taskId,
                      vars: { attachmentId: a.id },
                    })
                : undefined
            }
          />
        ))}
      </ol>
    </section>
  );
}

function Attachment({
  item,
  author,
  addedBy,
  busy,
  onDetach,
}: {
  item: TaskAttachment;
  author: Member | undefined;
  addedBy: string;
  busy: boolean;
  onDetach?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const long = item.text.length > LONG;
  const text = long && !open ? `${item.text.slice(0, LONG).trimEnd()}…` : item.text;
  return (
    <li className="attachment">
      <div className="journal-head">
        {author && <Avatar member={author} size={18} />}
        <b>{item.authorName}</b>
        <span className="muted">{formatDateTime(item.sentAt)}</span>
        {onDetach &&
          (confirm ? (
            <button
              type="button"
              className="btn btn-small btn-ghost-danger attachment-detach"
              disabled={busy}
              onClick={onDetach}
            >
              Открепить?
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn attachment-detach"
              title="Открепить сообщение"
              aria-label="Открепить сообщение"
              onClick={() => setConfirm(true)}
            >
              ×
            </button>
          ))}
      </div>
      {item.media && <div className="attachment-media">{item.media}</div>}
      {text && (
        <div className="attachment-text">
          <Linkify text={text} />
          {long && (
            <button type="button" className="text-btn" onClick={() => setOpen(!open)}>
              {open ? 'Свернуть' : 'Показать полностью'}
            </button>
          )}
        </div>
      )}
      <div className="attachment-foot muted">
        {item.url ? (
          <a className="link" href={item.url} target="_blank" rel="noreferrer">
            Открыть в Telegram
          </a>
        ) : (
          <span>Переслано боту</span>
        )}
        <span> · прикрепил(а) {addedBy}</span>
      </div>
    </li>
  );
}
