import type { Prisma } from "@prisma/client";
import { audit } from "../../lib/audit.js";
import type { Context, SessionUser } from "../../trpc/context.js";
import { leadName } from "../opportunities/opportunities.service.js";
import { createTask, dayBounds, OPEN_TASK_STATUSES } from "../tasks/tasks.service.js";

type Tx = Prisma.TransactionClient;
type AuditCtx = Pick<Context, "req" | "correlationId" | "prisma"> & { user: SessionUser };

/**
 * The lead journey's "next follow-up" date is mirrored as one open CALL task on the lead.
 * Auto-created tasks are recognised by this title prefix (officers can rename them to opt out).
 */
const AUTO_PREFIX = "Follow up with ";

function autoTask(tx: Tx, leadId: string) {
  return tx.task.findFirst({
    where: { leadId, type: "CALL", status: { in: [...OPEN_TASK_STATUSES] }, title: { startsWith: AUTO_PREFIX } },
    orderBy: { createdAt: "desc" },
  });
}

/** A date-only follow-up (UTC midnight) becomes 09:00 that day in the organization's timezone. */
async function workingTime(tx: Tx, organizationId: string, d: Date) {
  if (d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds() || d.getUTCMilliseconds()) return d;
  const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { timezone: true } });
  const noon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12));
  return new Date(dayBounds(org?.timezone ?? "Africa/Lusaka", noon).startOfToday.getTime() + 9 * 3_600_000);
}

/** Creates, moves or cancels the lead's automatic follow-up task to match `dueAt`. */
export async function syncFollowUpTask(
  tx: Tx,
  ctx: AuditCtx,
  lead: { id: string; ownerId: string | null; firstName: string; lastName: string; businessName: string | null; organizationId: string },
  followUpDate: Date | null,
) {
  const existing = await autoTask(tx, lead.id);
  const dueAt = followUpDate ? await workingTime(tx, lead.organizationId, followUpDate) : null;
  if (!dueAt) {
    if (existing) await cancel(tx, ctx, existing.id, "Follow-up date removed from the lead");
    return;
  }
  if (existing) {
    if (existing.dueAt?.getTime() !== dueAt.getTime()) {
      await tx.task.update({ where: { id: existing.id }, data: { dueAt, reminderAt: null } });
      await audit(
        ctx,
        { action: "task.updated", entityType: "Task", entityId: existing.id, before: { dueAt: existing.dueAt?.toISOString() ?? null }, after: { dueAt: dueAt.toISOString() }, metadata: { source: "lead_follow_up" } },
        tx,
      );
    }
    return;
  }
  // Assign to the lead owner if they can still work; otherwise to whoever set the date.
  const owner = lead.ownerId
    ? await tx.user.findFirst({ where: { id: lead.ownerId, organizationId: lead.organizationId, status: "ACTIVE", deletedAt: null }, select: { id: true } })
    : null;
  await createTask(tx, ctx, {
    title: `${AUTO_PREFIX}${leadName(lead)}`,
    description: "Created from the lead's next follow-up date. Changing that date moves this task.",
    type: "CALL",
    priority: "NORMAL",
    recurrence: "NONE",
    dueAt,
    reminderAt: undefined,
    assignedToId: owner?.id ?? ctx.user.id,
    leadId: lead.id,
    customerId: undefined,
    opportunityId: undefined,
  });
}

/** Cancels the lead's open automatic follow-up task, e.g. when the lead is converted or closed. */
export async function cancelFollowUpTask(tx: Tx, ctx: AuditCtx, leadId: string, reason: string) {
  const existing = await autoTask(tx, leadId);
  if (existing) await cancel(tx, ctx, existing.id, reason);
}

async function cancel(tx: Tx, ctx: AuditCtx, taskId: string, reason: string) {
  await tx.task.update({ where: { id: taskId }, data: { status: "CANCELLED" } });
  await audit(ctx, { action: "task.cancelled", entityType: "Task", entityId: taskId, metadata: { reason, source: "lead_follow_up" } }, tx);
}
