import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { SessionUser } from "../../trpc/context.js";
import { branchScope, canSeeAllBranches, found } from "../../lib/scope.js";
import { customerName, leadName } from "../opportunities/opportunities.service.js";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Activities (and tasks) are visible when they're in one of the user's branches, or the user
 * created them or is assigned to them. Users with data.all_branches see the whole organization.
 */
export function activityScope(user: SessionUser): Prisma.ActivityWhereInput {
  if (canSeeAllBranches(user)) return { organizationId: user.organizationId };
  return {
    organizationId: user.organizationId,
    OR: [{ branchId: { in: user.branchIds } }, { createdById: user.id }, { assignedToId: user.id }],
  };
}

export interface ResolvedLink {
  leadId: string | null;
  customerId: string | null;
  opportunityId: string | null;
  branchId: string | null;
}

/** Checks the linked record is in the user's branch scope and returns its branch. Out of scope → NOT_FOUND. */
export async function resolveLink(
  db: Db,
  user: SessionUser,
  link: { leadId?: string | null; customerId?: string | null; opportunityId?: string | null },
): Promise<ResolvedLink> {
  const scope = branchScope(user);
  if (link.leadId) {
    const lead = found(await db.lead.findFirst({ where: { id: link.leadId, deletedAt: null, ...scope }, select: { id: true, branchId: true } }), "Lead");
    return { leadId: lead.id, customerId: null, opportunityId: null, branchId: lead.branchId };
  }
  if (link.customerId) {
    const c = found(await db.customer.findFirst({ where: { id: link.customerId, deletedAt: null, ...scope }, select: { id: true, branchId: true } }), "Customer");
    return { leadId: null, customerId: c.id, opportunityId: null, branchId: c.branchId };
  }
  if (link.opportunityId) {
    const o = found(
      await db.opportunity.findFirst({ where: { id: link.opportunityId, deletedAt: null, ...scope }, select: { id: true, branchId: true } }),
      "Opportunity",
    );
    return { leadId: null, customerId: null, opportunityId: o.id, branchId: o.branchId };
  }
  return { leadId: null, customerId: null, opportunityId: null, branchId: null };
}

/** Records the interaction on the linked lead/customer so "last contact" stays current. */
export async function touchLinkedRecord(db: Db, link: ResolvedLink, occurredAt: Date) {
  if (link.leadId) {
    await db.lead.updateMany({
      where: { id: link.leadId, OR: [{ lastContactedAt: null }, { lastContactedAt: { lt: occurredAt } }] },
      data: { lastContactedAt: occurredAt },
    });
  }
  let customerId = link.customerId;
  if (link.opportunityId) {
    const o = await db.opportunity.findUnique({ where: { id: link.opportunityId }, select: { customerId: true, leadId: true } });
    customerId = o?.customerId ?? null;
    if (o?.leadId && !o.customerId) {
      await db.lead.updateMany({
        where: { id: o.leadId, OR: [{ lastContactedAt: null }, { lastContactedAt: { lt: occurredAt } }] },
        data: { lastContactedAt: occurredAt },
      });
    }
  }
  if (customerId) {
    await db.customer.updateMany({
      where: { id: customerId, OR: [{ lastInteractionAt: null }, { lastInteractionAt: { lt: occurredAt } }] },
      data: { lastInteractionAt: occurredAt },
    });
  }
}

export const activityInclude = {
  createdBy: { select: { id: true, firstName: true, lastName: true } },
  task: { select: { id: true, title: true, reference: true } },
  lead: { select: { id: true, reference: true, firstName: true, lastName: true, businessName: true } },
  customer: { select: { id: true, reference: true, customerType: true, firstName: true, lastName: true, businessName: true } },
  opportunity: { select: { id: true, reference: true, name: true } },
} satisfies Prisma.ActivityInclude;

type ActivityRow = Prisma.ActivityGetPayload<{ include: typeof activityInclude }>;

export const REMOVE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function toActivityItem(a: ActivityRow, user: SessionUser) {
  return {
    id: a.id,
    type: a.type,
    subject: a.subject,
    description: a.description,
    outcome: a.outcome,
    occurredAt: a.occurredAt,
    durationMinutes: a.durationMinutes,
    createdAt: a.createdAt,
    createdBy: { id: a.createdBy.id, name: `${a.createdBy.firstName.trim()} ${a.createdBy.lastName.trim()}`.trim() },
    task: a.task,
    lead: a.lead ? { id: a.lead.id, reference: a.lead.reference, name: leadName(a.lead) } : null,
    customer: a.customer ? { id: a.customer.id, reference: a.customer.reference, name: customerName(a.customer) } : null,
    opportunity: a.opportunity ? { id: a.opportunity.id, reference: a.opportunity.reference, name: a.opportunity.name } : null,
    /** Removal is allowed for 24 hours after logging. */
    canRemove: user.permissions.includes("tasks.manage") && Date.now() - a.createdAt.getTime() < REMOVE_WINDOW_MS,
  };
}

export function assertNotFuture(d: Date) {
  if (d.getTime() > Date.now() + 5 * 60_000) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "An activity can't be logged in the future. Schedule a task instead." });
  }
}
