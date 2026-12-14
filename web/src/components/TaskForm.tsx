import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { can } from '../../../shared/permissions';
import type { BoardResponse, Me, Priority, Task } from '../../../shared/types';
import { ApiFailure, api, errorText } from '../api/client';
import { keys } from '../api/hooks';
import { askConfirm, useClosingConfirmation, useTelegramBack } from '../tg';
import { useToast } from '../toast';
import { Modal } from './bits';

/** Создание и правка задачи. При правке передаётся ожидаемая версия: конфликт → свежие данные. */
export function TaskForm({
  board,
  me,
  task,
  defaultDirectionId,
  onClose,
  onSaved,
}: {
  board: BoardResponse;
  me: Me;
  task?: Task;
  defaultDirectionId?: number;
  onClose: () => void;
  onSaved: (t: Task) => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [directionId, setDirectionId] = useState<number | ''>(
    task?.directionId ?? defaultDirectionId ?? '',
  );
  const [assigneeId, setAssigneeId] = useState<number | null>(task ? task.assigneeId : null);
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [dueTime, setDueTime] = useState(task?.dueTime ?? '');
  const [priority, setPriority] = useState<Priority>(task?.priority ?? 'normal');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty =
    title !== (task?.title ?? '') ||
    description !== (task?.description ?? '') ||
    dueDate !== (task?.dueDate ?? '') ||
    dueTime !== (task?.dueTime ?? '') ||
    assigneeId !== (task ? task.assigneeId : null) ||
    priority !== (task?.priority ?? 'normal');
  useTelegramBack(true, () => {
    if (!dirty) return onClose();
    void askConfirm('Закрыть без сохранения?').then((ok) => ok && onClose());
  });
  useClosingConfirmation(dirty);

  // Назначенный срок меняют постановщик и владелец, остальные просят перенос (решение 14.12).
  const dueLocked = !!task && !can(me, 'task.due', task);

  const directions = board.directions.filter((d) => !d.archivedAt || d.id === task?.directionId);
  const assignees = board.members.filter(
    (m) => (m.isActive && m.role !== 'viewer') || m.id === task?.assigneeId,
  );

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || directionId === '') return;
    setSaving(true);
    setError(null);
    const fields = {
      title: title.trim(),
      description,
      directionId,
      assigneeId,
      dueDate: dueDate || null,
      // Время без даты не бывает; без времени срок — до конца дня.
      dueTime: (dueDate && dueTime) || null,
      priority,
    };
    try {
      const saved = task
        ? await api<Task>(`/api/tasks/${task.id}`, 'PATCH', {
            ...fields,
            expectedVersion: task.version,
          })
        : await api<Task>('/api/tasks', 'POST', fields);
      await qc.invalidateQueries({ queryKey: keys.board });
      if (task) await qc.invalidateQueries({ queryKey: keys.task(task.id) });
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'CONFLICT') {
        toast('Задачу уже изменили. Показаны свежие данные');
        await qc.invalidateQueries({ queryKey: keys.board });
        if (task) await qc.invalidateQueries({ queryKey: keys.task(task.id) });
        onClose();
        return;
      }
      setError(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={task ? 'Правка задачи' : 'Новая задача'} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label>
          Название *
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            required
            // biome-ignore lint/a11y/noAutofocus: форма открыта по действию пользователя
            autoFocus
          />
        </label>
        <label>
          Описание
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={5000}
            rows={4}
          />
        </label>
        <div className="form-row">
          <label>
            Направление *
            <select
              value={directionId}
              onChange={(e) => setDirectionId(e.target.value ? Number(e.target.value) : '')}
              required
            >
              <option value="">— выберите —</option>
              {directions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Исполнитель
            <select
              value={assigneeId ?? ''}
              onChange={(e) => setAssigneeId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">не назначена</option>
              {assignees.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                  {m.id === me.id ? ' (я)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="form-row">
          <label>
            Срок
            <input
              type="date"
              value={dueDate}
              disabled={dueLocked}
              onChange={(e) => {
                setDueDate(e.target.value);
                if (!e.target.value) setDueTime('');
              }}
            />
          </label>
          <label>
            Время
            <input
              type="time"
              value={dueTime}
              disabled={!dueDate || dueLocked}
              title={
                dueDate ? 'Необязательно: без времени срок до конца дня' : 'Сначала выберите дату'
              }
              onChange={(e) => setDueTime(e.target.value)}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={priority === 'urgent'}
              onChange={(e) => setPriority(e.target.checked ? 'urgent' : 'normal')}
            />
            Срочно
          </label>
        </div>
        {dueLocked && (
          <p className="muted form-hint">
            Срок меняет постановщик или владелец. Чтобы сдвинуть его, нажмите «Попросить перенос» в
            карточке задачи.
          </p>
        )}
        {error && <p className="danger">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={saving || !title.trim() || directionId === ''}
          >
            {saving ? 'Сохраняем…' : task ? 'Сохранить' : 'Создать'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
