import { useEffect } from 'react';
import { Route, Switch, useLocation } from 'wouter';
import type { BoardResponse, Me } from '../../shared/types';
import { ApiFailure } from './api/client';
import { useBoard, useMe, useVersionPolling } from './api/hooks';
import { Archive } from './pages/Archive';
import { Board } from './pages/Board';
import { Login } from './pages/Login';
import { NoAccess } from './pages/NoAccess';
import { Recurring } from './pages/Recurring';
import { Settings } from './pages/Settings';
import { PresenceProvider } from './presence';
import { isMiniApp, startTaskId } from './tg';

// Ссылка t.me/<бот>?startapp=task_<id> открывает карточку один раз, при запуске.
let startHandled = false;

export function App() {
  const me = useMe();
  if (me.isLoading) return <Splash text="Загружаем…" />;
  if (me.isError) {
    const e = me.error;
    if (
      e instanceof ApiFailure &&
      e.code === 'NO_ACCESS' &&
      typeof e.details.tgUserId === 'number'
    ) {
      return <NoAccess tgUserId={e.details.tgUserId} />;
    }
    if (isMiniApp && e instanceof ApiFailure && e.status === 401) {
      return <Splash text="Не удалось войти из Telegram. Закройте доску и откройте снова." />;
    }
    return <Splash text="Сервер не отвечает. Обновите страницу через минуту." />;
  }
  if (!me.data) return <Login />;
  return <SignedIn me={me.data} />;
}

function SignedIn({ me }: { me: Me }) {
  const board = useBoard();
  const [, navigate] = useLocation();
  useVersionPolling();
  useEffect(() => {
    if (startHandled) return;
    startHandled = true;
    const id = startTaskId();
    if (id) navigate(`/t/${id}`, { replace: true });
  }, [navigate]);
  if (!board.data) {
    return (
      <Splash
        text={board.isError ? 'Не удалось загрузить доску. Обновите страницу.' : 'Загружаем доску…'}
      />
    );
  }
  const data = board.data;
  return (
    <PresenceProvider selfId={me.id} members={data.members}>
      <Routes me={me} data={data} />
    </PresenceProvider>
  );
}

function Routes({ me, data }: { me: Me; data: BoardResponse }) {
  return (
    <Switch>
      <Route path="/archive">
        <Archive me={me} board={data} />
      </Route>
      <Route path="/recurring">
        <Recurring me={me} board={data} />
      </Route>
      <Route path="/settings">
        <Settings me={me} board={data} />
      </Route>
      <Route path="/t/:id">
        {(params) => <Board me={me} board={data} taskId={Number(params.id) || null} />}
      </Route>
      <Route>
        <Board me={me} board={data} taskId={null} />
      </Route>
    </Switch>
  );
}

function Splash({ text }: { text: string }) {
  return (
    <main className="center-page">
      <p className="muted">{text}</p>
    </main>
  );
}
