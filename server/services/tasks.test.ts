import { describe, expect, it } from 'vitest';
import type { Status } from '../../shared/types.js';
import { ALICE, alice, BOB, bob, owner, testContext, viewer } from '../test-utils.js';
import {
  addComment,
  blockTask,
  changeStatus,
  createTask,
  deleteTask,
  getTaskDetails,
  unblockTask,
  updateTask,
} from './tasks.js';

const input = {
  title: 'Инфографика для SKU',
  description: '',
  directionId: 1,
  assigneeId: null,
  dueDate: '2026-12-05',
  priority: 'normal' as const,
};

function setup() {
  const ctx = testContext();
  // Алиса ставит задачу Борису.
  const t = createTask(ctx, alice, { ...input, assigneeId: BOB });
  return { ctx, t };
}

describe('сервис задач', () => {
  it('создание пишет журнал и поднимает версию доски', () => {
    const ctx = testContext();
    const v0 = ctx.version.get();
    const t = createTask(ctx, alice, input);
    expect(t).toMatchObject({ status: 'new', creatorId: ALICE, version: 1 });
    expect(ctx.version.get()).not.toBe(v0);
    expect(getTaskDetails(ctx, t.id).events.map((e) => e.type)).toEqual(['created']);
  });

  it('наблюдатель не создаёт и не меняет', () => {
    const { ctx, t } = setup();
    expect(() => createTask(ctx, viewer, input)).toThrow(/Наблюдатель/);
    expect(() => updateTask(ctx, viewer, t.id, { expectedVersion: 1, title: 'x' })).toThrow();
    expect(() => changeStatus(ctx, viewer, t.id, { status: 'in_progress' })).toThrow();
    expect(() => blockTask(ctx, viewer, t.id, 'ждём')).toThrow();
  });

  it('нельзя назначить наблюдателя и несуществующее направление', () => {
    const ctx = testContext();
    expect(() => createTask(ctx, alice, { ...input, assigneeId: 300 })).toThrow(/Наблюдателю/);
    expect(() => createTask(ctx, alice, { ...input, directionId: 999 })).toThrow(/направления/);
  });

  it('правка с expectedVersion и конфликт 409', () => {
    const { ctx, t } = setup();
    const u = updateTask(ctx, bob, t.id, {
      expectedVersion: 1,
      title: 'Новое',
      priority: 'urgent',
    });
    expect(u).toMatchObject({ title: 'Новое', priority: 'urgent', version: 2 });
    try {
      updateTask(ctx, alice, t.id, { expectedVersion: 1, dueDate: null });
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({ code: 'CONFLICT', statusCode: 409 });
    }
    const types = getTaskDetails(ctx, t.id).events.map((e) => [e.type, e.fromValue, e.toValue]);
    expect(types).toEqual([
      ['created', null, null],
      ['title', 'Инфографика для SKU', 'Новое'],
      ['priority', 'normal', 'urgent'],
    ]);
  });

  it('время срока: пишется в журнал, без даты не хранится', () => {
    const { ctx, t } = setup();
    const a = updateTask(ctx, alice, t.id, { expectedVersion: 1, dueTime: '15:00' });
    expect(a).toMatchObject({ dueDate: '2026-12-05', dueTime: '15:00', version: 2 });
    const b = updateTask(ctx, alice, t.id, { expectedVersion: 2, dueDate: null });
    expect(b).toMatchObject({ dueDate: null, dueTime: null });
    const c = createTask(ctx, alice, { ...input, dueDate: null, dueTime: '10:00' });
    expect(c.dueTime).toBeNull();
    const due = getTaskDetails(ctx, t.id)
      .events.filter((e) => e.type === 'due')
      .map((e) => [e.fromValue, e.toValue]);
    expect(due).toEqual([
      ['2026-12-05', '2026-12-05 15:00'],
      ['2026-12-05 15:00', null],
    ]);
  });

  it('правка без изменений не поднимает версию', () => {
    const { ctx, t } = setup();
    const v = ctx.version.get();
    const u = updateTask(ctx, bob, t.id, { expectedVersion: 1, title: t.title });
    expect(u.version).toBe(1);
    expect(ctx.version.get()).toBe(v);
  });

  it('полный путь: в работу → на проверку → вернули → на проверку → принято → снова в работу', () => {
    const { ctx, t } = setup();
    const go = (who: typeof alice, to: Status, note?: string) =>
      changeStatus(ctx, who, t.id, { status: to, note });

    expect(go(bob, 'in_progress').status).toBe('in_progress');
    expect(go(bob, 'review').status).toBe('review');
    expect(() => go(alice, 'in_progress')).toThrow(/причину/);
    expect(go(alice, 'in_progress', 'Нет фото').status).toBe('in_progress');
    go(bob, 'review');
    expect(() => go(bob, 'done')).toThrow(/постановщик или владелец/);
    const done = go(alice, 'done');
    expect(done.doneAt).not.toBeNull();
    expect(() => go(bob, 'in_progress')).toThrow(/из «Готово»/);
    const reopened = go(owner, 'in_progress');
    expect(reopened.doneAt).toBeNull();

    const statusEvents = getTaskDetails(ctx, t.id)
      .events.filter((e) => e.type === 'status')
      .map((e) => `${e.fromValue}→${e.toValue}${e.note ? ` (${e.note})` : ''}`);
    expect(statusEvents).toEqual([
      'new→in_progress',
      'in_progress→review',
      'review→in_progress (Нет фото)',
      'in_progress→review',
      'review→done',
      'done→in_progress',
    ]);
  });

  it('исполнитель возвращает свою задачу с проверки без причины', () => {
    const { ctx, t } = setup();
    changeStatus(ctx, bob, t.id, { status: 'review' });
    expect(changeStatus(ctx, bob, t.id, { status: 'in_progress' }).status).toBe('in_progress');
  });

  it('«В работу» неназначенной задачи назначает её на себя', () => {
    const ctx = testContext();
    const t = createTask(ctx, alice, input);
    const u = changeStatus(ctx, bob, t.id, { status: 'in_progress' });
    expect(u.assigneeId).toBe(BOB);
    expect(getTaskDetails(ctx, t.id).events.map((e) => e.type)).toEqual([
      'created',
      'status',
      'assignee',
    ]);
  });

  it('конфликт при смене статуса устаревшей версии', () => {
    const { ctx, t } = setup();
    updateTask(ctx, alice, t.id, { expectedVersion: 1, title: 'x' });
    expect(() =>
      changeStatus(ctx, bob, t.id, { status: 'in_progress', expectedVersion: 1 }),
    ).toThrow(/уже изменили/);
  });

  it('блокировка с причиной и снятие', () => {
    const { ctx, t } = setup();
    const b = blockTask(ctx, bob, t.id, 'ждём фото');
    expect(b).toMatchObject({ isBlocked: true, blockedReason: 'ждём фото' });
    const u = unblockTask(ctx, bob, t.id);
    expect(u).toMatchObject({ isBlocked: false, blockedReason: null });
    const types = getTaskDetails(ctx, t.id).events.map((e) => e.type);
    expect(types).toEqual(['created', 'blocked', 'unblocked']);
  });

  it('комментарий попадает в журнал', () => {
    const { ctx, t } = setup();
    addComment(ctx, bob, t.id, 'Фото будет завтра');
    const last = getTaskDetails(ctx, t.id).events.at(-1);
    expect(last).toMatchObject({ type: 'comment', note: 'Фото будет завтра', actorId: BOB });
  });

  it('мягкое удаление: постановщик и владелец, не исполнитель', () => {
    const { ctx, t } = setup();
    expect(() => deleteTask(ctx, bob, t.id)).toThrow(/постановщик или владелец/);
    deleteTask(ctx, alice, t.id);
    expect(() => getTaskDetails(ctx, t.id)).toThrow(/не найдена/);
    const t2 = createTask(ctx, alice, input);
    deleteTask(ctx, owner, t2.id);
  });
});
