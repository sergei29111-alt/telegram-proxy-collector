// Ссылки на Telegram: t.me/c/<ID группы без -100>/<топик>/<сообщение>, для General — без топика.

export function messageLink(
  chatId: number | null,
  threadId: number | null,
  messageId: number | null,
): string | null {
  if (chatId === null || messageId === null) return null;
  const internal = String(chatId).replace(/^-100/, '').replace(/^-/, '');
  const parts = [internal];
  if (threadId !== null && threadId !== 1) parts.push(String(threadId));
  parts.push(String(messageId));
  return `https://t.me/c/${parts.join('/')}`;
}

/** Ссылки для входа: кнопка открывает Telegram на компьютере, https — для QR. */
export function loginLinks(botUsername: string, loginId: string) {
  const start = `login_${loginId}`;
  return {
    tgUrl: `tg://resolve?domain=${botUsername}&start=${start}`,
    httpsUrl: `https://t.me/${botUsername}?start=${start}`,
  };
}
