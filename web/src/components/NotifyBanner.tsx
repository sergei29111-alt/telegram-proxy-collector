import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { Me } from '../../../shared/types';
import { api, errorText } from '../api/client';
import { keys } from '../api/hooks';
import { useStored } from '../lib';
import { isMiniApp, requestWriteAccess } from '../tg';
import { useToast } from '../toast';

/** Плашка «Включить уведомления», пока бот не может писать участнику в личку. */
export function NotifyBanner({ me }: { me: Me }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [hidden, setHidden] = useStored('notify.bannerHidden', false);
  const [busy, setBusy] = useState(false);
  if (hidden) return null;

  async function enable() {
    setBusy(true);
    try {
      // В Mini App — системный запрос разрешения; в браузере человек сам нажал Start у бота.
      if (isMiniApp && !(await requestWriteAccess())) {
        toast('Без разрешения бот не сможет присылать уведомления');
        return;
      }
      const { canDm } = await api<{ canDm: boolean }>('/api/me/dm-check', 'POST');
      qc.setQueryData<Me>(keys.me, (m) => (m ? { ...m, canDm } : m));
      toast(
        canDm
          ? 'Готово: бот написал вам в личку'
          : 'Бот пока не может вам написать. Откройте бота и нажмите Start',
      );
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="banner" role="status">
      <span>Включите уведомления: бот напишет, когда вам назначат задачу или подойдёт срок.</span>
      <span className="banner-actions">
        {!isMiniApp && (
          <a
            className="btn"
            href={`https://t.me/${me.botUsername}`}
            target="_blank"
            rel="noreferrer"
          >
            Открыть бота
          </a>
        )}
        <button type="button" className="btn btn-primary" onClick={enable} disabled={busy}>
          {isMiniApp ? 'Включить' : 'Проверить'}
        </button>
        <button type="button" className="btn" onClick={() => setHidden(true)}>
          Скрыть
        </button>
      </span>
    </div>
  );
}
