import { z } from "zod";
import { currencySchema, emailSchema, idSchema, listQuerySchema, moneySchema, optionalText, phoneSchema } from "./common.js";
import { leadJourneyPhaseSchema } from "./journey.js";

export const LEAD_STATUSES = ["NEW", "CONTACTED", "INTERESTED", "QUALIFICATION", "QUALIFIED", "CONVERTED", "DISQUALIFIED", "LOST"] as const;
export const LEAD_TEMPERATURES = ["COLD", "WARM", "HOT"] as const;
export const CUSTOMER_TYPES = ["INDIVIDUAL", "BUSINESS"] as const;
/** How the first contact happened (a subset of the schema's ActivityType). */
export const FIRST_CONTACT_CHANNELS = ["CALL", "MEETING", "FIELD_VISIT", "BRANCH_VISIT", "EMAIL", "OTHER"] as const;

export const leadStatusSchema = z.enum(LEAD_STATUSES);
export const leadTemperatureSchema = z.enum(LEAD_TEMPERATURES);
export const customerTypeSchema = z.enum(CUSTOMER_TYPES);
export const firstContactChannelSchema = z.enum(FIRST_CONTACT_CHANNELS);
export type LeadStatus = z.infer<typeof leadStatusSchema>;
export type LeadTemperature = z.infer<typeof leadTemperatureSchema>;
export type CustomerType = z.infer<typeof customerTypeSchema>;
export type FirstContactChannel = z.infer<typeof firstContactChannelSchema>;

/** Optional email from a form: empty string becomes undefined. */
const optionalEmail = z
  .union([emailSchema, z.literal("")])
  .optional()
  .transform((s) => (s ? s : undefined));

const optionalId = z
  .union([idSchema, z.literal("")])
  .optional()
  .transform((s) => (s ? s : undefined));

const optionalMoney = z
  .union([moneySchema, z.literal("")])
  .optional()
  .transform((s) => (s ? s : undefined));

/** Optional date or date-time from a form ("2026-10-30" or "2026-10-30T14:30") or a Date; empty becomes undefined. */
const optionalDate = z
  .union([z.date(), z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Enter a valid date"), z.literal("")])
  .optional()
  .transform((d) => (d ? new Date(d) : undefined))
  .refine((d) => d === undefined || !Number.isNaN(d.getTime()), "Enter a valid date");

export const leadListQuerySchema = listQuerySchema.extend({
  status: leadStatusSchema.optional(),
  journeyPhase: leadJourneyPhaseSchema.optional(),
  temperature: leadTemperatureSchema.optional(),
  ownerId: idSchema.optional(),
  sourceId: idSchema.optional(),
  branchId: idSchema.optional(),
  campaignId: idSchema.optional(),
});
export type LeadListQuery = z.infer<typeof leadListQuerySchema>;

/**
 * Values for the selected service's own form fields (see ServiceField). Keys are field keys; null or ""
 * clears a value. The server validates each value against the service's field definition.
 */
export const serviceDetailsInputSchema = z
  .record(z.string().trim().min(1).max(60), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]))
  .refine((r) => Object.keys(r).length <= 60, "Too many fields")
  .optional();

export const leadOptionsQuerySchema = z.object({ search: z.string().trim().max(100).optional() });

/** Phase 1 — Capture: who the prospect is, how they found us, and which service they want. */
const captureFields = {
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  businessName: optionalText(200),
  phone: phoneSchema,
  email: optionalEmail,
  customerType: customerTypeSchema.default("INDIVIDUAL"),
  sourceId: z.string({ required_error: "Choose a lead source" }).uuid("Choose a lead source"),
  serviceId: z.string({ required_error: "Choose a service" }).uuid("Choose a service"),
  /** Campaign the lead came from. Omitted on create: attributed automatically if they received a campaign SMS. */
  campaignId: optionalId,
  temperature: leadTemperatureSchema.default("WARM"),
  notes: optionalText(4000),
  /** CAPTURE-phase service fields. */
  serviceDetails: serviceDetailsInputSchema,
};

export const leadCreateSchema = z.object({
  ...captureFields,
  ownerId: optionalId,
  branchId: optionalId,
  /** Set after the user has reviewed possible duplicates and chosen to continue. */
  confirmDuplicate: z.boolean().default(false),
});
export type LeadCreateInput = z.input<typeof leadCreateSchema>;

export const leadUpdateCaptureSchema = z.object({ id: idSchema, ...captureFields });
export type LeadUpdateCaptureInput = z.input<typeof leadUpdateCaptureSchema>;

/** Phase 2 — First contact. */
export const leadUpdateFirstContactSchema = z.object({
  id: idSchema,
  firstContactAt: optionalDate,
  firstContactChannel: z
    .union([firstContactChannelSchema, z.literal("")])
    .optional()
    .transform((s) => (s ? s : undefined)),
  firstContactOutcome: optionalText(1000),
  nextFollowUpAt: optionalDate,
});
export type LeadUpdateFirstContactInput = z.input<typeof leadUpdateFirstContactSchema>;

/** Phase 3 — Needs assessment. */
export const leadUpdateNeedsAssessmentSchema = z.object({
  id: idSchema,
  estimatedAmount: optionalMoney,
  currency: currencySchema.default("ZMW"),
  requestedTermMonths: z.number().int().min(1, "Term must be at least 1 month").max(600).nullable().optional(),
  loanPurposeId: optionalId,
  monthlyIncome: optionalMoney,
  hasExistingLoans: z.boolean().nullable().optional(),
  existingLoansNotes: optionalText(1000),
  /** NEEDS_ASSESSMENT-phase service fields. */
  serviceDetails: serviceDetailsInputSchema,
});
export type LeadUpdateNeedsAssessmentInput = z.input<typeof leadUpdateNeedsAssessmentSchema>;

export const leadSetChecklistItemSchema = z.object({
  id: idSchema,
  itemId: z.string().trim().min(1).max(60),
  done: z.boolean(),
});

/** Tick or untick one of the service's requirements (documents) during Qualification. */
export const leadSetServiceRequirementSchema = z.object({
  id: idSchema,
  requirementId: z.string().trim().min(1).max(60),
  done: z.boolean(),
});

export const leadAdvancePhaseSchema = z.object({ id: idSchema });
export const leadGoBackPhaseSchema = z.object({
  id: idSchema,
  reason: z.string().trim().min(3, "Say why you're going back").max(500),
});

/** Closing a lead without converting it. The reason is a lookup label or free text. */
export const leadCloseSchema = z.object({
  id: idSchema,
  outcome: z.enum(["LOST", "DISQUALIFIED"]),
  reason: z.string().trim().min(3, "Give a reason").max(500),
});
export type LeadCloseInput = z.input<typeof leadCloseSchema>;

export const leadReopenSchema = z.object({ id: idSchema });

export const leadAssignSchema = z.object({
  id: idSchema,
  ownerId: idSchema,
  reason: optionalText(500),
});

export const leadAddNoteSchema = z.object({
  id: idSchema,
  body: z.string().trim().min(1, "Write a note").max(4000),
});

export const leadConvertSchema = z.object({
  id: idSchema,
  /** Also open an opportunity for the new customer with the lead's service and amount. */
  createOpportunity: z.boolean().default(true),
});

/** A possible duplicate found by phone or email. */
export interface DuplicateMatch {
  kind: "lead" | "customer";
  /** Null when the match is in a branch the user can't access; its details are withheld. */
  id: string | null;
  reference: string | null;
  name: string;
  matchedOn: ("phone" | "email")[];
}
