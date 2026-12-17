import { describe, expect, it } from 'vitest';
import { canPinNote } from '../../shared/types.js';
import { alice, BOB, bob, testContext, viewer } from '../test-utils.js';
import {
  type AttachInput,
  attachMessage,
  createTask,
  detachMessage,
  getTaskDetails,
} from './tasks.js';

const NOW = new Date('2026-12-17T09:00:00Z');
const GROUP = -1001234567890;

function setup() {
  const ctx = testContext({ now: () => NOW });
  const t = createTask(ctx, alice, {
    title: 'Цены поставщика',
    description: '',
    directionId: 1,
    assigneeId: BOB,
    dueDate: null,
    priority: 'normal',
  });
  return { ctx, t };
}

const fromGroup = (messageId: number, sentAt = '2026-12-17T07:05:00.000Z'): AttachInput => ({
  source: { chatId: GROUP, threadId: 12, messageId },
  authorId: BOB,
  authorName: 'Борис',
  text: 'Поставщик ответил: новые цены с 20.12',
  media: null,
  sentAt,
});

describe('прикреплённые сообщения', () => {
  it('прикрепляет сообщение: ссылка, автор, счётчик и запись в журнале', () => {
    const { ctx, t } = setup();
    const { task, duplicate } = attachMessage(ctx, alice, t.id, fromGroup(55));
    expect(duplicate).toBe(false);
    expect(task.attachmentCount).toBe(1);
    expect(task.version).toBe(t.version + 1);
    const details = getTaskDetails(ctx, t.id);
    expect(details.attachments).toEqual([
      {
        id: 1,
        url: 'https://t.me/c/1234567890/12/55',
        authorId: BOB,
        authorName: 'Борис',
        text: 'Поставщик ответил: новые цены с 20.12',
        media: null,
        sentAt: '2026-12-17T07:05:00.000Z',
        addedBy: alice.id,
        addedAt: NOW.toISOString(),
      },
    ]);
    const note = details.events.at(-1)?.note ?? null;
    expect(note).toBe('📎 Прикреплено сообщение: Борис, 17.12 10:05');
    // Служебную заметку нельзя закрепить как решение.
    expect(canPinNote(note)).toBe(false);
  });

  it('то же сообщение второй раз не прикрепляется', () => {
    const { ctx, t } = setup();
    attachMessage(ctx, alice, t.id, fromGroup(55));
    const again = attachMessage(ctx, bob, t.id, fromGroup(55));
    expect(again.duplicate).toBe(true);
    expect(again.task.attachmentCount).toBe(1);
    expect(getTaskDetails(ctx, t.id).attachments).toHaveLength(1);
  });

  it('пересланное боту — без ссылки; повторы без ссылки не проверяются', () => {
    const { ctx, t } = setup();
    const forwarded = { ...fromGroup(1), source: null };
    attachMessage(ctx, alice, t.id, forwarded);
    attachMessage(ctx, alice, t.id, forwarded);
    const list = getTaskDetails(ctx, t.id).attachments;
    expect(list.map((a) => a.url)).toEqual([null, null]);
  });

  it('по времени написания, а не прикрепления', () => {
    const { ctx, t } = setup();
    attachMessage(ctx, alice, t.id, fromGroup(60, '2026-12-17T08:00:00.000Z'));
    attachMessage(ctx, alice, t.id, fromGroup(50, '2026-12-17T07:00:00.000Z'));
    expect(getTaskDetails(ctx, t.id).attachments.map((a) => a.url)).toEqual([
      'https://t.me/c/1234567890/12/50',
      'https://t.me/c/1234567890/12/60',
    ]);
  });

  it('наблюдатель не может прикреплять и откреплять', () => {
    const { ctx, t } = setup();
    expect(() => attachMessage(ctx, viewer, t.id, fromGroup(55))).toThrow(
      'Наблюдатель не может прикреплять сообщения',
    );
    attachMessage(ctx, alice, t.id, fromGroup(55));
    expect(() => detachMessage(ctx, viewer, t.id, 1)).toThrow();
  });

  it('открепить: сообщение пропадает из задачи, счётчик уменьшается, в журнале запись', () => {
    const { ctx, t } = setup();
    attachMessage(ctx, alice, t.id, fromGroup(55));
    const task = detachMessage(ctx, bob, t.id, 1);
    expect(task.attachmentCount).toBe(0);
    const details = getTaskDetails(ctx, t.id);
    expect(details.attachments).toEqual([]);
    expect(details.events.at(-1)?.note).toBe('📎 Откреплено сообщение: Борис, 17.12 10:05');
    expect(() => detachMessage(ctx, bob, t.id, 1)).toThrow('Сообщение уже откреплено');
  });

  it('сообщение другой задачи открепить нельзя', () => {
    const { ctx, t } = setup();
    attachMessage(ctx, alice, t.id, fromGroup(55));
    const other = createTask(ctx, alice, {
      title: 'Другая',
      description: '',
      directionId: 1,
      assigneeId: null,
      dueDate: null,
      priority: 'normal',
    });
    expect(() => detachMessage(ctx, alice, other.id, 1)).toThrow('Сообщение уже откреплено');
    expect(getTaskDetails(ctx, t.id).attachments).toHaveLength(1);
  });
});
