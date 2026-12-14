import { describe, expect, it } from 'vitest';
import { type ParseOptions, parseDueText, parseTaskText, TITLE_MAX } from './parse-task-text.js';

const DASHA = 11;
const KOSTYA = 12;
const members = [
  { id: DASHA, username: 'dasha' },
  { id: KOSTYA, username: null },
];

// 2026-12-09 — среда.
const WED = '2026-12-09';

const parse = (text: string, opts: Partial<ParseOptions> = {}) =>
  parseTaskText(text, { today: WED, members, ...opts });

describe('разбор текста задачи', () => {
  it('пример из плана', () => {
    expect(
      parse('@dasha инфографика для 3 новых SKU до 05.12 срочно', { today: '2026-12-01' }),
    ).toEqual({
      title: 'Инфографика для 3 новых SKU',
      details: '',
      assigneeId: DASHA,
      unknownMention: null,
      dueDate: '2026-12-05',
      dueTime: null,
      priority: 'urgent',
    });
  });

  describe('срок', () => {
    const due = (text: string, today = WED) => parse(text, { today }).dueDate;

    it('«05.01» в конце декабря — следующий год', () => {
      expect(due('отчёт 05.01', '2026-12-28')).toBe('2027-01-05');
    });
    it('прошедшее ДД.ММ — следующий год', () => {
      expect(due('до 05.12')).toBe('2027-12-05');
    });
    it('сегодняшнее ДД.ММ — сегодня', () => {
      expect(due('до 09.12')).toBe('2026-12-09');
    });
    it('с годом', () => {
      expect(due('5.12.2027')).toBe('2027-12-05');
      expect(due('до 5.12.27')).toBe('2027-12-05');
    });
    it('несуществующая дата не распознаётся и остаётся в названии', () => {
      const r = parse('сверка 31.02');
      expect(r.dueDate).toBeNull();
      expect(r.title).toBe('Сверка 31.02');
    });
    it('день и месяц словом', () => {
      expect(due('к 25 декабря')).toBe('2026-12-25');
      expect(due('5 декабря')).toBe('2027-12-05');
      expect(due('до 1 марта 2027')).toBe('2027-03-01');
    });
    it('сегодня, завтра, послезавтра', () => {
      expect(due('сегодня')).toBe('2026-12-09');
      expect(due('на завтра')).toBe('2026-12-10');
      expect(due('ПОСЛЕЗАВТРА')).toBe('2026-12-11');
    });
    it('«в пятницу» в пятницу — через неделю', () => {
      expect(due('в пятницу', '2026-12-11')).toBe('2026-12-18');
    });
    it('день недели — ближайший после сегодняшнего', () => {
      expect(due('в пятницу')).toBe('2026-12-11');
      expect(due('до пятницы')).toBe('2026-12-11');
      expect(due('к пятнице')).toBe('2026-12-11');
      expect(due('во вторник')).toBe('2026-12-15');
      expect(due('в среду')).toBe('2026-12-16');
    });
    it('короткие дни недели', () => {
      expect(due('пн')).toBe('2026-12-14');
      expect(due('до чт')).toBe('2026-12-10');
      expect(due('вс')).toBe('2026-12-13');
      expect(due('отчёт до пт.')).toBe('2026-12-11');
    });
    it('с «до» месяц можно одной цифрой', () => {
      expect(due('до 5.1')).toBe('2027-01-05');
    });
    it('числа, которые не даты', () => {
      expect(due('3 новых SKU')).toBeNull();
      expect(due('скидка 2.5%')).toBeNull();
      expect(due('объём 1.5 литра')).toBeNull();
      expect(due('сегодняшний отчёт')).toBeNull();
      expect(due('ответить на вопросы покупателей')).toBeNull();
    });
    it('берётся первый срок, остальное — в названии', () => {
      const r = parse('до 10.12 перенести поставку с 05.12');
      expect(r.dueDate).toBe('2026-12-10');
      expect(r.title).toBe('Перенести поставку с 05.12');
    });
  });

  describe('время срока', () => {
    const at = (text: string, now?: string) => {
      const r = parse(text, { now });
      return [r.dueDate, r.dueTime, r.title];
    };
    it('дата и время', () => {
      expect(at('отчёт до 15.12 15:00')).toEqual(['2026-12-15', '15:00', 'Отчёт']);
      expect(at('отчёт завтра в 9:30')).toEqual(['2026-12-10', '09:30', 'Отчёт']);
      expect(at('отчёт до пт 18:00')).toEqual(['2026-12-11', '18:00', 'Отчёт']);
      expect(at('в 10:00 в пятницу созвон')).toEqual(['2026-12-11', '10:00', 'Созвон']);
    });
    it('только время — сегодня, а если уже прошло — завтра', () => {
      expect(at('отчёт к 15:00', '12:00')).toEqual(['2026-12-09', '15:00', 'Отчёт']);
      expect(at('отчёт к 15:00', '16:20')).toEqual(['2026-12-10', '15:00', 'Отчёт']);
    });
    it('не время', () => {
      expect(at('сверка 25:00')).toEqual([null, null, 'Сверка 25:00']);
      expect(at('соотношение 3:2')).toEqual([null, null, 'Соотношение 3:2']);
      expect(at('до 05.12')).toEqual(['2027-12-05', null, '']);
    });
  });

  describe('срочность', () => {
    it('срочно, #срочно и !!', () => {
      expect(parse('срочно фото').priority).toBe('urgent');
      expect(parse('фото #СРОЧНО').priority).toBe('urgent');
      const r = parse('фото!!!');
      expect(r).toMatchObject({ priority: 'urgent', title: 'Фото' });
    });
    it('без пометок — обычная', () => {
      expect(parse('срочность поставки').priority).toBe('normal');
    });
  });

  describe('исполнитель', () => {
    it('username без учёта регистра', () => {
      expect(parse('@Dasha фото')).toMatchObject({ assigneeId: DASHA, title: 'Фото' });
    });
    it('упоминание без username — по id', () => {
      const r = parse('Костя, проверь остатки', {
        textMentions: [{ offset: 0, length: 5, userId: KOSTYA }],
      });
      expect(r).toMatchObject({ assigneeId: KOSTYA, title: 'Проверь остатки' });
    });
    it('неизвестный участник — без исполнителя, упоминание для ответа', () => {
      expect(parse('@petya собрать отзывы')).toEqual({
        title: 'Собрать отзывы',
        details: '',
        assigneeId: null,
        unknownMention: '@petya',
        dueDate: null,
        dueTime: null,
        priority: 'normal',
      });
    });
    it('упоминание постороннего без username', () => {
      const r = parse('Петя собрать отзывы', {
        textMentions: [{ offset: 0, length: 4, userId: 999 }],
      });
      expect(r).toMatchObject({ assigneeId: null, unknownMention: 'Петя' });
    });
    it('первый участник среди упоминаний, остальные остаются в названии', () => {
      const r = parse('позвонить @supplier_shop, @dasha до пт');
      expect(r).toMatchObject({
        assigneeId: DASHA,
        unknownMention: null,
        title: 'Позвонить @supplier_shop',
        dueDate: '2026-12-11',
      });
    });
    it('адрес почты — не упоминание', () => {
      expect(parse('написать на info@dasha.ru')).toMatchObject({
        assigneeId: null,
        unknownMention: null,
        title: 'Написать на info@dasha.ru',
      });
    });
  });

  describe('название', () => {
    it('лишние пробелы и знаки по краям убираются', () => {
      expect(parse('  -  обновить   фото ,  завтра ').title).toBe('Обновить фото');
    });
    it('длинное обрезается до 120 символов', () => {
      const t = parse('а'.repeat(300)).title;
      expect(t).toHaveLength(TITLE_MAX);
      expect(t.endsWith('…')).toBe(true);
    });
    it('только исполнитель и срок — название пустое', () => {
      expect(parse('@dasha завтра')).toMatchObject({
        title: '',
        assigneeId: DASHA,
        dueDate: '2026-12-10',
      });
    });
    it('разбирается первая непустая строка, остальные — описание как есть', () => {
      const r = parse('\nфото для карточки @dasha\nсрочно, до пт\n\nссылка на ТЗ', {
        textMentions: [],
      });
      expect(r).toEqual({
        title: 'Фото для карточки',
        details: 'срочно, до пт\n\nссылка на ТЗ',
        assigneeId: DASHA,
        unknownMention: null,
        dueDate: null,
        dueTime: null,
        priority: 'normal',
      });
    });
    it('упоминание без username во второй строке не считается', () => {
      const r = parse('фото\nКостя', { textMentions: [{ offset: 5, length: 5, userId: KOSTYA }] });
      expect(r.assigneeId).toBeNull();
    });
    it('пустой текст', () => {
      expect(parse('   ')).toMatchObject({ title: '', details: '', dueDate: null });
    });
  });
});

describe('parseDueText — срок для #перенос', () => {
  const today = '2026-12-14';
  it('дата, время и причина', () => {
    expect(parseDueText('20.12 15:00 поставщик задерживает фото', today)).toEqual({
      dueDate: '2026-12-20',
      dueTime: '15:00',
      rest: 'поставщик задерживает фото',
    });
    expect(parseDueText('на пятницу — ждём ответ клиента', today)).toEqual({
      dueDate: '2026-12-18',
      dueTime: null,
      rest: 'ждём ответ клиента',
    });
    expect(parseDueText('до 5 января, праздники', today)).toMatchObject({
      dueDate: '2027-01-05',
      rest: 'праздники',
    });
  });
  it('без даты', () => {
    expect(parseDueText('не успеваю', today)).toEqual({
      dueDate: null,
      dueTime: null,
      rest: 'не успеваю',
    });
  });
});
