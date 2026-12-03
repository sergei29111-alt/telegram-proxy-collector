import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ApiFailure } from './api/client';
import { initTelegram } from './tg';
import { ToastProvider } from './toast';
import './styles/tokens.css';
import './styles/board.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Свежесть обеспечивает опрос версии, лишние запросы не нужны.
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (count, e) =>
        !(e instanceof ApiFailure && e.status < 500 && e.status > 0) && count < 2,
    },
  },
});

initTelegram();

const root = document.getElementById('root');
if (!root) throw new Error('Нет элемента #root');

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <App />
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
);
