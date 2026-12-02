import { useEffect, useState } from 'react';

type Health = 'checking' | 'ok' | 'down';

const healthText: Record<Health, string> = {
  checking: 'Проверяем сервер…',
  ok: 'Сервер работает',
  down: 'Сервер не отвечает',
};

export function App() {
  const [health, setHealth] = useState<Health>('checking');

  useEffect(() => {
    fetch('/healthz')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { ok?: boolean }) => setHealth(body.ok ? 'ok' : 'down'))
      .catch(() => setHealth('down'));
  }, []);

  return (
    <main className="stub">
      <h1>Доска задач</h1>
      <p>Здесь скоро будет доска команды.</p>
      <p className={`status status-${health}`}>{healthText[health]}</p>
    </main>
  );
}
