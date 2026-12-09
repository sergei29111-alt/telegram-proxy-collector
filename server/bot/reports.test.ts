import { describe, expect, it } from 'vitest';
import {
  DIGEST_EMPTY,
  digestParts,
  EVENING_EMPTY,
  eveningParts,
  MESSAGE_MAX,
  mention,
  overdueAlertParts,
  type ReportTask,
  splitBlocks,
  weeklyParts,
  weekStartOf,
} from './reports.js';

const BOT = 'team_board_bot';
const stripTags = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

let seq = 0;
function task(p: Partial<ReportTask>): ReportTask {
  seq++;
  return {
    id: seq,
    title: `Задача ${seq}`,
    directionId: 1,
    assignee: null,
    dueDate: null,
    dueTime: null,
    status: 'in_progress',
    isBlocked: false,
    blockedReason: null,
    ...p,
  };
}

// Данные макета: среда, 02.12.
const MOCKUP_TODAY = '2026-12-02';
const mockup = () => [
  task({
    title: 'Обновить главное фото у бестселлера',
    assignee: 'Даша',
    dueDate: '2026-12-04',
    isBlocked: true,
    blockedReason: 'ждёт фото от фотографа',
  }),
  task({
    title: 'Еженедельный отчёт: продажи и СПП',
    assignee: 'Костя',
    dueDate: '2026-12-02',
    status: 'review',
  }),
  task({ title: 'Разобрать падение рейтинга у артикула', assignee: 'Маша', dueDate: '2026-11-30' }),
  task({
    title: 'Перераспределить остатки: Коледино → Казань',
    assignee: 'Сергей',
    dueDate: '2026-12-01',
  }),
  // Не попадают в дайджест: срок позже, без срока, готово.
  task({ title: 'Карточки на 5 SKU', assignee: 'Даша', dueDate: '2026-12-10' }),
  task({ title: 'Без срока', assignee: 'Костя' }),
  task({ title: 'Готово', assignee: 'Маша', dueDate: '2026-11-30', status: 'done' }),
];

describe('утренний дайджест', () => {
  it('снимок на данных макета совпадает с примером из плана', () => {
    const parts = digestParts(mockup(), MOCKUP_TODAY, BOT);
    expect(parts).toHaveLength(1);
    expect(stripTags(parts[0] ?? '')).toBe(
      [
        'Задачи на среду, 02.12',
        '',
        'Даша',
        '• Обновить главное фото у бестселлера — заблокирована: ждёт фото от фотографа',
        'Костя',
        '• Еженедельный отчёт: продажи и СПП — срок сегодня, на проверке',
        'Маша',
        '• Разобрать падение рейтинга у артикула — просрочено с 30.11',
        'Сергей',
        '• Перераспределить остатки: Коледино → Казань — просрочено с 01.12',
        '',
        'Просрочено: 2 · Срок сегодня: 1 · Заблокировано: 1',
      ].join('\n'),
    );
  });

  it('названия — ссылки на задачи в Mini App, имена без упоминаний', () => {
    const list = mockup();
    const id = list.find((t) => t.assignee === 'Маша')?.id;
    const [text] = digestParts(list, MOCKUP_TODAY, BOT);
    expect(text).toContain(
      `• <a href="https://t.me/team_board_bot?startapp=task_${id}">Разобрать падение рейтинга у артикула</a>`,
    );
    expect(text).not.toContain('@');
  });

  it('показывать нечего — одна строка', () => {
    expect(digestParts([task({ dueDate: '2026-12-10' })], MOCKUP_TODAY, BOT)).toEqual([
      DIGEST_EMPTY,
    ]);
    expect(DIGEST_EMPTY).toBe('На сегодня сроков нет, просроченных нет');
  });

  it('внутри группы: просроченные, сегодня, заблокированные; «Без исполнителя» в конце', () => {
    const list = [
      task({ title: 'Блок', assignee: 'Аня', isBlocked: true, blockedReason: 'ждём' }),
      task({ title: 'Сегодня', assignee: 'Аня', dueDate: MOCKUP_TODAY }),
      task({ title: 'Просрочено', assignee: 'Аня', dueDate: '2026-11-01' }),
      task({ title: 'Ничья', dueDate: '2026-11-01' }),
      task({ title: 'Борина', assignee: 'Боря', dueDate: MOCKUP_TODAY }),
    ];
    const text = stripTags(digestParts(list, MOCKUP_TODAY, BOT)[0] ?? '');
    expect(text.split('\n').slice(2, 10)).toEqual([
      'Аня',
      '• Просрочено — просрочено с 01.11',
      '• Сегодня — срок сегодня',
      '• Блок — заблокирована: ждём',
      'Боря',
      '• Борина — срок сегодня',
      'Без исполнителя',
      '• Ничья — просрочено с 01.11',
    ]);
  });

  it('срок со временем: «срок сегодня до 15:00», после времени — просрочено', () => {
    const list = [
      task({ title: 'Созвон', assignee: 'Аня', dueDate: MOCKUP_TODAY, dueTime: '15:00' }),
      task({ title: 'Отчёт', assignee: 'Аня', dueDate: MOCKUP_TODAY, dueTime: '09:00' }),
    ];
    const text = stripTags(digestParts(list, MOCKUP_TODAY, BOT, '09:30')[0] ?? '');
    expect(text.split('\n').slice(2)).toEqual([
      'Аня',
      '• Отчёт — просрочено с 09:00',
      '• Созвон — срок сегодня до 15:00',
      '',
      'Просрочено: 1 · Срок сегодня: 1 · Заблокировано: 0',
    ]);
  });

  it('HTML экранируется', () => {
    const [text] = digestParts(
      [task({ title: 'Цена <10 & скидка', assignee: 'A<b>', dueDate: MOCKUP_TODAY })],
      MOCKUP_TODAY,
      BOT,
    );
    expect(text).toContain('Цена &lt;10 &amp; скидка</a>');
    expect(text).toContain('A&lt;b&gt;\n');
  });

  it('текст длиннее 4096 символов делится по границам групп', () => {
    const list: ReportTask[] = [];
    for (let g = 0; g < 40; g++) {
      for (let i = 0; i < 5; i++) {
        list.push(
          task({
            title: `Задача ${g}-${i} ${'x'.repeat(40)}`,
            assignee: `Человек ${String(g).padStart(2, '0')}`,
            dueDate: MOCKUP_TODAY,
          }),
        );
      }
    }
    const parts = digestParts(list, MOCKUP_TODAY, BOT);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect(p.length).toBeLessThanOrEqual(MESSAGE_MAX);
    expect(parts[0]?.startsWith('Задачи на среду')).toBe(true);
    expect(parts.at(-1)).toMatch(/Просрочено: 0 · Срок сегодня: 200 · Заблокировано: 0$/);
    // Каждая часть после первой начинается с имени: группа не разрывается.
    for (const p of parts.slice(1)) expect(p).toMatch(/^Человек \d\d\n/);
    expect(parts.join('\n').match(/• /g)).toHaveLength(200);
  });

  it('один огромный блок делится по строкам', () => {
    const block = Array.from({ length: 100 }, (_, i) => `${i} ${'y'.repeat(98)}`).join('\n');
    const parts = splitBlocks([block], 1000);
    expect(parts.every((p) => p.length <= 1000)).toBe(true);
    expect(parts.join('\n')).toBe(block);
  });
});

describe('недельная сводка', () => {
  it('неделя начинается с понедельника', () => {
    expect(weekStartOf('2026-12-11')).toBe('2026-12-07'); // пятница
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07'); // понедельник
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07'); // воскресенье
  });

  it('снимок: сделано, просрочено, переносится — всего и по направлениям', () => {
    const directions = [
      { id: 1, name: 'Инфографика' },
      { id: 3, name: 'Остатки WB' },
      { id: 4, name: 'Отгрузки Ozon' },
      { id: 5, name: 'Закупки' },
    ];
    const parts = weeklyParts({
      today: '2026-12-04',
      directions,
      done: [{ directionId: 1 }, { directionId: 1 }, { directionId: 1 }, { directionId: 3 }],
      open: [
        task({ title: 'Обложка', directionId: 1, assignee: 'Даша', dueDate: '2026-12-06' }),
        task({
          title: 'Перераспределить остатки',
          directionId: 3,
          assignee: 'Сергей',
          dueDate: '2026-12-01',
        }),
        task({
          title: 'Отгрузка Ozon FBO на 04.12',
          directionId: 4,
          assignee: 'Сергей',
          dueDate: '2026-12-04',
        }),
        task({ title: 'Следующая неделя', directionId: 4, dueDate: '2026-12-08' }),
        task({ title: 'Без срока', directionId: 5 }),
      ],
      bot: BOT,
    });
    expect(parts).toHaveLength(1);
    expect(stripTags(parts[0] ?? '')).toMatchInlineSnapshot(`
      "Итоги недели 30.11–04.12
      Сделано: 4 · Просрочено: 1 · Переносится: 3

      По направлениям (сделано / просрочено / переносится):
      Инфографика — 3 / 0 / 1
      Остатки WB — 1 / 1 / 1
      Отгрузки Ozon — 0 / 0 / 1

      Переносится на следующую неделю:
      • Перераспределить остатки — Сергей, до 01.12
      • Отгрузка Ozon FBO на 04.12 — Сергей, до 04.12
      • Обложка — Даша, до 06.12"
    `);
  });

  it('длинный список переносов — 15 строк и «и ещё N»', () => {
    const open = Array.from({ length: 20 }, (_, i) =>
      task({ title: `Перенос ${i}`, dueDate: '2026-12-05' }),
    );
    const text = stripTags(
      weeklyParts({ today: '2026-12-04', directions: [], done: [], open, bot: BOT })[0] ?? '',
    );
    expect(text.match(/^• /gm)).toHaveLength(15);
    expect(text.endsWith('• Перенос 14 — без исполнителя, до 05.12\nи ещё 5')).toBe(true);
  });

  it('пустая неделя', () => {
    expect(
      weeklyParts({ today: '2026-12-04', directions: [], done: [], open: [], bot: BOT }),
    ).toEqual(['Итоги недели 30.11–04.12\nСделано: 0 · Просрочено: 0 · Переносится: 0']);
  });
});

describe('оповещение о просрочке', () => {
  it('снимок: одна задача — исполнитель упомянут, «не взята в работу»', () => {
    const t = task({
      title: 'Проверка уведомлений',
      assignee: 'Kirill',
      assigneeId: 1864,
      assigneeUsername: 'kirill',
      dueDate: '2026-12-09',
      dueTime: '17:30',
      status: 'new',
    });
    expect(overdueAlertParts([t], '2026-12-09', BOT).map(stripTags)).toEqual([
      '⏰ Срок задачи прошёл\n• Проверка уведомлений — срок 17:30, @kirill, не взята в работу',
    ]);
  });

  it('несколько задач; срок вчерашним числом — с датой', () => {
    const parts = overdueAlertParts(
      [
        task({
          title: 'А',
          assignee: 'Даша',
          assigneeId: 5,
          dueDate: '2026-12-08',
          dueTime: '23:30',
        }),
        task({ title: 'Б', dueDate: '2026-12-09', dueTime: '00:15' }),
      ],
      '2026-12-09',
      BOT,
    );
    expect(parts[0]).toContain('<a href="tg://user?id=5">Даша</a>');
    expect(parts.map(stripTags)).toEqual([
      '⏰ Срок задач прошёл\n• А — срок 08.12 23:30, Даша\n• Б — срок 00:15, без исполнителя',
    ]);
  });

  it('упоминание: @username, иначе ссылка по id, HTML экранируется', () => {
    expect(mention({ assignee: 'A<b>', assigneeId: 7, assigneeUsername: null })).toBe(
      '<a href="tg://user?id=7">A&lt;b&gt;</a>',
    );
    expect(mention({ assignee: null, assigneeId: null, assigneeUsername: null })).toBe(
      'без исполнителя',
    );
  });
});

describe('вечерний список', () => {
  it('снимок: только «Новые», по исполнителям, «Без исполнителя» в конце', () => {
    const today = '2026-12-09';
    const parts = eveningParts(
      [
        task({ title: 'Обложки', assignee: 'Маша', status: 'new', dueDate: '2026-12-10' }),
        task({ title: 'Взята', assignee: 'Маша', status: 'in_progress', dueDate: today }),
        task({ title: 'Отчёт', assignee: 'Даша', status: 'new', dueDate: today, dueTime: '17:30' }),
        task({
          title: 'Фото',
          assignee: 'Даша',
          status: 'new',
          isBlocked: true,
          blockedReason: 'ждём',
        }),
        task({ title: 'Ничья', status: 'new', dueDate: today }),
      ],
      today,
      BOT,
      '18:00',
    );
    expect(parts.map(stripTags)).toEqual([
      [
        'Не взяты в работу на конец дня, 09.12',
        '',
        'Даша',
        '• Отчёт — просрочено с 17:30',
        '• Фото — заблокирована: ждём',
        'Маша',
        '• Обложки — срок 10.12',
        'Без исполнителя',
        '• Ничья — срок сегодня',
        '',
        'Не взято в работу: 4',
      ].join('\n'),
    ]);
  });

  it('все взяты — одна строка', () => {
    expect(eveningParts([task({ status: 'in_progress' })], '2026-12-09', BOT)).toEqual([
      EVENING_EMPTY,
    ]);
  });
});
