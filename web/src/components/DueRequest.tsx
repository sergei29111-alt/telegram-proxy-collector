// Перенос срока (добавлено 14.12): просьба исполнителя и решение постановщика или владельца.
import { useState } from 'react';
import { addDays, formatDateTime, formatDueDate } from '../../../shared/dates';
import { can } from '../../../shared/permissions';
import type { Me, Task } from '../../../shared/types';
import { taskApi, useTaskAction } from '../api/hooks';
import { Modal } from './bits';
import { ReasonDialog } from './useMove';

/** Форма просьбы: новый срок, время по желанию, причина обязательна. */
export function DueRequestDialog({
  task,
  today,
  onClose,
}: {
  task: Task;
  today: string;
  onClose: () => void;
}) {
  const ask = useTaskAction(taskApi.requestDue);
  const start = task.dueDate && task.dueDate >= today ? addDays(task.dueDate, 1) : today;
  const [date, setDate] = useState(start);
  const [time, setTime] = useState(task.dueTime ?? '');
  const [reason, setReason] = useState('');
  const ready = !!date && !!reason.trim();
  return (
    <Modal title="Попросить перенос срока" onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          const vars = { dueDate: date, dueTime: time || null, reason: reason.trim() };
          ask.mutate({ id: task.id, vars }, { onSuccess: () => onClose() });
        }}
      >
        <p className="muted">
          Сейчас: {task.dueDate ? formatDueDate(task.dueDate, task.dueTime) : 'без срока'}. Решит
          постановщик или владелец, бот позовёт их в «Задачнике».
        </p>
        <div className="form-row">
          <label>
            Новый срок *
            <input
              type="date"
              value={date}
              min={today}
              required
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label>
            Время
            <input
              type="time"
              value={time}
              title="Необязательно: без времени срок до конца дня"
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
        </div>
        <label>
          Причина *
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Например: поставщик задерживает фото"
            maxLength={500}
            rows={3}
            // biome-ignore lint/a11y/noAutofocus: диалог открыт по действию пользователя
            autoFocus
          />
        </label>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button type="submit" className="btn btn-primary" disabled={!ready || ask.isPending}>
            Отправить
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Просьба в карточке задачи: кто, на когда, почему; кнопки решения или отзыва. */
export function DueRequestBlock({
  task,
  me,
  name,
}: {
  task: Task;
  me: Me;
  name: (id: number | null) => string;
}) {
  const decide = useTaskAction(taskApi.decideDue);
  const cancel = useTaskAction(taskApi.cancelDue);
  const [rejecting, setRejecting] = useState(false);
  const request = task.dueRequest;
  if (!request) return null;
  const busy = decide.isPending || cancel.isPending;
  const to = formatDueDate(request.date, request.time);
  return (
    <div className="due-request">
      <div className="journal-head">
        <b>⏳ Просьба перенести срок</b>
        <span className="muted">
          {name(request.byId)} · {formatDateTime(request.at)}
        </span>
      </div>
      <div>
        {task.dueDate ? formatDueDate(task.dueDate, task.dueTime) : 'без срока'} → <b>{to}</b>
      </div>
      {request.reason && <div className="muted">Причина: {request.reason}</div>}
      <div className="due-request-actions">
        {can(me, 'task.due_decide', task) && (
          <>
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={busy}
              onClick={() =>
                decide.mutate({
                  id: task.id,
                  vars: { approve: true },
                  optimistic: { dueDate: request.date, dueTime: request.time, dueRequest: null },
                })
              }
            >
              Одобрить
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => setRejecting(true)}
            >
              Отклонить
            </button>
          </>
        )}
        {request.byId === me.id && (
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() =>
              cancel.mutate({ id: task.id, vars: undefined, optimistic: { dueRequest: null } })
            }
          >
            Отозвать
          </button>
        )}
      </div>
      {rejecting && (
        <ReasonDialog
          title={`Отклонить перенос на ${to}`}
          placeholder="Например: клиент ждёт к старому сроку"
          submit="Отклонить"
          optional
          onCancel={() => setRejecting(false)}
          onSubmit={(note) => {
            setRejecting(false);
            decide.mutate({
              id: task.id,
              vars: { approve: false, ...(note && { note }) },
              optimistic: { dueRequest: null },
            });
          }}
        />
      )}
    </div>
  );
}
