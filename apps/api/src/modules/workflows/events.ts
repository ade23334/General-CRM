import { Prisma, type PrismaClient } from "@prisma/client";
import { WORKFLOW_TRIGGERS, type WorkflowTrigger } from "@mfcrm/contracts";

/**
 * The shared business-event interface. Modules call publishEvent() inside the transaction of the change,
 * so the event exists exactly when the change does (transactional outbox). The workflow worker reads the
 * outbox and starts runs. See docs/architecture.md §4.5.
 */

export type Db = PrismaClient | Prisma.TransactionClient;

export interface EventPayload {
  /** Human-readable record reference, e.g. LD-2612-ABC123. */
  reference: string;
  /** Values rules can test (see WORKFLOW_TRIGGERS[type].fields). Names, not ids; no phone or identity numbers. */
  fields: Record<string, string | number | boolean | null>;
  /** Ids actions need. */
  refs: { ownerId?: string | null; customerId?: string | null; leadId?: string | null; branchId?: string | null };
}

export interface PublishInput {
  organizationId: string;
  type: WorkflowTrigger;
  entityType: string;
  entityId: string;
  /** Identity of the event, normally the id of the audit event the change wrote. Same key = same event. */
  eventKey: string;
  actorUserId?: string | null;
  payload: EventPayload;
}

/** Stores the event once (ON CONFLICT DO NOTHING keeps the caller's transaction healthy on a repeat). */
export async function publishEvent(db: Db, input: PublishInput) {
  if (!WORKFLOW_TRIGGERS[input.type]) throw new Error(`Unknown event type ${input.type}`);
  const r = await db.businessEvent.createMany({
    data: [
      {
        organizationId: input.organizationId,
        type: input.type,
        entityType: input.entityType,
        entityId: input.entityId,
        dedupeKey: `${input.type}:${input.eventKey}`,
        actorUserId: input.actorUserId ?? null,
        payload: input.payload as unknown as Prisma.InputJsonValue,
      },
    ],
    skipDuplicates: true,
  });
  return { published: r.count === 1 };
}

// ---------------------------------------------------------------------------
// Payload builders, one per record kind (read inside the caller's transaction)
// ---------------------------------------------------------------------------

const num = (d: Prisma.Decimal | null | undefined) => (d == null ? null : Number(d));

export async function publishLeadEvent(db: Db, type: "lead.created" | "lead.assigned", leadId: string, eventKey: string, actorUserId: string | null) {
  const l = await db.lead.findUniqueOrThrow({
    where: { id: leadId },
    select: {
      id: true, organizationId: true, reference: true, ownerId: true, branchId: true, temperature: true, customerType: true, estimatedAmount: true,
      branch: { select: { name: true } }, source: { select: { name: true } }, service: { select: { name: true } }, campaign: { select: { name: true } },
    },
  });
  return publishEvent(db, {
    organizationId: l.organizationId,
    type,
    entityType: "Lead",
    entityId: l.id,
    eventKey,
    actorUserId,
    payload: {
      reference: l.reference,
      fields: {
        branch: l.branch.name,
        source: l.source?.name ?? null,
        service: l.service?.name ?? null,
        campaign: l.campaign?.name ?? null,
        temperature: l.temperature,
        customerType: l.customerType,
        estimatedAmount: num(l.estimatedAmount),
        hasOwner: !!l.ownerId,
      },
      refs: { ownerId: l.ownerId, leadId: l.id, branchId: l.branchId },
    },
  });
}

export async function publishTicketEvent(db: Db, type: "ticket.created" | "ticket.escalated", ticketId: string, eventKey: string, actorUserId: string | null) {
  const t = await db.supportTicket.findUniqueOrThrow({
    where: { id: ticketId },
    select: { id: true, organizationId: true, reference: true, category: true, priority: true, source: true, customerId: true, assignedToId: true, branchId: true, branch: { select: { name: true } } },
  });
  return publishEvent(db, {
    organizationId: t.organizationId,
    type,
    entityType: "SupportTicket",
    entityId: t.id,
    eventKey,
    actorUserId,
    payload: {
      reference: t.reference,
      fields: { branch: t.branch?.name ?? null, category: t.category, priority: t.priority, source: t.source, hasCustomer: !!t.customerId, hasAssignee: !!t.assignedToId },
      refs: { ownerId: t.assignedToId, customerId: t.customerId, branchId: t.branchId },
    },
  });
}

export async function publishCustomerStatusEvent(db: Db, customerId: string, from: string, eventKey: string, actorUserId: string | null) {
  const c = await db.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: { id: true, organizationId: true, reference: true, status: true, customerType: true, ownerId: true, branchId: true, branch: { select: { name: true } } },
  });
  return publishEvent(db, {
    organizationId: c.organizationId,
    type: "customer.status_changed",
    entityType: "Customer",
    entityId: c.id,
    eventKey,
    actorUserId,
    payload: {
      reference: c.reference,
      fields: { branch: c.branch.name, from, to: c.status, customerType: c.customerType },
      refs: { ownerId: c.ownerId, customerId: c.id, branchId: c.branchId },
    },
  });
}

export async function publishDocumentRejectedEvent(db: Db, documentId: string, requestResubmission: boolean, eventKey: string, actorUserId: string | null) {
  const d = await db.customerDocument.findUniqueOrThrow({
    where: { id: documentId },
    select: { id: true, organizationId: true, category: true, uploadedById: true, customerId: true, leadId: true, branchId: true, branch: { select: { name: true } }, originalFilename: true },
  });
  return publishEvent(db, {
    organizationId: d.organizationId,
    type: "document.rejected",
    entityType: "CustomerDocument",
    entityId: d.id,
    eventKey,
    actorUserId,
    payload: {
      reference: d.category,
      fields: { branch: d.branch?.name ?? null, category: d.category, requestResubmission },
      refs: { ownerId: d.uploadedById, customerId: d.customerId, leadId: d.leadId, branchId: d.branchId },
    },
  });
}
