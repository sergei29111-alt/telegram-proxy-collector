import { Route, Switch } from 'wouter';
import type { Me } from '../../shared/types';
import { useBoard, useMe, useVersionPolling } from './api/hooks';
import { Archive } from './pages/Archive';
import { Board } from './pages/Board';
import { Login } from './pages/Login';
import { Settings } from './pages/Settings';

export function App() {
  const me = useMe();
  if (me.isLoading) return <Splash text="Загружаем…" />;
  if (me.isError) return <Splash text="Сервер не отвечает. Обновите страницу через минуту." />;
  if (!me.data) return <Login />;
  return <SignedIn me={me.data} />;
}

function SignedIn({ me }: { me: Me }) {
  const board = useBoard();
  useVersionPolling();
  if (!board.data) {
    return (
      <Splash
        text={board.isError ? 'Не удалось загрузить доску. Обновите страницу.' : 'Загружаем доску…'}
      />
    );
  }
  const data = board.data;
  return (
    <Switch>
      <Route path="/archive">
        <Archive me={me} board={data} />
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
