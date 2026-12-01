import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import {
  byIdSchema,
  taskCalendarQuerySchema,
  taskCreateSchema,
  taskListQuerySchema,
  taskReassignSchema,
  taskSetStatusSchema,
  taskUpdateSchema,
  type TaskView,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { generateReference, isUniqueViolation, page } from "../../lib/records.js";
import { found } from "../../lib/scope.js";
import type { Context, SessionUser } from "../../trpc/context.js";
import { activitiesRouter } from "./activities.router.js";
import {
  assertActiveUser,
  createTask,
  dayBounds,
  nextOccurrence,
  notifyTaskAssignee,
  OPEN_TASK_STATUSES,
  taskInclude,
  taskScope,
  toTaskItem,
} from "./tasks.service.js";

const read = permissionProcedure("tasks.read");
const manage = permissionProcedure("tasks.manage");

function viewWhere(user: SessionUser, view: TaskView): Prisma.TaskWhereInput {
  if (view === "mine") return { assignedToId: user.id };
  if (view === "created") return { createdById: user.id };
  return {};
}

async function orgTimezone(prisma: Context["prisma"], organizationId: string): Promise<string> {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
  return org?.timezone ?? "Africa/Lusaka";
}

/** Loads a task in the user's scope, or NOT_FOUND. */
async function loadTask(ctx: { prisma: Context["prisma"]; user: SessionUser }, id: string) {
  return found(await ctx.prisma.task.findFirst({ where: { AND: [{ id }, taskScope(ctx.user)] } }), "Task");
}

const isOpen = (status: string) => (OPEN_TASK_STATUSES as readonly string[]).includes(status);

export const tasksRouter = router({
  activities: activitiesRouter,

  list: read.input(taskListQuerySchema).query(async ({ ctx, input }) => {
    const tz = await orgTimezone(ctx.prisma, ctx.user.organizationId);
    const { startOfToday, startOfTomorrow, endOfWeek } = dayBounds(tz);
    const now = new Date();
    const and: Prisma.TaskWhereInput[] = [taskScope(ctx.user), viewWhere(ctx.user, input.view)];

    if (input.status === "open") and.push({ status: { in: [...OPEN_TASK_STATUSES] } });
    else if (input.status !== "all") and.push({ status: input.status });
    if (input.priority) and.push({ priority: input.priority });
    if (input.type) and.push({ type: input.type });
    if (input.assignedToId) and.push({ assignedToId: input.assignedToId });
    if (input.leadId) and.push({ leadId: input.leadId });
    if (input.customerId) and.push({ customerId: input.customerId });
    if (input.opportunityId) and.push({ opportunityId: input.opportunityId });
    if (input.due === "overdue") and.push({ dueAt: { lt: now }, status: { in: [...OPEN_TASK_STATUSES] } });
    if (input.due === "today") and.push({ dueAt: { gte: startOfToday, lt: startOfTomorrow } });
    if (input.due === "week") and.push({ dueAt: { gte: startOfToday, lt: endOfWeek } });
    if (input.due === "none") and.push({ dueAt: null });
    if (input.dueFrom || input.dueTo) and.push({ dueAt: { ...(input.dueFrom ? { gte: input.dueFrom } : {}), ...(input.dueTo ? { lt: input.dueTo } : {}) } });
    if (input.search) {
      and.push({ OR: [{ title: { contains: input.search, mode: "insensitive" } }, { reference: { contains: input.search, mode: "insensitive" } }] });
    }

    const where: Prisma.TaskWhereInput = { AND: and };
    const [rows, total] = await Promise.all([
      ctx.prisma.task.findMany({
        where,
        include: taskInclude,
        orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { priority: "desc" }, { createdAt: "desc" }],
        ...page(input),
      }),
      ctx.prisma.task.count({ where }),
    ]);
    return { items: rows.map((t) => toTaskItem(t, now)), total, page: input.page, pageSize: input.pageSize };
  }),

  get: read.input(byIdSchema).query(async ({ ctx, input }) => {
    const task = found(await ctx.prisma.task.findFirst({ where: { AND: [{ id: input.id }, taskScope(ctx.user)] }, include: taskInclude }), "Task");
    const activities = await ctx.prisma.activity.findMany({
      where: { taskId: task.id, organizationId: ctx.user.organizationId },
      select: { id: true, type: true, subject: true, outcome: true, occurredAt: true },
      orderBy: { occurredAt: "desc" },
      take: 10,
    });
    return { ...toTaskItem(task), activities };
  }),

  create: manage.input(taskCreateSchema).mutation(async ({ ctx, input }) => {
    try {
      const task = await ctx.prisma.$transaction((tx) => createTask(tx, ctx, input));
      return { id: task.id, reference: task.reference };
    } catch (err) {
      if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: "Couldn't save the task. Please try again." });
      throw err;
    }
  }),

  update: manage.input(taskUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = await loadTask(ctx, input.id);
    if (!isOpen(before.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "Reopen the task before editing it." });
    return ctx.prisma.$transaction(async (tx) => {
      const task = await tx.task.update({
        where: { id: before.id },
        data: {
          title: input.title,
          description: input.description ?? null,
          type: input.type,
          priority: input.priority,
          dueAt: input.dueAt ?? null,
          reminderAt: input.reminderAt ?? null,
          recurrence: input.recurrence,
        },
      });
      await audit(
        ctx,
        {
          action: "task.updated",
          entityType: "Task",
          entityId: task.id,
          before: { title: before.title, type: before.type, priority: before.priority, dueAt: before.dueAt?.toISOString() ?? null, recurrence: before.recurrence },
          after: { title: task.title, type: task.type, priority: task.priority, dueAt: task.dueAt?.toISOString() ?? null, recurrence: task.recurrence },
        },
        tx,
      );
      return { ok: true as const };
    });
  }),

  setStatus: manage.input(taskSetStatusSchema).mutation(async ({ ctx, input }) => {
    const before = await loadTask(ctx, input.id);
    if (before.status === "COMPLETED") throw new TRPCError({ code: "BAD_REQUEST", message: "Reopen the task first." });
    if (before.status === input.status) return { ok: true as const };
    await ctx.prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id: before.id }, data: { status: input.status } });
      await audit(ctx, { action: input.status === "CANCELLED" ? "task.cancelled" : "task.status_changed", entityType: "Task", entityId: before.id, before: { status: before.status }, after: { status: input.status } }, tx);
    });
    return { ok: true as const };
  }),

  /** Completes a task. For a repeating task, the next occurrence is created in the same transaction. */
  complete: manage.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const task = await loadTask(ctx, input.id);
    if (task.status === "COMPLETED") return { ok: true as const, alreadyCompleted: true, nextTaskId: null };
    if (!isOpen(task.status)) throw new TRPCError({ code: "BAD_REQUEST", message: "A cancelled task can't be completed. Reopen it first." });

    return ctx.prisma.$transaction(async (tx) => {
      const now = new Date();
      // Guard against two people completing at once (and a double-created next occurrence).
      const done = await tx.task.updateMany({ where: { id: task.id, status: { in: [...OPEN_TASK_STATUSES] } }, data: { status: "COMPLETED", completedAt: now } });
      if (done.count === 0) return { ok: true as const, alreadyCompleted: true, nextTaskId: null };
      await audit(ctx, { action: "task.completed", entityType: "Task", entityId: task.id, after: { completedAt: now.toISOString() } }, tx);

      let nextTaskId: string | null = null;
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
      return { ok: true as const, alreadyCompleted: false, nextTaskId };
    });
  }),

  reopen: manage.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const task = await loadTask(ctx, input.id);
    if (isOpen(task.status)) return { ok: true as const };
    await ctx.prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id: task.id }, data: { status: "OPEN", completedAt: null } });
      await audit(ctx, { action: "task.reopened", entityType: "Task", entityId: task.id, before: { status: task.status } }, tx);
    });
    return { ok: true as const };
  }),

  reassign: manage.input(taskReassignSchema).mutation(async ({ ctx, input }) => {
    const task = await loadTask(ctx, input.id);
    if (task.assignedToId === input.assignedToId) return { ok: true as const };
    const assignee = await assertActiveUser(ctx.prisma, ctx.user.organizationId, input.assignedToId);
    await ctx.prisma.$transaction(async (tx) => {
      // Unlinked tasks follow their assignee's branch; linked tasks keep the record's branch.
      const unlinked = !task.leadId && !task.customerId && !task.opportunityId;
      await tx.task.update({ where: { id: task.id }, data: { assignedToId: assignee.id, ...(unlinked ? { branchId: assignee.branchId } : {}) } });
      const event = await audit(ctx, { action: "task.reassigned", entityType: "Task", entityId: task.id, before: { assignedToId: task.assignedToId }, after: { assignedToId: assignee.id } }, tx);
      await notifyTaskAssignee(tx, ctx.user, { ...task, assignedToId: assignee.id }, event.id);
    });
    return { ok: true as const };
  }),

  /** Lightweight tasks with a due date in [from, to) for the calendar. */
  calendar: read.input(taskCalendarQuerySchema).query(async ({ ctx, input }) => {
    const now = new Date();
    const rows = await ctx.prisma.task.findMany({
      where: {
        AND: [
          taskScope(ctx.user),
          viewWhere(ctx.user, input.view),
          { dueAt: { gte: input.from, lt: input.to } },
          input.includeCompleted ? { status: { not: "CANCELLED" } } : { status: { in: [...OPEN_TASK_STATUSES] } },
        ],
      },
      select: { id: true, reference: true, title: true, type: true, priority: true, status: true, dueAt: true },
      orderBy: { dueAt: "asc" },
      take: 1000,
    });
    return rows.map((t) => ({ ...t, overdue: isOpen(t.status) && !!t.dueAt && t.dueAt < now }));
  }),

  /** Counts for the current user's open assigned tasks (header bell, dashboard). */
  counts: read.query(async ({ ctx }) => {
    const tz = await orgTimezone(ctx.prisma, ctx.user.organizationId);
    const { startOfToday, startOfTomorrow } = dayBounds(tz);
    const now = new Date();
    const mine = { organizationId: ctx.user.organizationId, assignedToId: ctx.user.id, status: { in: [...OPEN_TASK_STATUSES] } };
    const [overdue, today, reminders] = await Promise.all([
      ctx.prisma.task.count({ where: { ...mine, dueAt: { lt: now } } }),
      ctx.prisma.task.count({ where: { ...mine, dueAt: { gte: startOfToday, lt: startOfTomorrow } } }),
      ctx.prisma.task.count({ where: { ...mine, reminderAt: { lte: now } } }),
    ]);
    return { overdue, today, reminders };
  }),

  /** The current user's open tasks whose reminder time has passed. */
  reminders: read.query(async ({ ctx }) => {
    const rows = await ctx.prisma.task.findMany({
      where: { organizationId: ctx.user.organizationId, assignedToId: ctx.user.id, status: { in: [...OPEN_TASK_STATUSES] }, reminderAt: { lte: new Date() } },
      include: taskInclude,
      orderBy: { reminderAt: "asc" },
      take: 20,
    });
    return rows.map((t) => toTaskItem(t));
  }),

  dismissReminder: read.input(byIdSchema).mutation(async ({ ctx, input }) => {
    // Only your own reminders; clearing it doesn't change the task itself.
    const res = await ctx.prisma.task.updateMany({ where: { id: input.id, organizationId: ctx.user.organizationId, assignedToId: ctx.user.id }, data: { reminderAt: null } });
    if (res.count === 0) throw new TRPCError({ code: "NOT_FOUND", message: "Reminder not found." });
    return { ok: true as const };
  }),
});
