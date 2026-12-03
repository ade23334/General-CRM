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
  // Progress of an application the CRM handed off (see "LMS hand-off" in the README).
  z.object({
    eventId: z.string().trim().max(200).optional(),
    eventType: z.literal("application.updated"),
    data: z.object({
      /** The CRM's application id, sent to the LMS as `applicationId` and X-Idempotency-Key. */
      applicationId: z.string().uuid(),
      externalApplicationId: z.string().trim().min(1).max(100),
      /** LMS wording, e.g. received, under_review, approved, declined, disbursed, withdrawn. */
      status: z.string().trim().min(1).max(50),
      /** Plain-language reason for a decline or a request for more information. No credit scores. */
      statusReason: z.string().trim().max(500).optional(),
      /** When given, the CRM links the customer to this LMS customer so loan snapshots match automatically. */
      externalCustomerId: externalCustomerId.optional(),
      sourceUpdatedAt: z.string().datetime({ offset: true }),
    }),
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

// ---- Outbound hand-off: won opportunity -> LMS loan application ---------------------------

/** Delivery state of the hand-off itself (whether the LMS has the application), not the credit decision. */
export const LMS_APPLICATION_DELIVERY = ["QUEUED", "SENDING", "SUBMITTED", "RETRYING", "FAILED"] as const;
export type LmsApplicationDelivery = (typeof LMS_APPLICATION_DELIVERY)[number];
export const LMS_HANDOFF_MAX_ATTEMPTS = 6;

export const lmsApplicationInput = z.object({ opportunityId: idSchema });

/**
 * What the CRM sends the LMS. Built at send time; the identity number is decrypted only for the request
 * and never stored in the CRM's copy of the payload.
 */
export interface LmsApplicationPayload {
  applicationId: string;
  submittedAt: string;
  opportunity: { reference: string; name: string; amount: string; currency: string; termMonths: number | null; purpose: string | null };
  product: { code: string; name: string; category: string };
  customer: {
    reference: string;
    externalCustomerId: string | null;
    type: string;
    firstName: string | null;
    middleName: string | null;
    lastName: string | null;
    businessName: string | null;
    dateOfBirth: string | null;
    phone: string | null;
    email: string | null;
    identifiers: { type: string; value: string; issuingCountry: string | null }[];
  };
  branch: { code: string; name: string };
  officer: { name: string; email: string } | null;
  /** Verified documents on the customer's file (metadata only; the LMS fetches files through its own process). */
  documents: { category: string; filename: string; verifiedAt: string | null }[];
}
