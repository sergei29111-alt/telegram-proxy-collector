import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  BlockInput,
  CommentInput,
  CreateTaskInput,
  SolutionInput,
  StatusInput,
  UpdateTaskInput,
} from '../../shared/schemas.js';
import { me, requireMember } from '../auth/plugin.js';
import type { AppContext } from '../context.js';
import { parse } from '../errors.js';
import {
  addComment,
  blockTask,
  changeStatus,
  clearSolution,
  createTask,
  deleteTask,
  getTaskDetails,
  pinComment,
  unblockTask,
  updateTask,
} from '../services/tasks.js';

const Params = z.object({ id: z.coerce.number().int().positive() });
const taskId = (params: unknown) => parse(Params, params).id;

export async function taskRoutes(app: FastifyInstance, { ctx }: { ctx: AppContext }) {
  app.addHook('preHandler', requireMember(ctx));

  app.post('/api/tasks', async (req, reply) => {
    const task = createTask(ctx, me(req), parse(CreateTaskInput, req.body));
    return reply.status(201).send(task);
  });

  app.get('/api/tasks/:id', async (req) => getTaskDetails(ctx, taskId(req.params)));

  app.patch('/api/tasks/:id', async (req) =>
    updateTask(ctx, me(req), taskId(req.params), parse(UpdateTaskInput, req.body)),
  );

  app.post('/api/tasks/:id/status', async (req) =>
    changeStatus(ctx, me(req), taskId(req.params), parse(StatusInput, req.body)),
  );

  app.post('/api/tasks/:id/block', async (req) => {
    const { reason } = parse(BlockInput, req.body);
    return blockTask(ctx, me(req), taskId(req.params), reason);
  });

  app.post('/api/tasks/:id/unblock', async (req) => unblockTask(ctx, me(req), taskId(req.params)));

  app.post('/api/tasks/:id/comments', async (req) => {
    const { text } = parse(CommentInput, req.body);
    return addComment(ctx, me(req), taskId(req.params), text);
  });

  // Закрепить комментарий как «Решение» или «Выполнено».
  app.post('/api/tasks/:id/solution', async (req) => {
    const { commentId, kind } = parse(SolutionInput, req.body);
    return pinComment(ctx, me(req), taskId(req.params), commentId, kind).task;
  });

  app.delete('/api/tasks/:id/solution', async (req) =>
    clearSolution(ctx, me(req), taskId(req.params)),
  );

  app.delete('/api/tasks/:id', async (req) => {
    deleteTask(ctx, me(req), taskId(req.params));
    return { ok: true };
  });
}
