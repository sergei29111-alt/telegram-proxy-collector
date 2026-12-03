// Направления, участники, запросы доступа, настройки. Читать списки могут все вошедшие,
// менять — только владелец.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { can } from '../../shared/permissions.js';
import {
  ApproveInput,
  DirectionInput,
  DirectionPatch,
  MemberInput,
  MemberPatch,
  SettingsPatch,
} from '../../shared/schemas.js';
import { me, requireMember } from '../auth/plugin.js';
import type { AppContext } from '../context.js';
import { forbidden, parse } from '../errors.js';
import {
  approveAccess,
  createDirection,
  createMember,
  listAccessRequests,
  listDirections,
  listMembers,
  rejectAccess,
  updateDirection,
  updateMember,
} from '../services/admin.js';
import { getSettings, updateSettings } from '../services/settings.js';

const Params = z.object({ id: z.coerce.number().int().positive() });
const id = (params: unknown) => parse(Params, params).id;

function owner(req: FastifyRequest) {
  const m = me(req);
  if (!can(m, 'admin')) throw forbidden('Это может только владелец');
  return m;
}

export async function adminRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  app.addHook('preHandler', requireMember(ctx));

  app.get('/api/directions', async () => listDirections(ctx));
  app.post('/api/directions', async (req, reply) => {
    owner(req);
    return reply.status(201).send(createDirection(ctx, parse(DirectionInput, req.body)));
  });
  app.patch('/api/directions/:id', async (req) => {
    owner(req);
    return updateDirection(ctx, id(req.params), parse(DirectionPatch, req.body));
  });

  app.get('/api/members', async () => listMembers(ctx));
  app.post('/api/members', async (req, reply) => {
    owner(req);
    return reply.status(201).send(createMember(ctx, parse(MemberInput, req.body)));
  });
  app.patch('/api/members/:id', async (req) => {
    const actor = owner(req);
    return updateMember(ctx, actor, id(req.params), parse(MemberPatch, req.body));
  });

  app.get('/api/access-requests', async (req) => {
    owner(req);
    return listAccessRequests(ctx);
  });
  app.post('/api/access-requests/:id/approve', async (req) => {
    const actor = owner(req);
    return approveAccess(ctx, actor, id(req.params), parse(ApproveInput, req.body));
  });
  app.post('/api/access-requests/:id/reject', async (req) => {
    const actor = owner(req);
    rejectAccess(ctx, actor, id(req.params));
    return { ok: true };
  });

  app.get('/api/settings', async (req) => {
    owner(req);
    return getSettings(ctx);
  });
  app.patch('/api/settings', async (req) => {
    owner(req);
    return updateSettings(ctx, parse(SettingsPatch, req.body));
  });
}
