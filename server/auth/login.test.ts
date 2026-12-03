import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createBot } from '../bot/bot.js';
import type { AppContext } from '../context.js';
import { ALICE, testContext } from '../test-utils.js';

const log = { error: () => {} } as unknown as FastifyBaseLogger;
const botInfo = {
  id: 1,
  is_bot: true,
  first_name: 'Доска',
  username: 'team_board_bot',
} as unknown as Bot['botInfo'];

let ctx: AppContext;
let app: FastifyInstance;
let bot: Bot;
let now: number;
let sent: { method: string; payload: Record<string, unknown> }[];
let updateId = 0;

beforeEach(async () => {
  now = Date.parse('2026-12-03T10:00:00Z');
  ctx = testContext({ now: () => new Date(now) });
  app = await buildApp({ ctx, logger: false });
  bot = createBot(
    { BOT_TOKEN: '1:x', TELEGRAM_API_ROOT: 'https://relay.example', TELEGRAM_PROXY: undefined },
    log,
    ctx,
  );
  bot.botInfo = botInfo;
  sent = [];
  bot.api.config.use(async (_prev, method, payload) => {
    sent.push({ method, payload: payload as Record<string, unknown> });
    return { ok: true, result: true } as never;
  });
});
afterEach(() => app.close());

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';

async function startInBrowser() {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/bot-login',
    headers: {
      'content-type': 'application/json',
      origin: 'http://localhost:80',
      'user-agent': UA,
    },
    payload: '{}',
  });
  expect(res.statusCode).toBe(200);
  const lr = res.cookies.find((c) => c.name === 'lr');
  expect(lr?.httpOnly).toBe(true);
  return { body: res.json(), lr: lr?.value ?? '' };
}

async function poll(lr?: string) {
  const res = await app.inject({
    method: 'GET',
    url: '/api/auth/bot-login',
    headers: lr ? { cookie: `lr=${lr}` } : {},
  });
  return {
    status: res.json().status,
    body: res.json(),
    sid: res.cookies.find((c) => c.name === 'sid'),
  };
}

const user = (id: number, name: string) => ({
  id,
  is_bot: false,
  first_name: name,
  username: name.toLowerCase(),
});

async function startInBot(from: ReturnType<typeof user>, loginId: string) {
  const text = `/start login_${loginId}`;
  const update: Update = {
    update_id: ++updateId,
    message: {
      message_id: updateId,
      date: 0,
      chat: { id: from.id, type: 'private', first_name: from.first_name },
      from,
      text,
      entities: [{ type: 'bot_command', offset: 0, length: 6 }],
    },
  };
  await bot.handleUpdate(update);
}

async function press(from: ReturnType<typeof user>, data: string) {
  await bot.handleUpdate({
    update_id: ++updateId,
    callback_query: {
      id: String(updateId),
      from,
      chat_instance: '1',
      data,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: from.id, type: 'private', first_name: from.first_name },
        text: '…',
      },
    },
  } as Update);
}

describe('вход через бота', () => {
  it('полный вход: браузер → бот → [Войти] → браузер получает сессию', async () => {
    const { body, lr } = await startInBrowser();
    expect(body.httpsUrl).toBe(`https://t.me/team_board_bot?start=login_${body.id}`);
    expect(body.tgUrl).toBe(`tg://resolve?domain=team_board_bot&start=login_${body.id}`);
    expect((await poll(lr)).status).toBe('pending');

    const alice = user(ALICE, 'Алиса');
    await startInBot(alice, body.id);
    const ask = sent.at(-1);
    expect(ask?.method).toBe('sendMessage');
    expect(ask?.payload.text).toContain('Chrome, macOS');
    const keyboard = JSON.stringify(ask?.payload.reply_markup);
    expect(keyboard).toContain(`login:ok:${body.id}`);
    expect(keyboard).toContain('Это не я');

    await press(alice, `login:ok:${body.id}`);
    expect(sent.at(-1)?.payload.text).toContain('Вход подтверждён');

    const done = await poll(lr);
    expect(done.status).toBe('approved');
    expect(done.sid?.httpOnly).toBe(true);
    expect(done.sid?.sameSite).toBe('Lax');

    const meRes = await app.inject({
      url: '/api/me',
      headers: { cookie: `sid=${done.sid?.value}` },
    });
    expect(meRes.json()).toMatchObject({ id: ALICE, canDm: true, username: 'алиса' });

    // Запрос одноразовый.
    expect((await poll(lr)).status).toBe('expired');
  });

  it('браузер без cookie lr сессию не получает', async () => {
    const { body } = await startInBrowser();
    await startInBot(user(ALICE, 'Алиса'), body.id);
    await press(user(ALICE, 'Алиса'), `login:ok:${body.id}`);
    const stranger = await poll();
    expect(stranger.status).toBe('expired');
    expect(stranger.sid).toBeUndefined();
    const forged = await poll('чужой-секрет');
    expect(forged.sid).toBeUndefined();
  });

  it('через 5 минут запрос истекает', async () => {
    const { body, lr } = await startInBrowser();
    now += 5 * 60 * 1000 + 1;
    await startInBot(user(ALICE, 'Алиса'), body.id);
    expect(sent.at(-1)?.payload.text).toContain('устарела');
    await press(user(ALICE, 'Алиса'), `login:ok:${body.id}`);
    expect((await poll(lr)).status).toBe('expired');
  });

  it('посторонний получает NO_ACCESS и попадает в запросы доступа', async () => {
    const { body, lr } = await startInBrowser();
    const stranger = user(777, 'Чужой');
    await startInBot(stranger, body.id);
    await press(stranger, `login:ok:${body.id}`);
    expect(sent.at(-1)?.payload.text).toContain('Доступа пока нет');
    expect(sent.at(-1)?.payload.text).toContain('777');

    const r = await poll(lr);
    expect(r.body).toEqual({ status: 'no_access', tgUserId: 777 });
    expect(r.sid).toBeUndefined();

    const { listAccessRequests } = await import('../services/admin.js');
    expect(listAccessRequests(ctx).map((x) => x.tgUserId)).toEqual([777]);
  });

  it('«Это не я» отменяет вход', async () => {
    const { body, lr } = await startInBrowser();
    await startInBot(user(ALICE, 'Алиса'), body.id);
    await press(user(ALICE, 'Алиса'), `login:no:${body.id}`);
    expect((await poll(lr)).status).toBe('denied');
  });

  it('выход удаляет сессию', async () => {
    const { body, lr } = await startInBrowser();
    await startInBot(user(ALICE, 'Алиса'), body.id);
    await press(user(ALICE, 'Алиса'), `login:ok:${body.id}`);
    const { sid } = await poll(lr);
    const cookie = `sid=${sid?.value}`;
    const out = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie, origin: 'http://localhost:80', 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(out.statusCode).toBe(200);
    expect((await app.inject({ url: '/api/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('вход ограничен 10 запросами в минуту с одного IP', async () => {
    for (let i = 0; i < 10; i++) await startInBrowser();
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/bot-login',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:80' },
      payload: '{}',
    });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
  });
});
