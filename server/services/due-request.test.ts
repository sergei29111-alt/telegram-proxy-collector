import { describe, expect, it } from 'vitest';
import { workSeconds } from '../../shared/dates.js';
import { alice, BOB, bob, owner, testContext, viewer } from '../test-utils.js';
import {
  cancelDueRequest,
  changeStatus,
  createTask,
  decideDue,
  getTaskDetails,
  requestDue,
  updateTask,
} from './tasks.js';

const input = {
  title: 'Инфографика для SKU',
  description: '',
  directionId: 1,
  assigneeId: BOB,
  dueDate: '2026-12-15',
  dueTime: null,
  priority: 'normal' as const,
};

/** Часы, которые двигает тест. */
function clock(start = '2026-12-14T07:00:00Z') {
  let now = new Date(start);
  return {
    now: () => now,
    advance: (minutes: number) => {
      now = new Date(now.getTime() + minutes * 60_000);
    },
  };
}

function setup() {
  const c = clock();
  const ctx = testContext({ now: c.now });
  // Алиса ставит задачу Борису со сроком 15.12.
  const t = createTask(ctx, alice, input);
  return { ctx, t, c };
}

const ask = { dueDate: '2026-12-20', dueTime: '15:00', reason: 'Поставщик задерживает фото' };

describe('время в работе', () => {
  it('идёт только в «В работе»: пауза на проверке, продолжение после возврата', () => {
    const { ctx, t, c } = setup();
    expect(t.work).toBeNull();
    const started = changeStatus(ctx, bob, t.id, { status: 'in_progress' });
    expect(started.work).toEqual({ seconds: 0, since: '2026-12-14T07:00:00.000Z' });
    c.advance(90);
    expect(workSeconds(started.work, c.now())).toBe(90 * 60);

    const review = changeStatus(ctx, bob, t.id, { status: 'review' });
    expect(review.work).toEqual({ seconds: 90 * 60, since: null });
    c.advance(600); // на проверке время не идёт
    const back = changeStatus(ctx, alice, t.id, { status: 'in_progress', note: 'Нет фото' });
    expect(back.work).toMatchObject({ seconds: 90 * 60, since: c.now().toISOString() });
    c.advance(30);
    const done = changeStatus(ctx, bob, t.id, { status: 'review' });
    const closed = changeStatus(ctx, alice, t.id, { status: 'done' });
    expect(done.work?.seconds).toBe(120 * 60);
    expect(closed.work).toEqual({ seconds: 120 * 60, since: null });
  });
});

describe('срок и просьба о переносе', () => {
  it('назначенный срок меняют постановщик и владелец; поставить срок может любой', () => {
    const { ctx, t } = setup();
    expect(() => updateTask(ctx, bob, t.id, { expectedVersion: 1, dueDate: '2026-12-20' })).toThrow(
      /постановщик или владелец/,
    );
    const a = updateTask(ctx, alice, t.id, { expectedVersion: 1, dueDate: '2026-12-16' });
    expect(a.dueDate).toBe('2026-12-16');
    const o = updateTask(ctx, owner, t.id, { expectedVersion: 2, dueDate: null });
    expect(o.dueDate).toBeNull();
    // Без срока — ставит любой участник.
    const b = updateTask(ctx, bob, t.id, { expectedVersion: 3, dueDate: '2026-12-18' });
    expect(b.dueDate).toBe('2026-12-18');
  });

  it('просьба → одобрение: срок меняется, журнал, просьбы больше нет', () => {
    const { ctx, t } = setup();
    const r = requestDue(ctx, bob, t.id, ask);
    expect(r.dueRequest).toEqual({
      date: '2026-12-20',
      time: '15:00',
      reason: 'Поставщик задерживает фото',
      byId: BOB,
      at: '2026-12-14T07:00:00.000Z',
    });
    expect(r.dueDate).toBe('2026-12-15');
    expect(() => decideDue(ctx, bob, t.id, { approve: true })).toThrow(/постановщик или владелец/);
    const d = decideDue(ctx, alice, t.id, { approve: true });
    expect(d).toMatchObject({ dueDate: '2026-12-20', dueTime: '15:00', dueRequest: null });
    const events = getTaskDetails(ctx, t.id).events.slice(1);
    expect(events.map((e) => [e.type, e.fromValue, e.toValue, e.note])).toEqual([
      [
        'comment',
        null,
        null,
        '⏳ Просит перенести срок: 15.12 → 20.12 15:00. Причина: Поставщик задерживает фото',
      ],
      ['due', '2026-12-15', '2026-12-20 15:00', 'Перенос по просьбе: Поставщик задерживает фото'],
    ]);
  });

  it('отказ: срок прежний, причина в журнале; одна просьба за раз; отзыв', () => {
    const { ctx, t } = setup();
    requestDue(ctx, bob, t.id, ask);
    expect(() => requestDue(ctx, bob, t.id, { ...ask, dueDate: '2026-12-21' })).toThrow(
      /уже отправлена/,
    );
    const d = decideDue(ctx, owner, t.id, { approve: false, note: 'Клиент ждёт' });
    expect(d).toMatchObject({ dueDate: '2026-12-15', dueRequest: null });
    expect(getTaskDetails(ctx, t.id).events.at(-1)?.note).toBe(
      '⏳ Перенос на 20.12 15:00 отклонён: Клиент ждёт',
    );
    expect(() => decideDue(ctx, alice, t.id, { approve: true })).toThrow(/уже нет/);

    requestDue(ctx, bob, t.id, ask);
    expect(() => cancelDueRequest(ctx, alice, t.id)).toThrow(/кто её отправил/);
    expect(cancelDueRequest(ctx, bob, t.id).dueRequest).toBeNull();
  });

  it('кому и когда просить нельзя', () => {
    const { ctx, t } = setup();
    expect(() => requestDue(ctx, alice, t.id, ask)).toThrow(/поменять срок сами/);
    expect(() => requestDue(ctx, viewer, t.id, ask)).toThrow(/Наблюдатель/);
    expect(() =>
      requestDue(ctx, bob, t.id, { ...ask, dueDate: '2026-12-15', dueTime: null }),
    ).toThrow(/текущий срок/);
    expect(() => requestDue(ctx, bob, t.id, { ...ask, dueDate: '2026-12-13' })).toThrow(/прошёл/);
    const noDue = createTask(ctx, alice, { ...input, dueDate: null });
    expect(() => requestDue(ctx, bob, noDue.id, ask)).toThrow(/нет срока/);
  });

  it('прямая смена срока и закрытие задачи снимают просьбу', () => {
    const { ctx, t } = setup();
    requestDue(ctx, bob, t.id, ask);
    const u = updateTask(ctx, alice, t.id, { expectedVersion: 2, dueDate: '2026-12-17' });
    expect(u.dueRequest).toBeNull();
    requestDue(ctx, bob, t.id, ask);
    changeStatus(ctx, bob, t.id, { status: 'review' });
    expect(changeStatus(ctx, alice, t.id, { status: 'done' }).dueRequest).toBeNull();
  });

  it('устаревшая кнопка: просьбу с другим моментом не решить', () => {
    const { ctx, t } = setup();
    requestDue(ctx, bob, t.id, ask);
    expect(() =>
      decideDue(ctx, alice, t.id, { approve: true, requestAt: '2026-12-13T00:00:00.000Z' }),
    ).toThrow(/неактуальна/);
    expect(getTaskDetails(ctx, t.id).task.dueRequest?.byId).toBe(BOB);
  });
});
