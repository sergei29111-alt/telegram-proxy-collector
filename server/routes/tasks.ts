import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  BlockInput,
  CommentInput,
  CreateTaskInput,
  DueDecisionInput,
  DueRequestInput,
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
  cancelDueRequest,
  changeStatus,
  clearSolution,
  createTask,
  decideDue,
  deleteTask,
  detachMessage,
  getTaskDetails,
  pinComment,
  requestDue,
  unblockTask,
  updateTask,
} from '../services/tasks.js';

const Params = z.object({ id: z.coerce.number().int().positive() });
const taskId = (params: unknown) => parse(Params, params).id;
const AttachmentParams = Params.extend({ attachmentId: z.coerce.number().int().positive() });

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

  // Перенос срока (добавлено 14.12): просьба, решение постановщика или владельца, отзыв.
  app.post('/api/tasks/:id/due-request', async (req) =>
    requestDue(ctx, me(req), taskId(req.params), parse(DueRequestInput, req.body)),
  );

  app.post('/api/tasks/:id/due-request/decision', async (req) =>
    decideDue(ctx, me(req), taskId(req.params), parse(DueDecisionInput, req.body)),
  );

  app.delete('/api/tasks/:id/due-request', async (req) =>
    cancelDueRequest(ctx, me(req), taskId(req.params)),
  );

  // Открепить прикреплённое сообщение (добавлено 17.12). Прикрепляют из Telegram.
  app.delete('/api/tasks/:id/attachments/:attachmentId', async (req) => {
    const { id, attachmentId } = parse(AttachmentParams, req.params);
    return detachMessage(ctx, me(req), id, attachmentId);
  });

  app.delete('/api/tasks/:id', async (req) => {
    deleteTask(ctx, me(req), taskId(req.params));
    return { ok: true };
  });
}
