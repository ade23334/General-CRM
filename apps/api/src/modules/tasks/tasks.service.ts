import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient, TaskRecurrence } from "@prisma/client";
import type { TaskCreateInput } from "@mfcrm/contracts";
import { audit } from "../../lib/audit.js";
import { generateReference } from "../../lib/records.js";
import { branchScope, canSeeAllBranches, found } from "../../lib/scope.js";
import type { Context, SessionUser } from "../../trpc/context.js";
import { customerName, leadName } from "../opportunities/opportunities.service.js";
import { notify } from "../notifications/notifications.service.js";

type Db = PrismaClient | Prisma.TransactionClient;
type AuditCtx = Pick<Context, "req" | "correlationId" | "prisma"> & { user: SessionUser };

export const OPEN_TASK_STATUSES = ["OPEN", "IN_PROGRESS", "ON_HOLD"] as const;

/**
 * Tasks a user may see: anything in their branch scope, plus tasks assigned to or created by them
 * (so a task follows its owner even across branches).
 */
export function taskScope(user: SessionUser): Prisma.TaskWhereInput {
  if (canSeeAllBranches(user)) return { organizationId: user.organizationId };
  return {
    organizationId: user.organizationId,
    OR: [{ branchId: { in: user.branchIds } }, { assignedToId: user.id }, { createdById: user.id }],
  };
}

export const taskInclude = {
  assignedTo: { select: { id: true, firstName: true, lastName: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  lead: { select: { id: true, reference: true, firstName: true, lastName: true, businessName: true } },
  customer: { select: { id: true, reference: true, customerType: true, firstName: true, lastName: true, businessName: true } },
  opportunity: { select: { id: true, reference: true, name: true } },
} satisfies Prisma.TaskInclude;

type TaskRow = Prisma.TaskGetPayload<{ include: typeof taskInclude }>;

const personName = (p: { firstName: string; lastName: string }) => `${p.firstName.trim()} ${p.lastName.trim()}`.trim();

export function linkedRecord(t: Pick<TaskRow, "lead" | "customer" | "opportunity">) {
  if (t.customer) return { kind: "customer" as const, id: t.customer.id, reference: t.customer.reference, name: customerName(t.customer) };
  if (t.lead) return { kind: "lead" as const, id: t.lead.id, reference: t.lead.reference, name: leadName(t.lead) };
  if (t.opportunity) return { kind: "opportunity" as const, id: t.opportunity.id, reference: t.opportunity.reference, name: t.opportunity.name };
  return null;
}

export function toTaskItem(t: TaskRow, now = new Date()) {
  const open = (OPEN_TASK_STATUSES as readonly string[]).includes(t.status);
  return {
    id: t.id,
    reference: t.reference,
    title: t.title,
    description: t.description,
    type: t.type,
    priority: t.priority,
    status: t.status,
    recurrence: t.recurrence,
    dueAt: t.dueAt,
    reminderAt: t.reminderAt,
    completedAt: t.completedAt,
    createdAt: t.createdAt,
    branchId: t.branchId,
    overdue: open && !!t.dueAt && t.dueAt < now,
    assignedTo: t.assignedTo ? { id: t.assignedTo.id, name: personName(t.assignedTo) } : null,
    createdBy: { id: t.createdBy.id, name: personName(t.createdBy) },
    linked: linkedRecord(t),
  };
}

/** Throws unless the user is active in the organization. */
export async function assertActiveUser(db: Db, organizationId: string, userId: string) {
  const u = await db.user.findFirst({ where: { id: userId, organizationId, status: "ACTIVE", deletedAt: null }, select: { id: true, branchId: true } });
  if (!u) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose an active user to assign the task to." });
  return u;
}

/**
 * Branch a task belongs to: the linked lead/customer/opportunity's branch (which must be in the user's
 * scope), otherwise the assignee's home branch.
 */
export async function resolveTaskBranch(
  db: Db,
  user: SessionUser,
  link: { leadId?: string | null; customerId?: string | null; opportunityId?: string | null; assigneeBranchId?: string | null },
): Promise<string | null> {
  const scope = { ...branchScope(user), deletedAt: null };
  if (link.leadId) return found(await db.lead.findFirst({ where: { id: link.leadId, ...scope }, select: { branchId: true } }), "Lead").branchId;
  if (link.customerId) return found(await db.customer.findFirst({ where: { id: link.customerId, ...scope }, select: { branchId: true } }), "Customer").branchId;
  if (link.opportunityId) return found(await db.opportunity.findFirst({ where: { id: link.opportunityId, ...scope }, select: { branchId: true } }), "Opportunity").branchId;
  return link.assigneeBranchId ?? null;
}

/** Tells the assignee about a task someone else gave them (no-op when they assigned it to themselves). */
export function notifyTaskAssignee(
  tx: Prisma.TransactionClient,
  actor: SessionUser,
  task: { id: string; reference: string; title: string; assignedToId: string | null },
  eventId: string,
) {
  return notify(tx, {
    organizationId: actor.organizationId,
    type: "task.assigned",
    userIds: [task.assignedToId],
    actorUserId: actor.id,
    title: `Task ${task.reference} assigned to you`,
    body: `${task.title} — from ${actor.firstName} ${actor.lastName}`.trim(),
    actionUrl: `/tasks?task=${task.id}`,
    entity: { type: "Task", id: task.id },
    eventKey: eventId,
  });
}

/**
 * Creates a task (validated, scoped and audited). Call inside a transaction when other writes depend on it,
 * e.g. the lead journey auto-creating a follow-up task.
 */
export async function createTask(tx: Prisma.TransactionClient, ctx: AuditCtx, input: TaskCreateInput) {
  const assignedToId = input.assignedToId ?? ctx.user.id;
  const assignee = await assertActiveUser(tx, ctx.user.organizationId, assignedToId);
  const branchId = await resolveTaskBranch(tx, ctx.user, { ...input, assigneeBranchId: assignee.branchId });
  const task = await tx.task.create({
    data: {
      organizationId: ctx.user.organizationId,
      branchId,
      createdById: ctx.user.id,
      assignedToId,
      leadId: input.leadId ?? null,
      customerId: input.customerId ?? null,
      opportunityId: input.opportunityId ?? null,
      // References are random; a clash is vanishingly rare and surfaces as a CONFLICT the caller can retry.
      reference: generateReference("TSK"),
      title: input.title,
      description: input.description ?? null,
      type: input.type,
      priority: input.priority,
      dueAt: input.dueAt ?? null,
      reminderAt: input.reminderAt ?? null,
      recurrence: input.recurrence,
    },
  });
  const event = await audit(
    ctx,
    {
      action: "task.created",
      entityType: "Task",
      entityId: task.id,
      after: { reference: task.reference, title: task.title, type: task.type, priority: task.priority, dueAt: task.dueAt?.toISOString() ?? null, assignedToId },
    },
    tx,
  );
  await notifyTaskAssignee(tx, ctx.user, task, event.id);
  return task;
}

/** Shifts a date by one recurrence period (UTC calendar arithmetic). */
export function nextOccurrence(date: Date, recurrence: TaskRecurrence) {
  const d = new Date(date);
  if (recurrence === "DAILY") d.setUTCDate(d.getUTCDate() + 1);
  else if (recurrence === "WEEKLY") d.setUTCDate(d.getUTCDate() + 7);
  else if (recurrence === "MONTHLY") d.setUTCMonth(d.getUTCMonth() + 1);
  return d;
}

/** Midnight today and boundaries for "today" / "this week" in the organization's timezone, as UTC instants. */
export function dayBounds(timeZone: string, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  const offset = asUtc - Math.floor(now.getTime() / 1000) * 1000;
  const startOfToday = new Date(Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!) - offset);
  const startOfTomorrow = new Date(startOfToday.getTime() + 86_400_000);
  const endOfWeek = new Date(startOfToday.getTime() + 7 * 86_400_000);
  return { startOfToday, startOfTomorrow, endOfWeek };
}
