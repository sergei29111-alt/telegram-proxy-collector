// Разбор текста задачи (раздел 8 плана): исполнитель, срок, срочность и название.
// Один модуль для бота и для быстрого ввода списком.
//
// Разбирается первая непустая строка. Остальные строки — описание, их бот не трогает.
import { addDays, isDateString, weekdayOf } from './dates.js';
import type { Priority } from './types.js';

export const TITLE_MAX = 120;

export interface ParseMember {
  id: number;
  username: string | null;
}

/** Упоминание человека без username (entity `text_mention`). Смещения — в разбираемом тексте. */
export interface TextMention {
  offset: number;
  length: number;
  userId: number;
}

export interface ParseOptions {
  /** Сегодня по Москве, 'YYYY-MM-DD'. */
  today: string;
  /** Сейчас по Москве, 'HH:MM': «до 15:00» без даты — сегодня, а если время прошло — завтра. */
  now?: string;
  /** Кого можно назначить: активные участники, которым можно ставить задачи. */
  members: ParseMember[];
  textMentions?: TextMention[];
}

export interface ParsedTask {
  /** Пустая строка, если в первой строке были только исполнитель, срок и срочность. */
  title: string;
  /** Строки после первой — как есть. */
  details: string;
  assigneeId: number | null;
  /** Упоминание, которое не нашлось среди участников: «@petya». */
  unknownMention: string | null;
  dueDate: string | null;
  /** 'HH:MM' или null — до конца дня. */
  dueTime: string | null;
  priority: Priority;
}

interface Span {
  start: number;
  end: number;
}

// \b в JS не понимает кириллицу, поэтому границы слова — через просмотр назад и вперёд.
const WORD_START = '(?<![\\p{L}\\p{N}_])';
const WORD_END = '(?![\\p{L}\\p{N}_])';
const SPACE = '[^\\S\\r\\n]+';
const PREFIX = `(?:(?<prefix>до|к|в|во|на)${SPACE})?`;

const MONTHS = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

// Индекс — день недели как у Date#getUTCDay (0 — воскресенье).
const WEEKDAYS: string[][] = [
  ['воскресенье', 'воскресенья', 'воскресенью', 'вс'],
  ['понедельник', 'понедельника', 'понедельнику', 'пн'],
  ['вторник', 'вторника', 'вторнику', 'вт'],
  ['среда', 'среду', 'среды', 'среде', 'ср'],
  ['четверг', 'четверга', 'четвергу', 'чт'],
  ['пятница', 'пятницу', 'пятницы', 'пятнице', 'пт'],
  ['суббота', 'субботу', 'субботы', 'субботе', 'сб'],
];
const WEEKDAY_BY_WORD = new Map(WEEKDAYS.flatMap((forms, day) => forms.map((f) => [f, day])));

const RELATIVE: Record<string, number> = { сегодня: 0, завтра: 1, послезавтра: 2 };

// Число с точкой не считается датой, если рядом цифры, буквы или знак процента: «2.5%», «v1.25».
const NUMERIC =
  '(?<![\\p{L}\\p{N}_.,:/])(?<d>\\d{1,2})\\.(?<m>\\d{1,2})(?:\\.(?<y>\\d{4}|\\d{2}))?(?![\\p{L}\\p{N}_%]|[.,]\\p{N})';
const NAMED = `${WORD_START}(?<nd>\\d{1,2})${SPACE}(?<month>${MONTHS.join('|')})(?:${SPACE}(?<ny>\\d{4}))?${WORD_END}`;
const WORDS = `${WORD_START}(?<word>${[...Object.keys(RELATIVE), ...WEEKDAY_BY_WORD.keys()]
  .sort((a, b) => b.length - a.length)
  .join('|')})${WORD_END}`;

const DUE_RE = new RegExp(
  `${WORD_START}${PREFIX}(?:${NUMERIC}|${NAMED}|${WORDS})(?:\\.(?![\\p{L}\\p{N}]))?`,
  'giu',
);
// Время срока: «15:00», «в 9:30», «до 18:00», «к 15:00».
const TIME_RE = new RegExp(
  `${WORD_START}(?:(?:в|до|к)${SPACE})?(?<![\\p{L}\\p{N}_.:])(?<h>\\d{1,2}):(?<min>\\d{2})(?![\\p{N}:])`,
  'giu',
);
const URGENT_RE = new RegExp(`${WORD_START}#?срочно${WORD_END}|!!+`, 'giu');
const USERNAME_RE = /(?<![\p{L}\p{N}_@.])@([A-Za-z0-9_]{3,32})(?![A-Za-z0-9_])/gu;

const pad = (n: number) => String(n).padStart(2, '0');

function makeDate(y: number, m: number, d: number): string | null {
  const s = `${y}-${pad(m)}-${pad(d)}`;
  return isDateString(s) ? s : null;
}

/** Дата без года: в этом году, а если уже прошла — в следующем. */
function nearest(today: string, m: number, d: number): string | null {
  const year = Number(today.slice(0, 4));
  const date = makeDate(year, m, d) ?? makeDate(year + 1, m, d); // 29.02
  if (!date) return null;
  return date < today ? makeDate(year + 1, m, d) : date;
}

function resolveDue(g: Record<string, string | undefined>, today: string): string | null {
  if (g.d && g.m) {
    // Без «до» число вида 1.5 — скорее не дата: месяц нужен двумя цифрами, «05.12».
    if (!g.prefix && g.m.length < 2) return null;
    const d = Number(g.d);
    const m = Number(g.m);
    if (!g.y) return nearest(today, m, d);
    return makeDate(g.y.length === 2 ? 2000 + Number(g.y) : Number(g.y), m, d);
  }
  if (g.nd && g.month) {
    const m = MONTHS.indexOf(g.month.toLowerCase()) + 1;
    const d = Number(g.nd);
    return g.ny ? makeDate(Number(g.ny), m, d) : nearest(today, m, d);
  }
  if (g.word) {
    const word = g.word.toLowerCase();
    if (word in RELATIVE) return addDays(today, RELATIVE[word] ?? 0);
    const target = WEEKDAY_BY_WORD.get(word);
    if (target === undefined) return null;
    // Ближайший такой день после сегодняшнего; сегодня тот же день недели — через неделю.
    const diff = (target - weekdayOf(today) + 7) % 7 || 7;
    return addDays(today, diff);
  }
  return null;
}

function findDue(line: string, today: string): { date: string; span: Span } | null {
  for (const m of line.matchAll(DUE_RE)) {
    const date = resolveDue(m.groups ?? {}, today);
    if (date) return { date, span: { start: m.index, end: m.index + m[0].length } };
  }
  return null;
}

function findTime(line: string): { time: string; span: Span } | null {
  for (const m of line.matchAll(TIME_RE)) {
    const h = Number(m.groups?.h);
    const min = Number(m.groups?.min);
    if (h > 23 || min > 59) continue;
    return { time: `${pad(h)}:${pad(min)}`, span: { start: m.index, end: m.index + m[0].length } };
  }
  return null;
}

interface Mention extends Span {
  label: string;
  memberId: number | null;
}

function findMentions(line: string, lineStart: number, opts: ParseOptions): Mention[] {
  const byUsername = new Map(
    opts.members.filter((m) => m.username).map((m) => [m.username?.toLowerCase(), m.id]),
  );
  const ids = new Set(opts.members.map((m) => m.id));
  const list: Mention[] = [];
  for (const m of line.matchAll(USERNAME_RE)) {
    list.push({
      start: m.index,
      end: m.index + m[0].length,
      label: m[0],
      memberId: byUsername.get(m[1]?.toLowerCase()) ?? null,
    });
  }
  for (const t of opts.textMentions ?? []) {
    const start = t.offset - lineStart;
    const end = start + t.length;
    if (start < 0 || end > line.length) continue;
    list.push({
      start,
      end,
      label: line.slice(start, end),
      memberId: ids.has(t.userId) ? t.userId : null,
    });
  }
  return list.sort((a, b) => a.start - b.start);
}

function removeSpans(line: string, spans: Span[]): string {
  let out = line;
  for (const s of [...spans].sort((a, b) => b.start - a.start)) {
    out = `${out.slice(0, s.start)} ${out.slice(s.end)}`;
  }
  return out;
}

/** Название: без лишних пробелов и знаков по краям, с заглавной буквы, до 120 символов. */
export function cleanTitle(raw: string): string {
  let t = raw
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/^[\s,.;:!?—–-]+|[\s,;:—–-]+$/gu, '')
    .trim();
  if (t.length > TITLE_MAX) t = `${t.slice(0, TITLE_MAX - 1).trimEnd()}…`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function parseTaskText(text: string, opts: ParseOptions): ParsedTask {
  const lines = text.split('\n');
  let start = 0;
  let index = lines.findIndex((l) => l.trim() !== '');
  if (index === -1) index = lines.length;
  for (let i = 0; i < index; i++) start += (lines[i]?.length ?? 0) + 1;
  const line = (lines[index] ?? '').replace(/\r$/, '');
  const details = lines
    .slice(index + 1)
    .join('\n')
    .trim();

  const spans: Span[] = [];

  const mentions = findMentions(line, start, opts);
  const assignee = mentions.find((m) => m.memberId !== null);
  const unknown = assignee ? null : (mentions[0] ?? null);
  if (assignee) spans.push(assignee);
  if (unknown) spans.push(unknown);

  let priority: Priority = 'normal';
  for (const m of line.matchAll(URGENT_RE)) {
    priority = 'urgent';
    spans.push({ start: m.index, end: m.index + m[0].length });
  }

  // Срок ищем в строке без упоминаний и срочности, чтобы «@dasha_05.12» не стало датой.
  const free = removeSpans(line, spans);
  const due = findDue(free, opts.today);
  const rest = due ? removeSpans(free, [due.span]) : free;
  const time = findTime(rest);
  const title = cleanTitle(time ? removeSpans(rest, [time.span]) : rest);

  let dueDate = due?.date ?? null;
  if (!dueDate && time) {
    // Только время: сегодня, а если оно уже прошло — завтра.
    dueDate = opts.now && time.time <= opts.now ? addDays(opts.today, 1) : opts.today;
  }

  return {
    title,
    details,
    assigneeId: assignee?.memberId ?? null,
    unknownMention: unknown?.label ?? null,
    dueDate,
    dueTime: time?.time ?? null,
    priority,
  };
}

export interface ParsedDue {
  dueDate: string | null;
  dueTime: string | null;
  /** Текст без срока — для «#перенос»: причина. */
  rest: string;
}

/**
 * Срок в произвольном тексте: «20.12 15:00 жду поставщика» → 2026-12-20, 15:00, «жду поставщика».
 * Правила те же, что у задачи; только время — сегодня или завтра.
 */
export function parseDueText(text: string, today: string, now?: string): ParsedDue {
  const due = findDue(text, today);
  const rest = due ? removeSpans(text, [due.span]) : text;
  const time = findTime(rest);
  let dueDate = due?.date ?? null;
  if (!dueDate && time) dueDate = now && time.time <= now ? addDays(today, 1) : today;
  const reason = (time ? removeSpans(rest, [time.span]) : rest)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/^[\s,.;:—–-]+|[\s,;:—–-]+$/gu, '')
    .trim();
  return { dueDate, dueTime: time?.time ?? null, rest: reason };
}
