// Регулярные задачи (добавлено 10.12): список видят все, создают владелец и участники,
// меняют и удаляют автор и владелец.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RecurringInput } from '../../shared/schemas.js';
import { me, requireMember } from '../auth/plugin.js';
import type { AppContext } from '../context.js';
import { parse } from '../errors.js';
import {
  createRecurring,
  deleteRecurring,
  listRecurring,
  updateRecurring,
} from '../services/recurring.js';

const Params = z.object({ id: z.coerce.number().int().positive() });
const recurringId = (params: unknown) => parse(Params, params).id;

export async function recurringRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  app.addHook('preHandler', requireMember(ctx));

  app.get('/api/recurring', async () => listRecurring(ctx));

  app.post('/api/recurring', async (req, reply) => {
    const created = createRecurring(ctx, me(req), parse(RecurringInput, req.body));
    return reply.status(201).send(created);
  });

  app.put('/api/recurring/:id', async (req) =>
    updateRecurring(ctx, me(req), recurringId(req.params), parse(RecurringInput, req.body)),
  );

  app.delete('/api/recurring/:id', async (req) => {
    deleteRecurring(ctx, me(req), recurringId(req.params));
    return { ok: true };
  });
}
