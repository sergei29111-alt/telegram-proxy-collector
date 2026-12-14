// Кнопка в шапке: кто сейчас на доске, а по нажатию — вся команда с «был(а) …» (добавлено 14.12).
import { useEffect, useRef, useState } from 'react';
import { presenceLabel } from '../../../shared/presence';
import type { Member, PresenceEntry } from '../../../shared/types';
import { usePresence } from '../presence';
import { Avatar } from './bits';

const FACES = 3;

function byRecent(a: PresenceEntry | undefined, b: PresenceEntry | undefined): number {
  if (!!a?.online !== !!b?.online) return a?.online ? -1 : 1;
  return (b?.lastSeenAt ?? '').localeCompare(a?.lastSeenAt ?? '');
}

export function WhoIsHere() {
  const presence = usePresence();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!presence) return null;
  const people: { member: Member; entry: PresenceEntry | undefined }[] = presence.members
    .filter((m) => m.isActive && m.id !== presence.selfId)
    .map((member) => ({ member, entry: presence.entries.get(member.id) }))
    .sort((a, b) => byRecent(a.entry, b.entry));
  if (people.length === 0) return null;
  const here = people.filter((p) => p.entry?.online);
  const now = new Date();
  const only = here.length === 1 ? here[0] : undefined;

  return (
    <div className="presence" ref={box}>
      <button
        type="button"
        className={`presence-btn${here.length ? ' on' : ''}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title="Кто сейчас на доске"
      >
        {here.length > 0 ? (
          <>
            <span className="presence-faces">
              {here.slice(0, FACES).map((p) => (
                <Avatar key={p.member.id} member={p.member} size={22} />
              ))}
            </span>
            {only
              ? `${only.member.displayName} на доске`
              : `${here.length > FACES ? `+${here.length - FACES} ` : ''}на доске`}
          </>
        ) : (
          <>
            <span className="presence-none" />
            Сейчас никого
          </>
        )}
      </button>
      {open && (
        <div className="presence-menu" role="dialog" aria-label="Кто на доске">
          {people.map(({ member, entry }) => (
            <div key={member.id} className="presence-row">
              <Avatar member={member} />
              <span className="presence-name">{member.displayName}</span>
              <span className={entry?.online ? 'presence-on' : 'muted'}>
                {presenceLabel(entry, now)}
              </span>
            </div>
          ))}
          <p className="muted small presence-hint">
            Зелёная точка — доска открыта и человек что-то делал на ней в последние 5 минут.
          </p>
        </div>
      )}
    </div>
  );
}
