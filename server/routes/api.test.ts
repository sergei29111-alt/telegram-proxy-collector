import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createSession } from '../auth/sessions.js';
import type { AppContext } from '../context.js';
import { attachMessage } from '../services/tasks.js';
import { ALICE, BOB, OWNER, testContext, VIEWER } from '../test-utils.js';

let ctx: AppContext;
let app: FastifyInstance;
const tokens: Record<number, string> = {};

beforeEach(async () => {
  ctx = testContext();
  app = await buildApp({ ctx, logger: false });
  for (const id of [OWNER, ALICE, BOB, VIEWER]) {
    tokens[id] = createSession(ctx, id, 'web', null).token;
  }
});
afterEach(() => app.close());

async function call(who: number | null, method: string, url: string, body?: unknown) {
  const res = await app.inject({
    method: method as 'GET',
    url,
    headers: {
      ...(who ? { authorization: `Bearer ${tokens[who]}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    payload: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.statusCode, body: res.json() };
}

const newTask = { title: 'Отгрузка Ozon FBO', directionId: 4, dueDate: '2026-12-04' };

describe('API', () => {
  it('без входа — 401 в общем формате', async () => {
    const r = await call(null, 'GET', '/api/board');
    expect(r).toEqual({
      status: 401,
      body: { error: { code: 'UNAUTHORIZED', message: 'Нужно войти' } },
    });
  });

  it('доска: задачи, направления, участники, сегодня, версия', async () => {
    await call(ALICE, 'POST', '/api/tasks', newTask);
    const r = await call(VIEWER, 'GET', '/api/board');
    expect(r.status).toBe(200);
    expect(r.body.tasks).toHaveLength(1);
    expect(r.body.directions).toHaveLength(8);
    expect(r.body.members.map((m: { id: number }) => m.id)).toContain(ALICE);
    expect(r.body.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const v = await call(VIEWER, 'GET', '/api/version');
    expect(v.body.version).toBe(r.body.version);
  });

  it('перенос срока: просьба исполнителя, решение постановщика, отзыв', async () => {
    const t = (
      await call(ALICE, 'POST', '/api/tasks', {
        ...newTask,
        assigneeId: BOB,
        dueDate: '2099-01-05',
      })
    ).body;
    const direct = await call(BOB, 'PATCH', `/api/tasks/${t.id}`, {
      expectedVersion: t.version,
      dueDate: '2099-01-10',
    });
    expect(direct.status).toBe(403);
    const bad = await call(BOB, 'POST', `/api/tasks/${t.id}/due-request`, {
      dueDate: '2099-01-10',
    });
    expect(bad.body.error).toMatchObject({ code: 'VALIDATION', message: 'Укажите причину' });
    const asked = await call(BOB, 'POST', `/api/tasks/${t.id}/due-request`, {
      dueDate: '2099-01-10',
      reason: 'Ждём фото',
    });
    expect(asked.body.dueRequest).toMatchObject({ date: '2099-01-10', time: null, byId: BOB });
    const denied = await call(BOB, 'POST', `/api/tasks/${t.id}/due-request/decision`, {
      approve: true,
    });
    expect(denied.status).toBe(403);
    const ok = await call(ALICE, 'POST', `/api/tasks/${t.id}/due-request/decision`, {
      approve: true,
    });
    expect(ok.body).toMatchObject({ dueDate: '2099-01-10', dueRequest: null });

    await call(BOB, 'POST', `/api/tasks/${t.id}/due-request`, {
      dueDate: '2099-01-12',
      reason: 'Ещё ждём',
    });
    const canceled = await call(BOB, 'DELETE', `/api/tasks/${t.id}/due-request`, {});
    expect(canceled.body.dueRequest).toBeNull();
  });

  it('наблюдатель ничего не меняет', async () => {
    const t = (await call(ALICE, 'POST', '/api/tasks', newTask)).body;
    const tries = [
      ['POST', '/api/tasks', newTask],
      ['PATCH', `/api/tasks/${t.id}`, { expectedVersion: 1, title: 'x' }],
      ['POST', `/api/tasks/${t.id}/status`, { status: 'in_progress' }],
      ['POST', `/api/tasks/${t.id}/block`, { reason: 'x' }],
      ['POST', `/api/tasks/${t.id}/comments`, { text: 'x' }],
      ['DELETE', `/api/tasks/${t.id}`, {}],
      ['POST', '/api/directions', { name: 'X', shortName: 'X', color: '#000000' }],
      ['PATCH', `/api/members/${BOB}`, { isActive: false }],
    ] as const;
    for (const [method, url, body] of tries) {
      const r = await call(VIEWER, method, url, body);
      expect(r.status, `${method} ${url}`).toBe(403);
      expect(r.body.error.code).toBe('FORBIDDEN');
    }
  });

  it('участник не принимает чужую задачу, постановщик — принимает', async () => {
    const t = (await call(ALICE, 'POST', '/api/tasks', { ...newTask, assigneeId: BOB })).body;
    await call(BOB, 'POST', `/api/tasks/${t.id}/status`, { status: 'review' });
    const denied = await call(BOB, 'POST', `/api/tasks/${t.id}/status`, { status: 'done' });
    expect(denied).toEqual({
      status: 403,
      body: {
        error: { code: 'FORBIDDEN', message: 'Принять задачу может постановщик или владелец' },
      },
    });
    const ok = await call(ALICE, 'POST', `/api/tasks/${t.id}/status`, { status: 'done' });
    expect(ok.body.status).toBe('done');
  });

  it('валидация: понятное сообщение по-русски', async () => {
    const r = await call(ALICE, 'POST', '/api/tasks', { ...newTask, title: '  ' });
    expect(r).toEqual({
      status: 400,
      body: { error: { code: 'VALIDATION', message: 'Укажите название' } },
    });
    const bad = await call(ALICE, 'POST', '/api/tasks', { ...newTask, dueDate: '05.12.2026' });
    expect(bad.body.error.message).toBe('Срок — дата в формате ГГГГ-ММ-ДД');
    const badTime = await call(ALICE, 'POST', '/api/tasks', { ...newTask, dueTime: '25:00' });
    expect(badTime.body.error.message).toBe('Время срока — в формате ЧЧ:ММ');
    const ok = await call(ALICE, 'POST', '/api/tasks', { ...newTask, dueTime: '15:30' });
    expect(ok.body).toMatchObject({ dueDate: '2026-12-04', dueTime: '15:30' });
    const extra = await call(ALICE, 'PATCH', '/api/tasks/1', { expectedVersion: 1, hack: 1 });
    expect(extra.body.error.code).toBe('VALIDATION');
  });

  it('комментарий закрепляется как решение и открепляется', async () => {
    const t = (await call(ALICE, 'POST', '/api/tasks', newTask)).body;
    await call(BOB, 'POST', `/api/tasks/${t.id}/comments`, { text: 'Сделал, файлы в папке' });
    const events = (await call(BOB, 'GET', `/api/tasks/${t.id}`)).body.events;
    const comment = events.find((e: { type: string }) => e.type === 'comment');

    const denied = await call(VIEWER, 'POST', `/api/tasks/${t.id}/solution`, {
      commentId: comment.id,
      kind: 'solution',
    });
    expect(denied.status).toBe(403);
    const notComment = await call(BOB, 'POST', `/api/tasks/${t.id}/solution`, {
      commentId: events[0].id,
      kind: 'solution',
    });
    expect(notComment.body.error.message).toBe('Закрепить можно только комментарий этой задачи');

    const pinned = await call(BOB, 'POST', `/api/tasks/${t.id}/solution`, {
      commentId: comment.id,
      kind: 'done',
    });
    expect(pinned.body).toMatchObject({
      status: 'review',
      solution: { kind: 'done', text: 'Сделал, файлы в папке', url: null, byId: BOB },
    });
    const cleared = await call(BOB, 'DELETE', `/api/tasks/${t.id}/solution`, {});
    expect(cleared.body.solution).toBeNull();
    const notes = (await call(BOB, 'GET', `/api/tasks/${t.id}`)).body.events
      .filter((e: { type: string }) => e.type === 'comment')
      .map((e: { note: string }) => e.note);
    expect(notes).toEqual([
      'Сделал, файлы в папке',
      '📌 Комментарий закреплён как «Выполнено»',
      '📌 «Выполнено» откреплено',
    ]);
    const service = (await call(BOB, 'GET', `/api/tasks/${t.id}`)).body.events.find(
      (e: { note: string | null }) => e.note?.startsWith('📌'),
    );
    const pinService = await call(BOB, 'POST', `/api/tasks/${t.id}/solution`, {
      commentId: service.id,
      kind: 'solution',
    });
    expect(pinService.body.error.message).toBe('Закрепить можно только комментарий этой задачи');
  });

  it('прикреплённые сообщения: в окне задачи и на доске, открепить', async () => {
    const t = (await call(ALICE, 'POST', '/api/tasks', newTask)).body;
    attachMessage(ctx, { id: BOB, role: 'member' }, t.id, {
      source: { chatId: -1001234567890, threadId: null, messageId: 77 },
      authorId: BOB,
      authorName: 'Борис',
      text: 'Решение: https://docs.example/1',
      media: null,
      sentAt: '2026-12-17T07:05:00.000Z',
    });
    const board = await call(VIEWER, 'GET', '/api/board');
    expect(board.body.tasks[0].attachmentCount).toBe(1);
    const got = await call(VIEWER, 'GET', `/api/tasks/${t.id}`);
    expect(got.body.attachments).toEqual([
      expect.objectContaining({ id: 1, url: 'https://t.me/c/1234567890/77', authorName: 'Борис' }),
    ]);
    const denied = await call(VIEWER, 'DELETE', `/api/tasks/${t.id}/attachments/1`, {});
    expect(denied.status).toBe(403);
    const ok = await call(ALICE, 'DELETE', `/api/tasks/${t.id}/attachments/1`, {});
    expect(ok.body.attachmentCount).toBe(0);
    const again = await call(ALICE, 'DELETE', `/api/tasks/${t.id}/attachments/1`, {});
    expect(again).toMatchObject({
      status: 404,
      body: { error: { message: 'Сообщение уже откреплено' } },
    });
  });

  it('регулярные задачи: создать, изменить, удалить; ошибки по-русски', async () => {
    const input = {
      title: 'Отчёт по продажам',
      directionId: 1,
      assigneeId: BOB,
      schedule: { kind: 'weekly', days: [1] },
    };
    const created = await call(ALICE, 'POST', '/api/recurring', input);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ createTime: '10:00', dueOffsetDays: 0, creatorId: ALICE });
    const bad = await call(ALICE, 'POST', '/api/recurring', {
      ...input,
      schedule: { kind: 'monthly', day: 40 },
    });
    expect(bad.body.error).toEqual({ code: 'VALIDATION', message: 'Число — от 1 до 31' });
    expect((await call(VIEWER, 'POST', '/api/recurring', input)).status).toBe(403);
    const id = created.body.id;
    expect((await call(BOB, 'PUT', `/api/recurring/${id}`, input)).status).toBe(403);
    const paused = await call(ALICE, 'PUT', `/api/recurring/${id}`, { ...input, isActive: false });
    expect(paused.body.isActive).toBe(false);
    expect((await call(VIEWER, 'GET', '/api/recurring')).body).toHaveLength(1);
    expect((await call(OWNER, 'DELETE', `/api/recurring/${id}`, {})).body).toEqual({ ok: true });
    expect((await call(ALICE, 'GET', '/api/recurring')).body).toEqual([]);
  });

  it('конфликт версии — 409', async () => {
    const t = (await call(ALICE, 'POST', '/api/tasks', newTask)).body;
    await call(BOB, 'PATCH', `/api/tasks/${t.id}`, { expectedVersion: 1, title: 'Б' });
    const r = await call(ALICE, 'PATCH', `/api/tasks/${t.id}`, { expectedVersion: 1, title: 'А' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CONFLICT');
  });

  it('карточка задачи с журналом; удалённая — 404', async () => {
    const t = (await call(ALICE, 'POST', '/api/tasks', newTask)).body;
    await call(BOB, 'POST', `/api/tasks/${t.id}/comments`, { text: 'Готовлю' });
    const d = await call(VIEWER, 'GET', `/api/tasks/${t.id}`);
    expect(d.body.events.map((e: { type: string }) => e.type)).toEqual(['created', 'comment']);
    await call(ALICE, 'DELETE', `/api/tasks/${t.id}`, {});
    expect((await call(VIEWER, 'GET', `/api/tasks/${t.id}`)).status).toBe(404);
    expect((await call(VIEWER, 'GET', '/api/board')).body.tasks).toHaveLength(0);
  });

  it('изменяющие запросы — только JSON', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      headers: { authorization: `Bearer ${tokens[ALICE]}`, 'content-type': 'text/plain' },
      payload: 'title=x',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('cookie-сессия: запрос с чужого Origin отклоняется', async () => {
    const send = (origin: string) =>
      app.inject({
        method: 'POST',
        url: '/api/tasks',
        headers: {
          cookie: `sid=${tokens[ALICE]}`,
          origin,
          host: 'board.example.ru',
          'content-type': 'application/json',
        },
        payload: JSON.stringify(newTask),
      });
    expect((await send('https://evil.example')).statusCode).toBe(403);
    expect((await send('http://board.example.ru')).statusCode).toBe(201);
  });

  it('владелец: отключённый участник теряет доступ на следующем запросе', async () => {
    expect((await call(BOB, 'GET', '/api/board')).status).toBe(200);
    const r = await call(OWNER, 'PATCH', `/api/members/${BOB}`, { isActive: false });
    expect(r.body.isActive).toBe(false);
    expect((await call(BOB, 'GET', '/api/board')).status).toBe(401);
  });

  it('владелец не может отключить себя', async () => {
    const r = await call(OWNER, 'PATCH', `/api/members/${OWNER}`, { isActive: false });
    expect(r.status).toBe(400);
  });

  it('новое направление сразу видно на доске, версия растёт', async () => {
    const v0 = (await call(ALICE, 'GET', '/api/version')).body.version;
    const d = await call(OWNER, 'POST', '/api/directions', {
      name: 'Реклама',
      shortName: 'Реклама',
      color: '#123456',
    });
    expect(d.status).toBe(201);
    const board = (await call(ALICE, 'GET', '/api/board')).body;
    expect(board.directions.map((x: { name: string }) => x.name)).toContain('Реклама');
    expect(board.version).not.toBe(v0);
    const dup = await call(OWNER, 'POST', '/api/directions', {
      name: 'Реклама',
      shortName: 'Р',
      color: '#123456',
    });
    expect(dup.body.error.message).toBe('Направление с таким названием уже есть');
  });

  it('направление по умолчанию нельзя убрать в архив, другое — можно', async () => {
    expect((await call(OWNER, 'PATCH', '/api/directions/8', { archived: true })).status).toBe(400);
    const r = await call(OWNER, 'PATCH', '/api/directions/7', { archived: true });
    expect(r.body.archivedAt).not.toBeNull();
    const t = await call(ALICE, 'POST', '/api/tasks', { ...newTask, directionId: 7 });
    expect(t.body.error.message).toBe('Направление в архиве');
  });

  it('кто сейчас на доске: отметка, видимость, ошибки', async () => {
    const ping = await call(ALICE, 'POST', '/api/presence', { idleSec: 0 });
    expect(ping).toEqual({ status: 200, body: { visible: false, members: [] } });

    const seen = await call(OWNER, 'POST', '/api/presence', { idleSec: 3 });
    expect(seen.status).toBe(200);
    expect(seen.body.visible).toBe(true);
    // В тестах вход по токену в заголовке — как в Mini App.
    expect(seen.body.members).toContainEqual(
      expect.objectContaining({ memberId: ALICE, online: true, via: 'miniapp' }),
    );
    expect(seen.body.members).toContainEqual(
      expect.objectContaining({ memberId: BOB, online: false, lastSeenAt: null }),
    );

    await call(OWNER, 'PATCH', '/api/settings', { presence_visible_to_all: true });
    expect((await call(VIEWER, 'POST', '/api/presence', { idleSec: 0 })).body.visible).toBe(true);

    const bad = await call(ALICE, 'POST', '/api/presence', { idleSec: -1 });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION');
  });

  it('кто сейчас на доске: браузер с cookie отмечается как браузер', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/presence',
      headers: {
        cookie: `sid=${tokens[OWNER]}`,
        origin: 'http://localhost:80',
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ idleSec: 0 }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().members).toContainEqual(
      expect.objectContaining({ memberId: OWNER, online: true, via: 'web' }),
    );
  });

  it('настройки и мои уведомления', async () => {
    expect((await call(ALICE, 'GET', '/api/settings')).status).toBe(403);
    const s = await call(OWNER, 'PATCH', '/api/settings', { digest_time: '10:00' });
    expect(s.body.digest_time).toBe('10:00');
    expect(s.body.weekly_topic_id).toBe(186);
    const me = await call(ALICE, 'PATCH', '/api/me', { notify: { due: false } });
    expect(me.body.notify).toEqual({
      assigned: true,
      review: true,
      returned: true,
      due: false,
      status: true,
      changes: true,
      comments: true,
    });
  });

  it('архив: готовые старше 7 дней, поиск по названию без учёта регистра', async () => {
    const now = Date.now();
    const old = new Date(now - 10 * 24 * 3600 * 1000);
    ctx.now = () => old;
    for (const title of ['Отгрузка Ozon 01', 'Баннеры к распродаже']) {
      const t = (await call(OWNER, 'POST', '/api/tasks', { ...newTask, title })).body;
      await call(OWNER, 'POST', `/api/tasks/${t.id}/status`, { status: 'done' });
    }
    ctx.now = () => new Date(now);
    const fresh = (await call(OWNER, 'POST', '/api/tasks', newTask)).body;
    await call(OWNER, 'POST', `/api/tasks/${fresh.id}/status`, { status: 'done' });

    const board = (await call(ALICE, 'GET', '/api/board')).body;
    expect(board.tasks.map((t: { id: number }) => t.id)).toEqual([fresh.id]);
    const all = (await call(ALICE, 'GET', '/api/archive')).body;
    expect(all.tasks).toHaveLength(2);
    const found = (await call(ALICE, 'GET', `/api/archive?q=${encodeURIComponent('БАННЕР')}`)).body;
    expect(found.tasks.map((t: { title: string }) => t.title)).toEqual(['Баннеры к распродаже']);
  });

  it('запросы доступа: владелец одобряет с ролью', async () => {
    const { requestAccess } = await import('../auth/bot-login.js');
    requestAccess(ctx, { id: 555, first_name: 'Мария', username: 'masha' });
    const list = await call(OWNER, 'GET', '/api/access-requests');
    expect(list.body.map((r: { tgUserId: number }) => r.tgUserId)).toEqual([555]);
    expect((await call(ALICE, 'GET', '/api/access-requests')).status).toBe(403);
    const m = await call(OWNER, 'POST', '/api/access-requests/555/approve', { role: 'viewer' });
    expect(m.body).toMatchObject({ id: 555, displayName: 'Мария', role: 'viewer', initials: 'М' });
    expect((await call(OWNER, 'GET', '/api/access-requests')).body).toEqual([]);
  });
});
