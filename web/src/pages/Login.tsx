import { useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { BotLoginStart, BotLoginStatus } from '../../../shared/types';
import { api, errorText } from '../api/client';
import { keys } from '../api/hooks';
import { NoAccess } from './NoAccess';

type State =
  | { step: 'idle' }
  | { step: 'starting' }
  | { step: 'waiting'; start: BotLoginStart; qr: string }
  | { step: 'expired' | 'denied' }
  | { step: 'no_access'; tgUserId: number }
  | { step: 'error'; message: string };

export function Login() {
  const qc = useQueryClient();
  const [state, setState] = useState<State>({ step: 'idle' });

  async function start() {
    setState({ step: 'starting' });
    try {
      const s = await api<BotLoginStart>('/api/auth/bot-login', 'POST');
      const qr = await QRCode.toDataURL(s.httpsUrl, { margin: 1, width: 220 });
      setState({ step: 'waiting', start: s, qr });
      // На компьютере с Telegram Desktop ссылка tg:// сразу открывает бота.
      window.location.href = s.tgUrl;
    } catch (e) {
      setState({ step: 'error', message: errorText(e) });
    }
  }

  const waiting = state.step === 'waiting';
  useEffect(() => {
    if (!waiting) return;
    let stop = false;
    const timer = setInterval(async () => {
      try {
        const r = await api<BotLoginStatus>('/api/auth/bot-login');
        if (stop) return;
        if (r.status === 'approved') {
          clearInterval(timer);
          await qc.invalidateQueries({ queryKey: keys.me });
        } else if (r.status === 'no_access') {
          setState({ step: 'no_access', tgUserId: r.tgUserId });
        } else if (r.status !== 'pending') {
          setState({ step: r.status });
        }
      } catch {
        // Сеть мигнула — спросим ещё раз через 2 секунды.
      }
    }, 2000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [waiting, qc]);

  if (state.step === 'no_access') return <NoAccess tgUserId={state.tgUserId} />;

  return (
    <main className="center-page">
      <div className="login">
        <h1>Доска задач</h1>
        {state.step === 'waiting' ? (
          <>
            <p>Telegram откроется — нажмите Start и подтвердите вход.</p>
            <a className="btn btn-primary btn-wide" href={state.start.tgUrl}>
              Открыть Telegram
            </a>
            <p className="muted">Или отсканируйте QR-код телефоном:</p>
            <img className="qr" src={state.qr} alt="QR-код для входа через Telegram" />
            <p className="muted small">
              <a href={state.start.httpsUrl} target="_blank" rel="noreferrer">
                {state.start.httpsUrl.replace('https://', '')}
              </a>
            </p>
            <p className="muted small">Ждём подтверждения…</p>
          </>
        ) : (
          <>
            {state.step === 'expired' && <p className="warn">Время входа истекло.</p>}
            {state.step === 'denied' && <p className="warn">Вход отменён в Telegram.</p>}
            {state.step === 'error' && <p className="danger">{state.message}</p>}
            <p>Вход через Telegram: без паролей, доступ по списку команды.</p>
            <button
              type="button"
              className="btn btn-primary btn-wide"
              onClick={start}
              disabled={state.step === 'starting'}
            >
              {state.step === 'idle' || state.step === 'starting'
                ? 'Войти через Telegram'
                : 'Попробовать ещё раз'}
            </button>
          </>
        )}
      </div>
    </main>
  );
}
