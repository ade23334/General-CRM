// Activity (logged call/meeting/visit) contracts.
import { z } from "zod";
import { idSchema, optionalText, paginationQuerySchema } from "./common.js";

export const ACTIVITY_TYPES = ["CALL", "EMAIL", "MEETING", "FIELD_VISIT", "BRANCH_VISIT", "NOTE", "OTHER"] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];
export const activityTypeSchema = z.enum(ACTIVITY_TYPES);

export const ACTIVITY_TYPE_LABELS: Record<ActivityType, string> = {
  CALL: "Call",
  EMAIL: "Email",
  MEETING: "Meeting",
  FIELD_VISIT: "Field visit",
  BRANCH_VISIT: "Branch visit",
  NOTE: "Note",
  OTHER: "Other",
};

const optionalId = z
  .union([idSchema, z.literal("")])
  .optional()
  .transform((s) => (s ? s : undefined));

const optionalDate = z
  .union([z.date(), z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Enter a valid date"), z.literal("")])
  .optional()
  .transform((d) => (d ? new Date(d) : undefined))
  .refine((d) => d === undefined || !Number.isNaN(d.getTime()), "Enter a valid date");

const duration = z
  .number()
  .int()
  .min(1, "Duration must be at least 1 minute")
  .max(1440, "Duration can't be more than a day")
  .nullable()
  .optional();

/** At most one of lead / customer / opportunity. */
const oneLink = (v: { leadId?: string; customerId?: string; opportunityId?: string }) =>
  [v.leadId, v.customerId, v.opportunityId].filter(Boolean).length <= 1;

export const activityListQuerySchema = paginationQuerySchema.extend({
  leadId: optionalId,
  customerId: optionalId,
  opportunityId: optionalId,
  createdById: optionalId,
  type: activityTypeSchema.optional(),
  from: optionalDate,
  to: optionalDate,
});

export const activityCreateSchema = z
  .object({
    type: activityTypeSchema,
    subject: z.string().trim().min(1, "Enter a subject").max(200),
    description: optionalText(2000),
    occurredAt: optionalDate,
    durationMinutes: duration,
    outcome: optionalText(500),
    leadId: optionalId,
    customerId: optionalId,
    opportunityId: optionalId,
    /** The task this activity completes. */
    taskId: optionalId,
  })
  .refine(oneLink, { message: "Link the activity to one lead, customer or opportunity", path: ["leadId"] });
export type ActivityCreateInput = z.infer<typeof activityCreateSchema>;

export const activityUpdateSchema = z.object({
  id: idSchema,
  type: activityTypeSchema,
  subject: z.string().trim().min(1, "Enter a subject").max(200),
  description: optionalText(2000),
  occurredAt: optionalDate,
  durationMinutes: duration,
  outcome: optionalText(500),
});
