import { TRPCError } from "@trpc/server";
import { activityCreateSchema, activityListQuerySchema, activityUpdateSchema, byIdSchema } from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { found } from "../../lib/scope.js";
import { generateReference, page } from "../../lib/records.js";
import {
  activityInclude,
  activityScope,
  assertNotFuture,
  REMOVE_WINDOW_MS,
  resolveLink,
  toActivityItem,
  touchLinkedRecord,
} from "./activities.service.js";
import { nextOccurrence, OPEN_TASK_STATUSES, taskScope } from "./tasks.service.js";

const read = permissionProcedure("tasks.read");
const manage = permissionProcedure("tasks.manage");

// Logged interactions (calls, meetings, visits). Mounted as `tasks.activities`.
export const activitiesRouter = router({
  list: read.input(activityListQuerySchema).query(async ({ ctx, input }) => {
    // A linked-record filter is only honoured if that record is in scope (otherwise NOT_FOUND).
    if (input.leadId || input.customerId || input.opportunityId) await resolveLink(ctx.prisma, ctx.user, input);
    const where = {
      AND: [
        activityScope(ctx.user),
        {
          ...(input.leadId ? { leadId: input.leadId } : {}),
          ...(input.customerId ? { customerId: input.customerId } : {}),
          ...(input.opportunityId ? { opportunityId: input.opportunityId } : {}),
          ...(input.createdById ? { createdById: input.createdById } : {}),
          ...(input.type ? { type: input.type } : {}),
          ...(input.from || input.to ? { occurredAt: { ...(input.from ? { gte: input.from } : {}), ...(input.to ? { lt: input.to } : {}) } } : {}),
        },
      ],
    };
    const [rows, total] = await Promise.all([
      ctx.prisma.activity.findMany({ where, include: activityInclude, orderBy: { occurredAt: "desc" }, ...page(input) }),
      ctx.prisma.activity.count({ where }),
    ]);
    return { items: rows.map((a) => toActivityItem(a, ctx.user)), total, page: input.page, pageSize: input.pageSize };
  }),

  create: manage.input(activityCreateSchema).mutation(async ({ ctx, input }) => {
    const occurredAt = input.occurredAt ?? new Date();
    assertNotFuture(occurredAt);

    // Completing a task: it must be visible to the user and still open; the activity inherits its link.
    const task = input.taskId
      ? found(await ctx.prisma.task.findFirst({ where: { id: input.taskId, AND: [taskScope(ctx.user)] } }), "Task")
      : null;
    if (task && (task.status === "COMPLETED" || task.status === "CANCELLED")) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "That task is already closed." });
    }
    const explicit = input.leadId || input.customerId || input.opportunityId;
    const link = await resolveLink(
      ctx.prisma,
      ctx.user,
      explicit ? input : task ? { leadId: task.leadId, customerId: task.customerId, opportunityId: task.opportunityId } : {},
    );

    return ctx.prisma.$transaction(async (tx) => {
      const activity = await tx.activity.create({
        data: {
          organizationId: ctx.user.organizationId,
          branchId: link.branchId ?? task?.branchId ?? null,
          createdById: ctx.user.id,
          assignedToId: ctx.user.id,
          leadId: link.leadId,
          customerId: link.customerId,
          opportunityId: link.opportunityId,
          taskId: task?.id ?? null,
          type: input.type,
          subject: input.subject,
          description: input.description ?? null,
          occurredAt,
          durationMinutes: input.durationMinutes ?? null,
          outcome: input.outcome ?? null,
        },
      });
      await touchLinkedRecord(tx, link, occurredAt);
      await audit(
        ctx,
        {
          action: "activity.logged",
          entityType: "Activity",
          entityId: activity.id,
          after: { type: activity.type, leadId: link.leadId, customerId: link.customerId, opportunityId: link.opportunityId, taskId: task?.id ?? null },
        },
        tx,
      );

      let nextTaskId: string | null = null;
      if (task) {
        // Same completion rules as tasks.complete: guard against double completion, then roll a repeating task forward.
        const done = await tx.task.updateMany({ where: { id: task.id, status: { in: [...OPEN_TASK_STATUSES] } }, data: { status: "COMPLETED", completedAt: new Date() } });
        if (done.count === 0) throw new TRPCError({ code: "CONFLICT", message: "That task was just closed by someone else." });
        await audit(ctx, { action: "task.completed", entityType: "Task", entityId: task.id, metadata: { viaActivityId: activity.id } }, tx);
        if (task.recurrence !== "NONE" && task.dueAt) {
          const next = await tx.task.create({
            data: {
              organizationId: task.organizationId,
              branchId: task.branchId,
              createdById: task.createdById,
              assignedToId: task.assignedToId,
              leadId: task.leadId,
              customerId: task.customerId,
              opportunityId: task.opportunityId,
              reference: generateReference("TSK"),
              title: task.title,
              description: task.description,
              type: task.type,
              priority: task.priority,
              recurrence: task.recurrence,
              dueAt: nextOccurrence(task.dueAt, task.recurrence),
              reminderAt: task.reminderAt ? nextOccurrence(task.reminderAt, task.recurrence) : null,
            },
          });
          nextTaskId = next.id;
          await audit(ctx, { action: "task.recurred", entityType: "Task", entityId: next.id, metadata: { previousTaskId: task.id, dueAt: next.dueAt?.toISOString() ?? null } }, tx);
        }
      }
      return { id: activity.id, nextTaskId };
    });
  }),

  update: manage.input(activityUpdateSchema).mutation(async ({ ctx, input }) => {
    const existing = found(await ctx.prisma.activity.findFirst({ where: { id: input.id, AND: [activityScope(ctx.user)] } }), "Activity");
    const occurredAt = input.occurredAt ?? existing.occurredAt;
    assertNotFuture(occurredAt);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.activity.update({
        where: { id: existing.id },
        data: {
          type: input.type,
          subject: input.subject,
          description: input.description ?? null,
          occurredAt,
          durationMinutes: input.durationMinutes ?? null,
          outcome: input.outcome ?? null,
        },
      });
      await audit(
        ctx,
        {
          action: "activity.updated",
          entityType: "Activity",
          entityId: existing.id,
          before: { type: existing.type, subject: existing.subject, occurredAt: existing.occurredAt.toISOString() },
          after: { type: input.type, subject: input.subject, occurredAt: occurredAt.toISOString() },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  /** Remove a mistaken entry. Allowed for 24 hours after it was logged. */
  remove: manage.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const existing = found(await ctx.prisma.activity.findFirst({ where: { id: input.id, AND: [activityScope(ctx.user)] } }), "Activity");
    if (Date.now() - existing.createdAt.getTime() >= REMOVE_WINDOW_MS) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Activities can only be removed within 24 hours of being logged." });
    }
    await ctx.prisma.$transaction(async (tx) => {
      await tx.activity.delete({ where: { id: existing.id } });
      await audit(
        ctx,
        {
          action: "activity.removed",
          entityType: "Activity",
          entityId: existing.id,
          severity: "WARNING",
          before: { type: existing.type, subject: existing.subject, occurredAt: existing.occurredAt.toISOString(), loggedBy: existing.createdById },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),
});
