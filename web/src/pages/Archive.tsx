import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import type { BoardResponse, Me } from '../../../shared/types';
import { useArchive } from '../api/hooks';
import { Avatar, colorVar, Due, Tag, useLookup } from '../components/bits';
import { Layout } from '../components/Layout';

export function Archive({ me, board }: { me: Me; board: BoardResponse }) {
  const [, navigate] = useLocation();
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [direction, setDirection] = useState<number | null>(null);
  const archive = useArchive(q, direction);
  const directions = useLookup(board.directions);
  const members = useLookup(board.members);

  useEffect(() => {
    const t = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);

  const tasks = archive.data?.pages.flatMap((p) => p.tasks) ?? [];

  return (
    <Layout me={me}>
      <div className="page">
        <h2>Архив</h2>
        <p className="muted">
          Готовые задачи старше {board.doneVisibleDays} дней. Свежие готовые — на доске.
        </p>
        <div className="archive-search">
          <input
            type="search"
            placeholder="Поиск по названию"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <select
            value={direction ?? ''}
            onChange={(e) => setDirection(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">Все направления</option>
            {board.directions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        {archive.isLoading ? (
          <p className="muted">Загружаем…</p>
        ) : tasks.length === 0 ? (
          <div className="empty">Здесь пусто</div>
        ) : (
          <ul className="archive-list">
            {tasks.map((t) => (
              <li key={t.id}>
                <button
                  type="button"
                  className="card card-done archive-card"
                  style={colorVar(directions.get(t.directionId))}
                  onClick={() => navigate(`/t/${t.id}`)}
                >
                  <span className="card-title">{t.title}</span>
                  <span className="meta">
                    <Tag direction={directions.get(t.directionId)} />
                    <Avatar member={t.assigneeId ? members.get(t.assigneeId) : undefined} />
                    <Due task={t} today={board.today} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {archive.hasNextPage && (
          <button
            type="button"
            className="btn"
            onClick={() => archive.fetchNextPage()}
            disabled={archive.isFetchingNextPage}
          >
            Показать ещё
          </button>
        )}
      </div>
    </Layout>
  );
}
