import { z } from "zod";
import { currencySchema, idSchema, listQuerySchema, moneySchema } from "./common.js";

// ---- Inbound LMS webhook payloads ----------------------------------------------------------
// The LMS is the source of truth for loans. These describe what it sends; the CRM only stores snapshots.

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a date like 2026-11-15");

export const lmsLoanSchema = z.object({
  externalLoanId: z.string().trim().min(1).max(100),
  productName: z.string().trim().max(200).optional(),
  loanStatus: z.string().trim().min(1).max(50),
  principalAmount: moneySchema.optional(),
  outstandingBalance: moneySchema.optional(),
  currency: currencySchema,
  nextDueAt: isoDate.optional(),
  nextDueAmount: moneySchema.optional(),
  overdueAmount: moneySchema.optional(),
  sourceUpdatedAt: z.string().datetime({ offset: true }),
});
export type LmsLoan = z.infer<typeof lmsLoanSchema>;

const externalCustomerId = z.string().trim().min(1).max(100);

export const lmsWebhookEventSchema = z.discriminatedUnion("eventType", [
  z.object({
    eventId: z.string().trim().max(200).optional(),
    eventType: z.literal("customer.loans.snapshot"),
    data: z.object({ externalCustomerId, loans: z.array(lmsLoanSchema).max(500) }),
  }),
  z.object({
    eventId: z.string().trim().max(200).optional(),
    eventType: z.literal("loan.updated"),
    data: z.object({ externalCustomerId, loan: lmsLoanSchema }),
  }),
]);
export type LmsWebhookEvent = z.infer<typeof lmsWebhookEventSchema>;

// ---- tRPC inputs --------------------------------------------------------------------------

export const LMS_EVENT_STATUSES = ["RECEIVED", "PROCESSING", "PROCESSED", "FAILED", "DEAD_LETTER"] as const;
export const LMS_SYNC_STATUSES = ["PENDING", "SYNCED", "FAILED", "STALE", "UNMATCHED"] as const;

export const lmsCustomerSummaryInput = z.object({ customerId: idSchema });

export const lmsLinkCustomerInput = z.object({
  customerId: idSchema,
  externalCustomerId: externalCustomerId,
});
export type LmsLinkCustomerInput = z.infer<typeof lmsLinkCustomerInput>;

export const lmsUnlinkCustomerInput = z.object({ customerId: idSchema });

export const lmsEventsQuery = listQuerySchema.extend({
  status: z.enum(LMS_EVENT_STATUSES).optional(),
  eventType: z.string().trim().max(100).optional(),
});
export type LmsEventsQuery = z.infer<typeof lmsEventsQuery>;

export const lmsLinksQuery = listQuerySchema.extend({
  syncStatus: z.enum(LMS_SYNC_STATUSES).optional(),
});
export type LmsLinksQuery = z.infer<typeof lmsLinksQuery>;
