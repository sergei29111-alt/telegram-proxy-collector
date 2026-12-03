// Настройки владельца: направления, участники, запросы доступа.
import { and, desc, eq, isNull, max, ne } from 'drizzle-orm';
import type { z } from 'zod';
import { makeInitials } from '../../shared/board.js';
import type {
  ApproveInput,
  DirectionInput,
  DirectionPatch,
  MemberInput,
  MemberPatch,
} from '../../shared/schemas.js';
import type { AccessRequest, Direction, Member } from '../../shared/types.js';
import { deleteMemberSessions } from '../auth/sessions.js';
import type { AppContext } from '../context.js';
import { accessRequests, directions, type MemberRow, members } from '../db/schema.js';
import { ApiError, notFound } from '../errors.js';
import { toDirection, toMember } from './mappers.js';

function uniqueError(e: unknown): never {
  const msg = e instanceof Error ? e.message : '';
  if (msg.includes('directions.name')) {
    throw new ApiError('VALIDATION', 'Направление с таким названием уже есть');
  }
  if (msg.includes('directions.topic_id')) {
    throw new ApiError('VALIDATION', 'Этот топик уже привязан к другому направлению');
  }
  throw e;
}

export function listDirections(ctx: AppContext): Direction[] {
  return ctx.db
    .select()
    .from(directions)
    .orderBy(directions.sortOrder, directions.id)
    .all()
    .map(toDirection);
}

export function createDirection(ctx: AppContext, input: z.infer<typeof DirectionInput>): Direction {
  try {
    const row = ctx.db.transaction((tx) => {
      const top = tx
        .select({ m: max(directions.sortOrder) })
        .from(directions)
        .get();
      return tx
        .insert(directions)
        .values({ ...input, sortOrder: (top?.m ?? 0) + 1 })
        .returning()
        .get();
    });
    ctx.version.bump();
    return toDirection(row);
  } catch (e) {
    uniqueError(e);
  }
}

export function updateDirection(
  ctx: AppContext,
  id: number,
  patch: z.infer<typeof DirectionPatch>,
): Direction {
  const old = ctx.db.select().from(directions).where(eq(directions.id, id)).get();
  if (!old) throw notFound('Направление не найдено');
  const { archived, ...fields } = patch;
  const set: Partial<typeof directions.$inferInsert> = { ...fields };
  if (archived !== undefined) {
    if (archived && old.isDefault) {
      throw new ApiError('VALIDATION', 'Направление по умолчанию нельзя убрать в архив');
    }
    set.archivedAt = archived ? (old.archivedAt ?? ctx.now().toISOString()) : null;
  }
  if (Object.keys(set).length === 0) return toDirection(old);
  try {
    const row = ctx.db.update(directions).set(set).where(eq(directions.id, id)).returning().get();
    ctx.version.bump();
    return toDirection(row);
  } catch (e) {
    uniqueError(e);
  }
}

export function listMembers(ctx: AppContext): Member[] {
  return ctx.db
    .select()
    .from(members)
    .orderBy(desc(members.isActive), members.displayName)
    .all()
    .map(toMember);
}

export function createMember(ctx: AppContext, input: z.infer<typeof MemberInput>): Member {
  const exists = ctx.db.select().from(members).where(eq(members.id, input.id)).get();
  if (exists) throw new ApiError('VALIDATION', 'Участник с таким Telegram ID уже есть');
  const row = ctx.db.transaction((tx) => {
    const created = tx
      .insert(members)
      .values({
        id: input.id,
        firstName: input.displayName,
        displayName: input.displayName,
        initials: input.initials ?? makeInitials(input.displayName),
        role: input.role,
        createdAt: ctx.now().toISOString(),
      })
      .returning()
      .get();
    markRequest(tx, input.id, 'approved', null, ctx.now());
    return created;
  });
  ctx.version.bump();
  return toMember(row);
}

export function updateMember(
  ctx: AppContext,
  actor: MemberRow,
  id: number,
  patch: z.infer<typeof MemberPatch>,
): Member {
  const old = ctx.db.select().from(members).where(eq(members.id, id)).get();
  if (!old) throw notFound('Участник не найден');
  const isMainOwner = String(id) === ctx.config.OWNER_TG_ID;
  const demotes = patch.role !== undefined && patch.role !== old.role;
  const disables = patch.isActive === false && old.isActive;
  if ((demotes || disables) && (id === actor.id || isMainOwner)) {
    throw new ApiError(
      'VALIDATION',
      isMainOwner
        ? 'Владельца из настроек сервера нельзя отключить или понизить'
        : 'Нельзя отключить себя или поменять себе роль',
    );
  }
  const row = ctx.db.update(members).set(patch).where(eq(members.id, id)).returning().get();
  // Отключение сразу удаляет все сессии участника.
  if (disables) deleteMemberSessions(ctx, id);
  ctx.version.bump();
  return toMember(row);
}

export function listAccessRequests(ctx: AppContext): AccessRequest[] {
  return ctx.db
    .select()
    .from(accessRequests)
    .where(eq(accessRequests.status, 'pending'))
    .orderBy(desc(accessRequests.requestedAt))
    .all()
    .map((r) => ({
      tgUserId: r.tgUserId,
      username: r.username,
      firstName: r.firstName,
      lastName: r.lastName,
      status: r.status,
      requestedAt: r.requestedAt,
    }));
}

type Tx = Parameters<Parameters<AppContext['db']['transaction']>[0]>[0];

function markRequest(
  tx: Tx,
  id: number,
  status: 'approved' | 'rejected',
  by: number | null,
  now: Date,
) {
  tx.update(accessRequests)
    .set({ status, decidedAt: now.toISOString(), decidedBy: by })
    .where(and(eq(accessRequests.tgUserId, id), ne(accessRequests.status, status)))
    .run();
}

export function approveAccess(
  ctx: AppContext,
  actor: MemberRow,
  id: number,
  input: z.infer<typeof ApproveInput>,
): Member {
  const req = ctx.db.select().from(accessRequests).where(eq(accessRequests.tgUserId, id)).get();
  if (!req) throw notFound('Запрос не найден');
  const now = ctx.now();
  const row = ctx.db.transaction((tx) => {
    const name =
      input.displayName ?? ([req.firstName, req.lastName].filter(Boolean).join(' ') || 'Без имени');
    const existing = tx.select().from(members).where(eq(members.id, id)).get();
    const member = existing
      ? tx
          .update(members)
          .set({ isActive: true, role: input.role })
          .where(eq(members.id, id))
          .returning()
          .get()
      : tx
          .insert(members)
          .values({
            id,
            username: req.username,
            firstName: req.firstName ?? name,
            lastName: req.lastName,
            displayName: name,
            initials: makeInitials(name),
            role: input.role,
            createdAt: now.toISOString(),
          })
          .returning()
          .get();
    markRequest(tx, id, 'approved', actor.id, now);
    return member;
  });
  ctx.version.bump();
  return toMember(row);
}

export function rejectAccess(ctx: AppContext, actor: MemberRow, id: number): void {
  const req = ctx.db.select().from(accessRequests).where(eq(accessRequests.tgUserId, id)).get();
  if (!req) throw notFound('Запрос не найден');
  ctx.db.transaction((tx) => markRequest(tx, id, 'rejected', actor.id, ctx.now()));
  ctx.version.bump();
}

export function defaultDirectionId(ctx: AppContext): number | null {
  const d = ctx.db
    .select()
    .from(directions)
    .where(and(eq(directions.isDefault, true), isNull(directions.archivedAt)))
    .get();
  return d?.id ?? null;
}
