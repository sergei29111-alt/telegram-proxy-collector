import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { Me } from '../../../shared/types';
import { api } from '../api/client';
import { keys } from '../api/hooks';
import { isMiniApp, useTelegramBack } from '../tg';
import { NotifyBanner } from './NotifyBanner';

export function Layout({
  me,
  children,
  extra,
}: {
  me: Me;
  children: ReactNode;
  extra?: ReactNode;
}) {
  const qc = useQueryClient();
  const [location, navigate] = useLocation();
  // Архив, регулярные задачи и настройки: «Назад» возвращает на доску. Карточка закрывается сама.
  useTelegramBack(
    location === '/archive' || location === '/settings' || location === '/recurring',
    () => navigate('/'),
  );
  const logout = async () => {
    await api('/api/auth/logout', 'POST').catch(() => {});
    qc.clear();
    qc.setQueryData(keys.me, null);
  };
  const nav = (href: string, label: string) => (
    <Link href={href} className={`nav-link${location === href ? ' on' : ''}`}>
      {label}
    </Link>
  );
  return (
    <>
      <header className="top">
        <h1>
          <Link href="/">Задачи команды</Link>
        </h1>
        {extra}
        <nav className="nav">
          {nav('/', 'Доска')}
          {nav('/archive', 'Архив')}
          {nav('/recurring', 'Регулярные')}
          {nav('/settings', 'Настройки')}
          {!isMiniApp && (
            <button type="button" className="nav-link" onClick={logout} title={me.displayName}>
              Выйти
            </button>
          )}
        </nav>
      </header>
      {!me.canDm && <NotifyBanner me={me} />}
      {children}
    </>
  );
}
