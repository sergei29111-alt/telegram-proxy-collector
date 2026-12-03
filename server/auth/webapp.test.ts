import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import type { AppContext } from '../context.js';
import { accessRequests, members } from '../db/schema.js';
import { ALICE, TEST_BOT_TOKEN, testContext } from '../test-utils.js';
import { signInitData } from './sign-init-data.js';
import { verifyInitData } from './webapp.js';

const NOW = Date.parse('2026-12-03T10:00:00Z');
const nowSec = Math.floor(NOW / 1000);

// Так выглядит initData от Telegram: поле signature остаётся в строке проверки.
function initData(
  user: Record<string, unknown>,
  opts: { authDate?: number; token?: string; startParam?: string } = {},
) {
  const fields: Record<string, string> = {
    query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
    user: JSON.stringify(user),
    auth_date: String(opts.authDate ?? nowSec - 60),
    signature: 'v1sR3E3fCZ-0w4mI6Hxq4zKz2qkWQx9nOq4x8aJm1Qe0x5f4B8nT7y3uQ2r1sW0a',
  };
  if (opts.startParam) fields.start_param = opts.startParam;
  return signInitData(fields, opts.token ?? TEST_BOT_TOKEN);
}

const alice = { id: ALICE, first_name: 'Алиса', username: 'alice', allows_write_to_pm: true };

describe('проверка initData', () => {
  const now = new Date(NOW);

  it('подписанная строка проходит, start_param читается', () => {
    const r = verifyInitData(initData(alice, { startParam: 'task_7' }), TEST_BOT_TOKEN, now);
    expect(r?.user.id).toBe(ALICE);
    expect(r?.startParam).toBe('task_7');
  });

  it('один изменённый символ — отказ', () => {
    const s = initData(alice);
    const i = s.indexOf('auth_date=') + 'auth_date='.length + 3;
    const changed = s.slice(0, i) + (s[i] === '1' ? '2' : '1') + s.slice(i + 1);
    expect(verifyInitData(changed, TEST_BOT_TOKEN, now)).toBeNull();
  });

  it('чужой токен — отказ', () => {
    expect(verifyInitData(initData(alice, { token: '999:other' }), TEST_BOT_TOKEN, now)).toBeNull();
  });

  it('auth_date старше суток — отказ', () => {
    const old = initData(alice, { authDate: nowSec - 24 * 3600 - 1 });
    expect(verifyInitData(old, TEST_BOT_TOKEN, now)).toBeNull();
  });

  it('без hash или мусор — отказ', () => {
    expect(verifyInitData('user=%7B%7D&auth_date=1', TEST_BOT_TOKEN, now)).toBeNull();
    expect(verifyInitData('hash=zz', TEST_BOT_TOKEN, now)).toBeNull();
  });
});

describe('POST /api/auth/webapp и Bearer', () => {
  let ctx: AppContext;
  let app: FastifyInstance;
  let sent: { chatId: number; text: string }[];
  let dmError: unknown;

  beforeEach(async () => {
    ctx = testContext({ now: () => new Date(NOW) });
    sent = [];
    dmError = null;
    ctx.telegram = {
      sendMessage: async (chatId, text) => {
        if (dmError) throw dmError;
        sent.push({ chatId, text });
        return {};
      },
    };
    app = await buildApp({ ctx, logger: false });
  });
  afterEach(() => app.close());

  const login = (data: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/webapp',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:80' },
      payload: { initData: data },
    });

  it('участник получает токен, cookie не ставится', async () => {
    const res = await login(initData(alice));
    expect(res.statusCode).toBe(200);
    expect(res.cookies).toHaveLength(0);
    const body = res.json();
    expect(body.me.id).toBe(ALICE);
    expect(body.me.canDm).toBe(true);

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { authorization: `Bearer ${body.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().username).toBe('alice');
  });

  it('Bearer-запрос меняет данные без Origin', async () => {
    const { token } = (await login(initData(alice))).json();
    const res = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      payload: { title: 'Из Mini App', directionId: 1 },
    });
    expect(res.statusCode).toBe(201);
  });

  it('неверная подпись — 401', async () => {
    const res = await login(initData(alice, { token: '999:other' }));
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHORIZED');
  });

  it('посторонний — 403 NO_ACCESS и запрос доступа', async () => {
    const res = await login(initData({ id: 555, first_name: 'Гость' }));
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatchObject({ code: 'NO_ACCESS', tgUserId: 555 });
    const req = ctx.db.select().from(accessRequests).where(eq(accessRequests.tgUserId, 555)).get();
    expect(req?.status).toBe('pending');
  });

  it('отключённый участник — 403', async () => {
    ctx.db.update(members).set({ isActive: false }).where(eq(members.id, ALICE)).run();
    expect((await login(initData(alice))).statusCode).toBe(403);
  });

  it('dm-check: бот написал — уведомления включены; 403 — выключены', async () => {
    const { token } = (await login(initData({ ...alice, allows_write_to_pm: false }))).json();
    const check = () =>
      app.inject({
        method: 'POST',
        url: '/api/me/dm-check',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        payload: {},
      });

    let res = await check();
    expect(res.json()).toEqual({ canDm: true });
    expect(sent[0]?.chatId).toBe(ALICE);
    expect(sent[0]?.text).toContain('Уведомления включены');

    dmError = Object.assign(new Error('Forbidden'), { error_code: 403 });
    res = await check();
    expect(res.json()).toEqual({ canDm: false });
    expect(ctx.db.select().from(members).where(eq(members.id, ALICE)).get()?.canDm).toBe(false);
  });
});
