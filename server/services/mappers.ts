import type { Direction, Member, Task, TaskAttachment, TaskEvent } from '../../shared/types.js';
import { messageLink } from '../bot/links.js';
import type { AttachmentRow, DirectionRow, MemberRow, TaskRow, taskEvents } from '../db/schema.js';

export function toTask(r: TaskRow): Task {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    status: r.status,
    directionId: r.directionId,
    assigneeId: r.assigneeId,
    creatorId: r.creatorId,
    dueDate: r.dueDate,
    dueTime: r.dueTime,
    priority: r.priority,
    isBlocked: r.isBlocked,
    blockedReason: r.blockedReason,
    sourceUrl: messageLink(r.srcChatId, r.srcThreadId, r.srcMessageId),
    solution:
      r.solutionKind && r.solutionAt
        ? {
            kind: r.solutionKind,
            text: r.solutionText ?? '',
            url: messageLink(r.solutionChatId, r.solutionThreadId, r.solutionMessageId),
            byId: r.solutionBy,
            at: r.solutionAt,
          }
        : null,
    recurringId: r.recurringId,
    work:
      r.workSeconds > 0 || r.workStartedAt
        ? { seconds: r.workSeconds, since: r.workStartedAt }
        : null,
    dueRequest:
      r.dueReqDate && r.dueReqAt && r.dueReqBy !== null
        ? {
            date: r.dueReqDate,
            time: r.dueReqTime,
            reason: r.dueReqReason ?? '',
            byId: r.dueReqBy,
            at: r.dueReqAt,
          }
        : null,
    attachmentCount: r.attachmentCount,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    doneAt: r.doneAt,
    version: r.version,
  };
}

export function toMember(r: MemberRow): Member {
  return {
    id: r.id,
    username: r.username,
    displayName: r.displayName,
    initials: r.initials,
    role: r.role,
    isActive: r.isActive,
  };
}

export function toDirection(r: DirectionRow): Direction {
  return {
    id: r.id,
    name: r.name,
    shortName: r.shortName,
    color: r.color,
    topicId: r.topicId,
    sortOrder: r.sortOrder,
    isDefault: r.isDefault,
    archivedAt: r.archivedAt,
  };
}

export function toEvent(r: typeof taskEvents.$inferSelect): TaskEvent {
  return {
    id: r.id,
    actorId: r.actorId,
    at: r.at,
    type: r.type,
    fromValue: r.fromValue,
    toValue: r.toValue,
    note: r.note,
  };
}

export function toAttachment(r: AttachmentRow): TaskAttachment {
  return {
    id: r.id,
    url: messageLink(r.chatId, r.threadId, r.messageId),
    authorId: r.authorId,
    authorName: r.authorName,
    text: r.text,
    media: r.media,
    sentAt: r.sentAt,
    addedBy: r.addedBy,
    addedAt: r.addedAt,
  };
}
