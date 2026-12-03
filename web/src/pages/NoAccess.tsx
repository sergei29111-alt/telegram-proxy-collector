export function NoAccess({ tgUserId }: { tgUserId: number }) {
  return (
    <main className="center-page">
      <div className="login">
        <h1>Доступа пока нет</h1>
        <p>
          Ваш Telegram ID: <b>{tgUserId}</b>
        </p>
        <p>Запрос отправлен владельцу. Когда он одобрит доступ, войдите ещё раз.</p>
        <button type="button" className="btn btn-wide" onClick={() => window.location.reload()}>
          Войти ещё раз
        </button>
      </div>
    </main>
  );
}
