import { TRPCError } from "@trpc/server";
import { Prisma, type PrismaClient } from "@prisma/client";
import { audit } from "../../lib/audit.js";
import { generateReference, money } from "../../lib/records.js";
import type { Context, SessionUser } from "../../trpc/context.js";

type Db = PrismaClient | Prisma.TransactionClient;
type AuditCtx = Pick<Context, "req" | "correlationId" | "prisma"> & { user: SessionUser };

export const opportunityInclude = {
  owner: { select: { id: true, firstName: true, lastName: true } },
  customer: { select: { id: true, reference: true, customerType: true, firstName: true, lastName: true, businessName: true } },
  lead: { select: { id: true, reference: true, firstName: true, lastName: true, businessName: true } },
  branch: { select: { id: true, name: true } },
  service: { select: { id: true, name: true, category: true } },
  campaign: { select: { id: true, name: true, reference: true } },
} satisfies Prisma.OpportunityInclude;

type OpportunityRow = Prisma.OpportunityGetPayload<{ include: typeof opportunityInclude }>;

const personName = (p: { firstName?: string | null; lastName?: string | null }) =>
  [p.firstName?.trim(), p.lastName?.trim()].filter(Boolean).join(" ");

export function customerName(c: { customerType: string; firstName: string | null; lastName: string | null; businessName: string | null }) {
  return (c.customerType === "BUSINESS" ? c.businessName : personName(c)) || c.businessName || personName(c) || "Unnamed customer";
}

export function leadName(l: { firstName: string; lastName: string; businessName: string | null }) {
  return l.businessName?.trim() || personName(l);
}

/** Public list/board shape for an opportunity. */
export function toOpportunityItem(o: OpportunityRow) {
  return {
    id: o.id,
    reference: o.reference,
    name: o.name,
    stage: o.stage,
    status: o.status,
    estimatedValue: money(o.estimatedValue),
    currency: o.currency,
    probability: o.probability,
    expectedCloseAt: o.expectedCloseAt,
    owner: o.owner ? { id: o.owner.id, name: personName(o.owner) } : null,
    customer: o.customer ? { id: o.customer.id, name: customerName(o.customer) } : null,
    lead: o.lead ? { id: o.lead.id, name: leadName(o.lead) } : null,
    branch: { id: o.branch.id, name: o.branch.name },
    service: o.service ? { id: o.service.id, name: o.service.name, category: o.service.category } : null,
    campaign: o.campaign,
  };
}

/** Sums decimal values per currency so different currencies are never added together. */
export class CurrencyTotals {
  private totals = new Map<string, Prisma.Decimal>();

  add(currency: string | null, value: Prisma.Decimal | null) {
    if (value == null) return;
    const key = currency ?? "UNKNOWN";
    this.totals.set(key, (this.totals.get(key) ?? new Prisma.Decimal(0)).add(value));
  }

  /** [{ currency, value: "123.45" }], the given currency first, then alphabetical. */
  toList(firstCurrency?: string) {
    return [...this.totals.entries()]
      .sort(([a], [b]) => (a === firstCurrency ? -1 : b === firstCurrency ? 1 : a.localeCompare(b)))
      .map(([currency, value]) => ({ currency, value: value.toFixed(2) }));
  }
}

/** An active service in the user's organization, or BAD_REQUEST. Shared with lead conversion. */
export async function findActiveService(db: Db, user: SessionUser, serviceId: string) {
  const service = await db.service.findFirst({ where: { id: serviceId, organizationId: user.organizationId, isActive: true } });
  if (!service) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a service that is currently offered." });
  return service;
}

export interface CreateOpportunityInput {
  branchId: string;
  customerId?: string | null;
  leadId?: string | null;
  ownerId: string;
  name: string;
  description?: string | null;
  stage: string;
  estimatedValue?: string | Prisma.Decimal | null;
  currency: string;
  probability?: number | null;
  expectedCloseAt?: Date | null;
  serviceId?: string | null;
  /** Campaign the opportunity is attributed to (validated by the caller). */
  campaignId?: string | null;
  /** Shown in the audit event so reviewers know what it was created for. */
  linkedName: string;
}

/**
 * Creates an opportunity and its audit event inside the caller's transaction. Callers validate
 * scope, stage, owner and service first, and wrap the transaction in withUniqueRetry for reference clashes.
 */
export async function createOpportunity(tx: Prisma.TransactionClient, ctx: AuditCtx, input: CreateOpportunityInput) {
  const o = await tx.opportunity.create({
    data: {
      organizationId: ctx.user.organizationId,
      branchId: input.branchId,
      customerId: input.customerId ?? null,
      leadId: input.leadId ?? null,
      ownerId: input.ownerId,
      createdById: ctx.user.id,
      reference: generateReference("OPP"),
      name: input.name,
      description: input.description ?? null,
      stage: input.stage,
      estimatedValue: input.estimatedValue ?? null,
      currency: input.currency,
      probability: input.probability ?? null,
      expectedCloseAt: input.expectedCloseAt ?? null,
      serviceId: input.serviceId ?? null,
      campaignId: input.campaignId ?? null,
    },
    include: opportunityInclude,
  });
  await audit(
    ctx,
    {
      action: "opportunity.created",
      entityType: "Opportunity",
      entityId: o.id,
      after: {
        reference: o.reference,
        name: o.name,
        stage: o.stage,
        estimatedValue: money(o.estimatedValue),
        currency: o.currency,
        serviceId: o.serviceId,
        campaignId: o.campaignId,
        linkedTo: input.linkedName,
      },
    },
    tx,
  );
  return o;
}
