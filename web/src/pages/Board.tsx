import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'wouter';
import {
  type BoardFilter,
  columns,
  counters,
  EMPTY_FILTER,
  filterTasks,
} from '../../../shared/board';
import { plural } from '../../../shared/dates';
import { can } from '../../../shared/permissions';
import {
  type BoardResponse,
  COLUMN_LABEL,
  type Me,
  STATUSES,
  type Status,
  type Task,
} from '../../../shared/types';
import { taskApi, useTaskAction } from '../api/hooks';
import { useLookup, useMskTime } from '../components/bits';
import { Card } from '../components/Card';
import { Layout } from '../components/Layout';
import { TaskForm } from '../components/TaskForm';
import { TaskSheet } from '../components/TaskSheet';
import { useMove } from '../components/useMove';
import { useMediaQuery, useStored } from '../lib';

export function Board({
  me,
  board,
  taskId,
}: {
  me: Me;
  board: BoardResponse;
  taskId: number | null;
}) {
  const [, navigate] = useLocation();
  const wide = useMediaQuery('(min-width: 900px)');
  const [filter, setFilter] = useStored<BoardFilter>('board.filter', EMPTY_FILTER);
  const [tab, setTab] = useStored<Status>('board.tab', 'in_progress');
  const [creating, setCreating] = useState(false);
  const { move, dialog } = useMove(me);
  const take = useTaskAction(taskApi.update);

  // ?task=123 из ссылок бота открывает карточку.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('task');
    if (id && /^\d+$/.test(id)) navigate(`/t/${id}`, { replace: true });
  }, [navigate]);

  const directions = useLookup(board.directions);
  const members = useLookup(board.members);
  const active = board.directions.filter((d) => !d.archivedAt);
  // Направление, которого нет в списке (удалили из фильтра), не прячет задачи.
  const safeFilter = {
    ...filter,
    directionIds: filter.directionIds.filter((id) => directions.has(id)),
  };
  const visible = filterTasks(board.tasks, safeFilter, me.id);
  const time = useMskTime();
  const cols = useMemo(() => columns(visible, board.today, time), [visible, board.today, time]);
  const c = counters(visible, board.today, time);

  const open = (t: Task) => navigate(`/t/${t.id}`);
  const onTake = (t: Task) =>
    take.mutate({
      id: t.id,
      vars: { assigneeId: me.id, expectedVersion: t.version },
      optimistic: { assigneeId: me.id },
    });

  const cardProps = (t: Task) => ({
    task: t,
    me,
    today: board.today,
    time,
    direction: directions.get(t.directionId),
    assignee: t.assigneeId ? members.get(t.assigneeId) : undefined,
    onOpen: open,
    onMove: move,
    onTake,
  });

  const toggleDirection = (id: number) =>
    setFilter({
      ...filter,
      directionIds: filter.directionIds.includes(id)
        ? filter.directionIds.filter((x) => x !== id)
        : [...filter.directionIds, id],
    });

  const canCreate = can(me, 'task.create');
  const defaultDirection =
    safeFilter.directionIds.length === 1
      ? safeFilter.directionIds[0]
      : board.directions.find((d) => d.isDefault)?.id;

  const counterPills = (
    <div className="stat">
      <span className="pill">Открыто: {c.open}</span>
      <span className="pill">В работе: {c.inProgress}</span>
      <span className={`pill${c.overdue ? ' pill-danger' : ''}`}>Просрочено: {c.overdue}</span>
      <span className="pill">
        Готово за {board.doneVisibleDays} {plural(board.doneVisibleDays, ['день', 'дня', 'дней'])}:{' '}
        {c.doneRecent}
      </span>
      {canCreate && wide && (
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          + Задача
        </button>
      )}
    </div>
  );

  const empty = (
    <div className="empty">
      Здесь пусто
      {canCreate && (
        <button type="button" className="btn btn-small" onClick={() => setCreating(true)}>
          + Задача
        </button>
      )}
    </div>
  );

  return (
    <Layout me={me} extra={counterPills}>
      <div className="filters">
        <button
          type="button"
          className={`chip${filter.mine ? ' on' : ''}`}
          onClick={() => setFilter({ ...filter, mine: !filter.mine })}
          aria-pressed={filter.mine}
        >
          Мои
        </button>
        <button
          type="button"
          className={`chip${safeFilter.directionIds.length === 0 ? ' on' : ''}`}
          onClick={() => setFilter({ ...filter, directionIds: [] })}
          aria-pressed={safeFilter.directionIds.length === 0}
        >
          Все направления
        </button>
        {active.map((d) => (
          <button
            key={d.id}
            type="button"
            className={`chip${safeFilter.directionIds.includes(d.id) ? ' on' : ''}`}
            onClick={() => toggleDirection(d.id)}
            aria-pressed={safeFilter.directionIds.includes(d.id)}
          >
            {d.name}
          </button>
        ))}
        <label className="assignee-filter">
          Исполнитель:{' '}
          <select
            value={filter.assignee === null ? '' : String(filter.assignee)}
            onChange={(e) => {
              const v = e.target.value;
              setFilter({
                ...filter,
                assignee: v === '' ? null : v === 'none' ? 'none' : Number(v),
              });
            }}
          >
            <option value="">все</option>
            <option value="none">без исполнителя</option>
            {board.members
              .filter((m) => m.isActive && m.role !== 'viewer')
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                </option>
              ))}
          </select>
        </label>
      </div>

      {wide ? (
        <DesktopColumns
          cols={cols}
          counts={c.byStatus}
          cardProps={cardProps}
          onDrop={move}
          empty={empty}
        />
      ) : (
        <>
          <div className="tabs" role="tablist">
            {STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={tab === s}
                className={`tab${tab === s ? ' on' : ''}`}
                onClick={() => setTab(s)}
              >
                {COLUMN_LABEL[s]} {c.byStatus[s]}
              </button>
            ))}
          </div>
          <div className="column-mobile">
            {cols[tab].length === 0
              ? empty
              : cols[tab].map((t) => <Card key={t.id} {...cardProps(t)} />)}
          </div>
          {canCreate && (
            <button
              type="button"
              className="fab"
              aria-label="Новая задача"
              onClick={() => setCreating(true)}
            >
              +
            </button>
          )}
        </>
      )}

      {creating && (
        <TaskForm
          board={board}
          me={me}
          defaultDirectionId={defaultDirection}
          onClose={() => setCreating(false)}
          onSaved={(t) => {
            setCreating(false);
            navigate(`/t/${t.id}`);
          }}
        />
      )}
      {taskId !== null && (
        <TaskSheet id={taskId} me={me} board={board} onClose={() => navigate('/')} />
      )}
      {dialog}
    </Layout>
  );
}

function DesktopColumns({
  cols,
  counts,
  cardProps,
  onDrop,
  empty,
}: {
  cols: Record<Status, Task[]>;
  counts: Record<Status, number>;
  cardProps: (t: Task) => React.ComponentProps<typeof Card>;
  onDrop: (task: Task, to: Status) => void;
  empty: React.ReactNode;
}) {
  // Перетаскивание начинается после сдвига на 6 px, поэтому клик открывает карточку.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const [dragged, setDragged] = useState<Task | null>(null);

  const onStart = (e: DragStartEvent) => setDragged((e.active.data.current?.task as Task) ?? null);
  const onEnd = (e: DragEndEvent) => {
    setDragged(null);
    const task = e.active.data.current?.task as Task | undefined;
    const to = e.over?.id as Status | undefined;
    if (task && to && to !== task.status) onDrop(task, to);
  };

  return (
    <DndContext
      sensors={sensors}
      onDragStart={onStart}
      onDragEnd={onEnd}
      onDragCancel={() => setDragged(null)}
    >
      <div className="board">
        {STATUSES.map((s) => (
          <Column key={s} status={s} count={counts[s]}>
            {cols[s].length === 0 && s === 'new'
              ? empty
              : cols[s].map((t) => <Card key={t.id} {...cardProps(t)} draggable />)}
          </Column>
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragged ? <Card {...cardProps(dragged)} overlay /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({
  status,
  count,
  children,
}: {
  status: Status;
  count: number;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  return (
    <section
      ref={setNodeRef}
      className={`col${isOver ? ' col-over' : ''}`}
      aria-label={COLUMN_LABEL[status]}
    >
      <h2>
        {COLUMN_LABEL[status]} <span>{count}</span>
      </h2>
      {children}
    </section>
  );
}
