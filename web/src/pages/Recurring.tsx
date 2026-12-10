// Регулярные задачи (добавлено 10.12): образцы, по которым бот создаёт задачи по расписанию.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { can } from '../../../shared/permissions';
import {
  describeDue,
  describeNext,
  describeSchedule,
  WEEKDAY_SHORT,
} from '../../../shared/recurring';
import type { BoardResponse, Me, Priority, RecurringTask, Schedule } from '../../../shared/types';
import { api, errorText } from '../api/client';
import { Avatar, Modal, Tag } from '../components/bits';
import { Layout } from '../components/Layout';
import { askConfirm, useClosingConfirmation, useTelegramBack } from '../tg';
import { useToast } from '../toast';

const KEY = ['recurring'] as const;
const WORKDAYS = [1, 2, 3, 4, 5];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

type Input = Omit<RecurringTask, 'id' | 'creatorId' | 'createdAt'>;

const inputOf = (r: RecurringTask): Input => ({
  title: r.title,
  description: r.description,
  directionId: r.directionId,
  assigneeId: r.assigneeId,
  priority: r.priority,
  schedule: r.schedule,
  createTime: r.createTime,
  dueOffsetDays: r.dueOffsetDays,
  dueTime: r.dueTime,
  isActive: r.isActive,
});

function useSave() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: number; input: Input }) =>
      id
        ? api<RecurringTask>(`/api/recurring/${id}`, 'PUT', input)
        : api<RecurringTask>('/api/recurring', 'POST', input),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function Recurring({ me, board }: { me: Me; board: BoardResponse }) {
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: KEY, queryFn: () => api<RecurringTask[]>('/api/recurring') });
  const save = useSave();
  const remove = useMutation({
    mutationFn: (id: number) => api(`/api/recurring/${id}`, 'DELETE'),
    onError: (e) => toast(errorText(e)),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
  const [editing, setEditing] = useState<RecurringTask | 'new' | null>(null);
  const directions = new Map(board.directions.map((d) => [d.id, d]));
  const members = new Map(board.members.map((m) => [m.id, m]));
  const now = new Date();

  return (
    <Layout me={me}>
      <div className="page">
        <h2>Регулярные задачи</h2>
        <p className="muted">
          По расписанию бот сам создаёт задачу в «Новых», исполнитель получает уведомление.
        </p>
        {can(me, 'recurring.create') && (
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            + Регулярная задача
          </button>
        )}
        <section className="panel">
          {list.isLoading && <p className="muted">Загружаем…</p>}
          {list.isError && <p className="danger">Не удалось загрузить список.</p>}
          {list.data?.length === 0 && <p className="muted">Пока нет регулярных задач.</p>}
          <div className="table">
            {list.data?.map((r) => {
              const editable = can(me, 'recurring.edit', r);
              return (
                <div key={r.id} className={`recurring${r.isActive ? '' : ' row-off'}`}>
                  <div className="recurring-head">
                    <b>🔁 {r.title}</b>
                    {r.priority === 'urgent' && <span className="pill pill-danger">срочно</span>}
                    {!r.isActive && <span className="pill">на паузе</span>}
                  </div>
                  <div className="meta">
                    <Tag direction={directions.get(r.directionId)} />
                    <Avatar member={r.assigneeId ? members.get(r.assigneeId) : undefined} />
                    <span>
                      {r.assigneeId
                        ? (members.get(r.assigneeId)?.displayName ?? '—')
                        : 'без исполнителя'}
                    </span>
                  </div>
                  <div className="muted small">
                    {describeSchedule(r.schedule, r.createTime)} ·{' '}
                    {describeDue(r.dueOffsetDays, r.dueTime)}
                    {r.isActive && ` · ${describeNext(r, now)}`}
                  </div>
                  {editable && (
                    <div className="recurring-actions">
                      <button type="button" className="btn btn-small" onClick={() => setEditing(r)}>
                        Изменить
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={save.isPending}
                        onClick={() =>
                          save.mutate(
                            { id: r.id, input: { ...inputOf(r), isActive: !r.isActive } },
                            { onError: (e) => toast(errorText(e)) },
                          )
                        }
                      >
                        {r.isActive ? 'Пауза' : 'Включить'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-small btn-ghost-danger"
                        disabled={remove.isPending}
                        onClick={async () => {
                          if (await askConfirm(`Удалить регулярную задачу «${r.title}»?`)) {
                            remove.mutate(r.id);
                          }
                        }}
                      >
                        Удалить
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
      {editing && (
        <RecurringForm
          me={me}
          board={board}
          initial={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Layout>
  );
}

type Mode = 'daily' | 'workdays' | 'weekly' | 'monthly';

const modeOf = (s: Schedule): Mode =>
  s.kind === 'weekly' && s.days.join() === WORKDAYS.join() ? 'workdays' : s.kind;

function RecurringForm({
  me,
  board,
  initial,
  onClose,
}: {
  me: Me;
  board: BoardResponse;
  initial?: RecurringTask;
  onClose: () => void;
}) {
  const save = useSave();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [directionId, setDirectionId] = useState<number | ''>(initial?.directionId ?? '');
  const [assigneeId, setAssigneeId] = useState<number | null>(initial?.assigneeId ?? null);
  const [priority, setPriority] = useState<Priority>(initial?.priority ?? 'normal');
  const [mode, setMode] = useState<Mode>(initial ? modeOf(initial.schedule) : 'workdays');
  const [days, setDays] = useState<number[]>(
    initial?.schedule.kind === 'weekly' ? initial.schedule.days : [1],
  );
  const [monthDay, setMonthDay] = useState(
    initial?.schedule.kind === 'monthly' ? initial.schedule.day : 1,
  );
  const [createTime, setCreateTime] = useState(initial?.createTime ?? '10:00');
  const [due, setDue] = useState<'none' | 'same' | 'later'>(
    initial?.dueOffsetDays === null ? 'none' : (initial?.dueOffsetDays ?? 0) > 0 ? 'later' : 'same',
  );
  const [dueDays, setDueDays] = useState(Math.max(1, initial?.dueOffsetDays ?? 1));
  const [dueTime, setDueTime] = useState(initial?.dueTime ?? '');
  const [error, setError] = useState<string | null>(null);

  const dirty = title !== (initial?.title ?? '') || description !== (initial?.description ?? '');
  useTelegramBack(true, () => {
    if (!dirty) return onClose();
    void askConfirm('Закрыть без сохранения?').then((ok) => ok && onClose());
  });
  useClosingConfirmation(dirty);

  const directions = board.directions.filter((d) => !d.archivedAt || d.id === initial?.directionId);
  const assignees = board.members.filter(
    (m) => (m.isActive && m.role !== 'viewer') || m.id === initial?.assigneeId,
  );

  const schedule = (): Schedule =>
    mode === 'daily'
      ? { kind: 'daily' }
      : mode === 'workdays'
        ? { kind: 'weekly', days: WORKDAYS }
        : mode === 'weekly'
          ? { kind: 'weekly', days }
          : { kind: 'monthly', day: monthDay };

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || directionId === '') return;
    setError(null);
    const dueOffsetDays = due === 'none' ? null : due === 'same' ? 0 : dueDays;
    save.mutate(
      {
        id: initial?.id,
        input: {
          title: title.trim(),
          description,
          directionId,
          assigneeId,
          priority,
          schedule: schedule(),
          createTime,
          dueOffsetDays,
          dueTime: dueOffsetDays === null ? null : dueTime || null,
          isActive: initial?.isActive ?? true,
        },
      },
      { onSuccess: onClose, onError: (err) => setError(errorText(err)) },
    );
  }

  return (
    <Modal
      title={initial ? 'Правка регулярной задачи' : 'Новая регулярная задача'}
      onClose={onClose}
    >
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
            rows={3}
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
            Когда создавать
            <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
              <option value="daily">Каждый день</option>
              <option value="workdays">По будням</option>
              <option value="weekly">По дням недели</option>
              <option value="monthly">Раз в месяц</option>
            </select>
          </label>
          <label>
            Во сколько
            <input
              type="time"
              value={createTime}
              onChange={(e) => setCreateTime(e.target.value)}
              required
            />
          </label>
        </div>
        {mode === 'weekly' && (
          <fieldset className="weekdays" aria-label="Дни недели">
            {WEEK.map((d) => (
              <button
                key={d}
                type="button"
                className={`chip${days.includes(d) ? ' on' : ''}`}
                aria-pressed={days.includes(d)}
                onClick={() =>
                  setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])
                }
              >
                {WEEKDAY_SHORT[d]}
              </button>
            ))}
          </fieldset>
        )}
        {mode === 'monthly' && (
          <label>
            Число месяца
            <input
              type="number"
              min={1}
              max={31}
              value={monthDay}
              onChange={(e) => setMonthDay(Number(e.target.value))}
              title="Если такого числа в месяце нет — в последний день месяца"
            />
          </label>
        )}
        <div className="form-row">
          <label>
            Срок
            <select value={due} onChange={(e) => setDue(e.target.value as typeof due)}>
              <option value="none">Без срока</option>
              <option value="same">В тот же день</option>
              <option value="later">Через несколько дней</option>
            </select>
          </label>
          {due === 'later' ? (
            <label>
              Через сколько дней
              <input
                type="number"
                min={1}
                max={60}
                value={dueDays}
                onChange={(e) => setDueDays(Number(e.target.value))}
              />
            </label>
          ) : (
            <span />
          )}
        </div>
        <div className="form-row">
          <label>
            Время срока
            <input
              type="time"
              value={dueTime}
              disabled={due === 'none'}
              title="Необязательно: без времени срок до конца дня"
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
        {error && <p className="danger">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={save.isPending || !title.trim() || directionId === ''}
          >
            {save.isPending ? 'Сохраняем…' : initial ? 'Сохранить' : 'Создать'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
