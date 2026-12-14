import { useState } from 'react';
import { canMove, moveDeniedMessage, returnNeedsNote } from '../../../shared/permissions';
import type { Me, Status, Task } from '../../../shared/types';
import { STATUS_LABEL } from '../../../shared/types';
import { taskApi, useTaskAction } from '../api/hooks';
import { useToast } from '../toast';
import { Modal } from './bits';

/** Смена статуса с проверкой прав, причиной возврата и оптимистичным показом. */
export function useMove(me: Me) {
  const action = useTaskAction(taskApi.status);
  const toast = useToast();
  const [ask, setAsk] = useState<{ task: Task; to: Status } | null>(null);

  const move = (task: Task, to: Status, note?: string) => {
    if (task.status === to) return;
    if (!canMove(me, task, to)) {
      toast(moveDeniedMessage(me, task, to));
      return;
    }
    if (!note && returnNeedsNote(me, task, to)) {
      setAsk({ task, to });
      return;
    }
    const takesIt = task.status === 'new' && to === 'in_progress' && task.assigneeId === null;
    action.mutate({
      id: task.id,
      vars: { status: to, note, expectedVersion: task.version },
      optimistic: {
        status: to,
        doneAt: to === 'done' ? new Date().toISOString() : null,
        ...(takesIt ? { assigneeId: me.id } : {}),
      },
    });
  };

  const dialog = ask && (
    <ReasonDialog
      title={`Вернуть: ${STATUS_LABEL[ask.to]}`}
      onCancel={() => setAsk(null)}
      onSubmit={(note) => {
        setAsk(null);
        move(ask.task, ask.to, note);
      }}
    />
  );
  return { move, dialog, pending: action.isPending };
}

export function ReasonDialog({
  title,
  placeholder = 'Что нужно исправить',
  submit = 'Вернуть',
  optional = false,
  onCancel,
  onSubmit,
}: {
  title: string;
  placeholder?: string;
  submit?: string;
  /** Причину можно не писать. */
  optional?: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [text, setText] = useState('');
  return (
    <Modal title={title} onClose={onCancel}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() || optional) onSubmit(text.trim());
        }}
      >
        <label>
          {optional ? 'Причина (необязательно)' : 'Причина'}
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={placeholder}
            maxLength={500}
            rows={3}
            // biome-ignore lint/a11y/noAutofocus: диалог открыт по действию пользователя
            autoFocus
          />
        </label>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onCancel}>
            Отмена
          </button>
          <button type="submit" className="btn btn-primary" disabled={!optional && !text.trim()}>
            {submit}
          </button>
        </div>
      </form>
    </Modal>
  );
}
