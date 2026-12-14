import { useState } from 'react';
import { formatDateTime } from '../../../shared/dates';
import { can } from '../../../shared/permissions';
import { presenceLabel } from '../../../shared/presence';
import {
  type BoardResponse,
  type Direction,
  type Me,
  type Member,
  NOTIFY_LABEL,
  type NotifySettings,
  ROLE_LABEL,
  type Role,
} from '../../../shared/types';
import { api } from '../api/client';
import { useAccessRequests, useAdminAction, useSettings } from '../api/hooks';
import { Avatar, colorVar } from '../components/bits';
import { Layout } from '../components/Layout';
import { usePresence } from '../presence';

export function Settings({ me, board }: { me: Me; board: BoardResponse }) {
  const owner = can(me, 'admin');
  return (
    <Layout me={me}>
      <div className="page settings">
        <h2>Настройки</h2>
        <MyNotifications me={me} />
        {owner && <AccessRequests />}
        {owner && <Members me={me} members={board.members} />}
        {owner && <Directions directions={board.directions} />}
      </div>
    </Layout>
  );
}

function MyNotifications({ me }: { me: Me }) {
  const save = useAdminAction((notify: Partial<NotifySettings>) =>
    api('/api/me', 'PATCH', { notify }),
  );
  return (
    <section className="panel">
      <h3>Когда меня упоминать</h3>
      <p className="muted small">
        Бот пишет о задачах в группу, в топик дайджеста. Если вас упомянули, Telegram пришлёт
        оповещение. Отметьте, в каких случаях это нужно.
      </p>
      {(Object.keys(NOTIFY_LABEL) as (keyof NotifySettings)[]).map((k) => (
        <label key={k} className="check">
          <input
            type="checkbox"
            checked={me.notify[k]}
            onChange={(e) => save.mutate({ [k]: e.target.checked })}
          />
          {NOTIFY_LABEL[k]}
        </label>
      ))}
    </section>
  );
}

function AccessRequests() {
  const requests = useAccessRequests(true);
  const [roles, setRoles] = useState<Record<number, 'member' | 'viewer'>>({});
  const approve = useAdminAction((v: { id: number; role: 'member' | 'viewer' }) =>
    api(`/api/access-requests/${v.id}/approve`, 'POST', { role: v.role }),
  );
  const reject = useAdminAction((id: number) => api(`/api/access-requests/${id}/reject`, 'POST'));
  const list = requests.data ?? [];
  return (
    <section className="panel">
      <h3>
        Запросы доступа {list.length > 0 && <span className="pill pill-danger">{list.length}</span>}
      </h3>
      {list.length === 0 && <p className="muted">Новых запросов нет.</p>}
      {list.map((r) => {
        const name = [r.firstName, r.lastName].filter(Boolean).join(' ') || 'Без имени';
        const role = roles[r.tgUserId] ?? 'member';
        return (
          <div key={r.tgUserId} className="row">
            <div className="grow">
              <b>{name}</b> {r.username && <span className="muted">@{r.username}</span>}
              <div className="muted small">
                ID {r.tgUserId} · {formatDateTime(r.requestedAt)}
              </div>
            </div>
            <select
              value={role}
              onChange={(e) =>
                setRoles({ ...roles, [r.tgUserId]: e.target.value as 'member' | 'viewer' })
              }
            >
              <option value="member">Участник</option>
              <option value="viewer">Наблюдатель</option>
            </select>
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => approve.mutate({ id: r.tgUserId, role })}
            >
              Дать доступ
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => reject.mutate(r.tgUserId)}
            >
              Отклонить
            </button>
          </div>
        );
      })}
    </section>
  );
}

function Members({ me, members }: { me: Me; members: Member[] }) {
  const patch = useAdminAction((v: { id: number } & Partial<Member>) => {
    const { id, ...body } = v;
    return api(`/api/members/${id}`, 'PATCH', body);
  });
  const add = useAdminAction((v: { id: number; displayName: string; role: Role }) =>
    api('/api/members', 'POST', v),
  );
  const [form, setForm] = useState({ id: '', displayName: '', role: 'member' as Role });

  return (
    <section className="panel">
      <h3>Участники</h3>
      <PresenceSwitch />
      <div className="table">
        {members.map((m) => (
          <MemberRow
            key={m.id}
            member={m}
            self={m.id === me.id}
            onPatch={(v) => patch.mutate({ id: m.id, ...v })}
          />
        ))}
      </div>
      <form
        className="row add-row"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(
            { id: Number(form.id), displayName: form.displayName.trim(), role: form.role },
            { onSuccess: () => setForm({ id: '', displayName: '', role: 'member' }) },
          );
        }}
      >
        <input
          placeholder="Telegram ID"
          inputMode="numeric"
          value={form.id}
          onChange={(e) => setForm({ ...form, id: e.target.value.replace(/\D/g, '') })}
          required
        />
        <input
          placeholder="Имя"
          value={form.displayName}
          onChange={(e) => setForm({ ...form, displayName: e.target.value })}
          maxLength={40}
          required
        />
        <select
          value={form.role}
          onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
        >
          <option value="member">Участник</option>
          <option value="viewer">Наблюдатель</option>
          <option value="owner">Владелец</option>
        </select>
        <button type="submit" className="btn btn-small">
          Добавить
        </button>
      </form>
      <p className="muted small">
        Обычно добавлять вручную не нужно: человек входит через бота, а вы одобряете запрос выше.
      </p>
    </section>
  );
}

/** Кто сейчас на доске: только владельцу или всей команде (добавлено 14.12). */
function PresenceSwitch() {
  const settings = useSettings(true);
  const save = useAdminAction((v: boolean) =>
    api('/api/settings', 'PATCH', { presence_visible_to_all: v }),
  );
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.data?.presence_visible_to_all ?? false}
          disabled={!settings.data || save.isPending}
          onChange={(e) => save.mutate(e.target.checked)}
        />
        Показывать всей команде, кто сейчас на доске
      </label>
      <p className="muted small">
        Зелёная точка у аватара — доска открыта в браузере или в Telegram, и человек что-то делал на
        ней в последние 5 минут. Выключено — это видите только вы.
      </p>
    </>
  );
}

function MemberRow({
  member: m,
  self,
  onPatch,
}: {
  member: Member;
  self: boolean;
  onPatch: (v: Partial<Member>) => void;
}) {
  const [name, setName] = useState(m.displayName);
  const [initials, setInitials] = useState(m.initials);
  const presence = usePresence();
  const entry = presence?.entries.get(m.id);
  return (
    <div className={`row${m.isActive ? '' : ' row-off'}`}>
      <Avatar member={m} />
      <input
        className="grow"
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
        onBlur={() =>
          name.trim() && name !== m.displayName && onPatch({ displayName: name.trim() })
        }
        aria-label="Имя"
      />
      <input
        className="initials"
        value={initials}
        maxLength={2}
        onChange={(e) => setInitials(e.target.value)}
        onBlur={() =>
          initials.trim() && initials !== m.initials && onPatch({ initials: initials.trim() })
        }
        aria-label="Инициалы"
      />
      <span className="muted small">{m.username ? `@${m.username}` : `ID ${m.id}`}</span>
      {presence && m.isActive && (
        <span className={`small ${entry?.online ? 'presence-on' : 'muted'}`}>
          {self ? 'это вы' : presenceLabel(entry, new Date())}
        </span>
      )}
      <select
        value={m.role}
        disabled={self}
        onChange={(e) => onPatch({ role: e.target.value as Role })}
        aria-label="Роль"
      >
        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
          <option key={r} value={r}>
            {ROLE_LABEL[r]}
          </option>
        ))}
      </select>
      {!self && (
        <button
          type="button"
          className="btn btn-small"
          onClick={() => onPatch({ isActive: !m.isActive })}
        >
          {m.isActive ? 'Отключить' : 'Включить'}
        </button>
      )}
    </div>
  );
}

function Directions({ directions }: { directions: Direction[] }) {
  const patch = useAdminAction((v: { id: number } & Record<string, unknown>) => {
    const { id, ...body } = v;
    return api(`/api/directions/${id}`, 'PATCH', body);
  });
  const add = useAdminAction((v: Record<string, unknown>) => api('/api/directions', 'POST', v));
  const [form, setForm] = useState({ name: '', shortName: '', color: '#6b7280', topicId: '' });
  const sorted = [...directions].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

  const swap = (i: number, j: number) => {
    const a = sorted[i];
    const b = sorted[j];
    if (!a || !b) return;
    patch.mutate({
      id: a.id,
      sortOrder: b.sortOrder === a.sortOrder ? b.sortOrder + (j > i ? 1 : -1) : b.sortOrder,
    });
    patch.mutate({ id: b.id, sortOrder: a.sortOrder });
  };

  return (
    <section className="panel">
      <h3>Направления</h3>
      <div className="table">
        {sorted.map((d, i) => (
          <DirectionRow
            key={d.id}
            d={d}
            first={i === 0}
            last={i === sorted.length - 1}
            onUp={() => swap(i, i - 1)}
            onDown={() => swap(i, i + 1)}
            onPatch={(v) => patch.mutate({ id: d.id, ...v })}
          />
        ))}
      </div>
      <form
        className="row add-row"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(
            {
              name: form.name.trim(),
              shortName: (form.shortName || form.name).trim(),
              color: form.color,
              topicId: form.topicId ? Number(form.topicId) : null,
            },
            {
              onSuccess: () => setForm({ name: '', shortName: '', color: '#6b7280', topicId: '' }),
            },
          );
        }}
      >
        <input
          placeholder="Название"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          maxLength={60}
          required
        />
        <input
          placeholder="Тег"
          value={form.shortName}
          onChange={(e) => setForm({ ...form, shortName: e.target.value })}
          maxLength={30}
        />
        <input
          type="color"
          value={form.color}
          onChange={(e) => setForm({ ...form, color: e.target.value })}
          aria-label="Цвет"
        />
        <input
          placeholder="ID топика"
          inputMode="numeric"
          value={form.topicId}
          onChange={(e) => setForm({ ...form, topicId: e.target.value.replace(/\D/g, '') })}
        />
        <button type="submit" className="btn btn-small">
          Добавить
        </button>
      </form>
    </section>
  );
}

function DirectionRow({
  d,
  first,
  last,
  onUp,
  onDown,
  onPatch,
}: {
  d: Direction;
  first: boolean;
  last: boolean;
  onUp: () => void;
  onDown: () => void;
  onPatch: (v: Record<string, unknown>) => void;
}) {
  const [name, setName] = useState(d.name);
  const [short, setShort] = useState(d.shortName);
  const [topic, setTopic] = useState(d.topicId === null ? '' : String(d.topicId));
  return (
    <div className={`row${d.archivedAt ? ' row-off' : ''}`}>
      <span className="tag" style={colorVar(d)}>
        {d.shortName}
      </span>
      <input
        className="grow"
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name.trim() && name !== d.name && onPatch({ name: name.trim() })}
        aria-label="Название"
      />
      <input
        value={short}
        maxLength={30}
        onChange={(e) => setShort(e.target.value)}
        onBlur={() => short.trim() && short !== d.shortName && onPatch({ shortName: short.trim() })}
        aria-label="Тег"
      />
      <input
        type="color"
        value={d.color}
        onChange={(e) => onPatch({ color: e.target.value })}
        aria-label="Цвет"
      />
      <input
        className="topic"
        value={topic}
        inputMode="numeric"
        placeholder="топик"
        onChange={(e) => setTopic(e.target.value.replace(/\D/g, ''))}
        onBlur={() => {
          const v = topic ? Number(topic) : null;
          if (v !== d.topicId) onPatch({ topicId: v });
        }}
        aria-label="ID топика"
      />
      <button type="button" className="icon-btn" disabled={first} onClick={onUp} aria-label="Выше">
        ↑
      </button>
      <button type="button" className="icon-btn" disabled={last} onClick={onDown} aria-label="Ниже">
        ↓
      </button>
      {d.isDefault ? (
        <span className="muted small">по умолчанию</span>
      ) : (
        <button
          type="button"
          className="btn btn-small"
          onClick={() => onPatch({ archived: !d.archivedAt })}
        >
          {d.archivedAt ? 'Вернуть' : 'В архив'}
        </button>
      )}
    </div>
  );
}
