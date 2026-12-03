import { Prisma, type PrismaClient } from "@prisma/client";
import { lmsWebhookEventSchema, type LmsLoan } from "@mfcrm/contracts";
import { applyApplicationUpdate } from "./handoff.js";

export const LMS_SOURCE = "LMS";

/** Snapshots older than this are shown as possibly out of date. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export class UnmatchedCustomerError extends Error {
  constructor(externalCustomerId: string) {
    super(`No CRM customer is linked to LMS customer ${externalCustomerId}`);
  }
}

/**
 * Processes one stored IntegrationEvent: upserts loan snapshots for the linked CRM customer.
 * Never throws for business failures; the outcome is recorded on the event for retry.
 */
export async function processEvent(prisma: PrismaClient, eventId: string) {
  const event = await prisma.integrationEvent.update({
    where: { id: eventId },
    data: { status: "PROCESSING", attempts: { increment: 1 } },
  });

  let linkId: string | undefined;
  try {
    const parsed = lmsWebhookEventSchema.parse(event.payload);

    if (parsed.eventType === "application.updated") {
      await prisma.$transaction((tx) => applyApplicationUpdate(tx, event.organizationId, parsed.data));
      return prisma.integrationEvent.update({
        where: { id: event.id },
        data: { status: "PROCESSED", processedAt: new Date(), lastError: null, nextAttemptAt: null },
      });
    }

    const { externalCustomerId } = parsed.data;
    const loans = parsed.eventType === "customer.loans.snapshot" ? parsed.data.loans : [parsed.data.loan];

    const link = await prisma.lmsCustomerLink.findUnique({
      where: {
        organizationId_sourceSystem_externalCustomerId: {
          organizationId: event.organizationId,
          sourceSystem: LMS_SOURCE,
          externalCustomerId,
        },
      },
    });
    if (!link) throw new UnmatchedCustomerError(externalCustomerId);
    linkId = link.id;

    await prisma.$transaction(async (tx) => {
      for (const loan of loans) {
        await upsertSnapshot(tx, event.organizationId, link.customerId, externalCustomerId, loan);
      }
      await tx.lmsCustomerLink.update({
        where: { id: link.id },
        data: { syncStatus: "SYNCED", lastSyncedAt: new Date(), lastError: null },
      });
    });

    return prisma.integrationEvent.update({
      where: { id: event.id },
      data: { status: "PROCESSED", processedAt: new Date(), lastError: null, nextAttemptAt: null },
    });
  } catch (err) {
    const message = safeErrorMessage(err);
    // Log the event id and reason only: payloads contain personal and loan data.
    console.error({ lmsEventId: event.id, eventType: event.eventType, error: message });
    if (linkId) {
      await prisma.lmsCustomerLink.update({ where: { id: linkId }, data: { syncStatus: "FAILED", lastError: message } });
    }
    return prisma.integrationEvent.update({
      where: { id: event.id },
      data: { status: "FAILED", processedAt: new Date(), lastError: message },
    });
  }
}

async function upsertSnapshot(
  tx: Prisma.TransactionClient,
  organizationId: string,
  customerId: string,
  externalCustomerId: string,
  loan: LmsLoan,
) {
  const sourceUpdatedAt = new Date(loan.sourceUpdatedAt);
  const existing = await tx.lmsLoanSnapshot.findUnique({
    where: { organizationId_externalLoanId: { organizationId, externalLoanId: loan.externalLoanId } },
    select: { sourceUpdatedAt: true },
  });
  // Events can arrive out of order; never overwrite newer LMS data with older data.
  if (existing?.sourceUpdatedAt && existing.sourceUpdatedAt > sourceUpdatedAt) return;

  const data = {
    customerId,
    externalCustomerId,
    productName: loan.productName ?? null,
    loanStatus: loan.loanStatus,
    principalAmount: loan.principalAmount ?? null,
    outstandingBalance: loan.outstandingBalance ?? null,
    currency: loan.currency,
    nextDueAt: loan.nextDueAt ? new Date(`${loan.nextDueAt}T00:00:00Z`) : null,
    nextDueAmount: loan.nextDueAmount ?? null,
    overdueAmount: loan.overdueAmount ?? null,
    sourceUpdatedAt,
    syncedAt: new Date(),
  };
  await tx.lmsLoanSnapshot.upsert({
    where: { organizationId_externalLoanId: { organizationId, externalLoanId: loan.externalLoanId } },
    update: data,
    create: { organizationId, externalLoanId: loan.externalLoanId, ...data },
  });
}

function safeErrorMessage(err: unknown) {
  if (err instanceof UnmatchedCustomerError) return err.message;
  // Hand-off messages name ids only (see applyApplicationUpdate).
  if (err instanceof Error && /^(No CRM application|externalApplicationId doesn't match)/.test(err.message)) return err.message;
  if (err && typeof err === "object" && "issues" in err) return "Stored payload failed validation";
  if (err instanceof Prisma.PrismaClientKnownRequestError) return `Database error ${err.code}`;
  return "Unexpected processing error";
}

/** Retries FAILED events for an LMS customer, e.g. right after an admin links it. */
export async function retryUnmatchedEvents(prisma: PrismaClient, organizationId: string, externalCustomerId: string) {
  const events = await prisma.integrationEvent.findMany({
    where: {
      organizationId,
      sourceSystem: LMS_SOURCE,
      status: "FAILED",
      payload: { path: ["data", "externalCustomerId"], equals: externalCustomerId },
    },
    orderBy: { receivedAt: "asc" },
    take: 50,
    select: { id: true },
  });
  let processed = 0;
  for (const e of events) {
    const result = await processEvent(prisma, e.id);
    if (result.status === "PROCESSED") processed++;
  }
  return { retried: events.length, processed };
}
