import { z } from "zod";
import { byIdSchema, currencySchema, idSchema, listQuerySchema, moneySchema, optionalText } from "./common.js";

export const OPPORTUNITY_STATUSES = ["OPEN", "WON", "LOST", "ON_HOLD"] as const;
export const opportunityStatusSchema = z.enum(OPPORTUNITY_STATUSES);
export type OpportunityStatus = z.infer<typeof opportunityStatusSchema>;

export const opportunityListQuerySchema = listQuerySchema.extend({
  customerId: idSchema.optional(),
  leadId: idSchema.optional(),
  stage: z.string().trim().max(60).optional(),
  status: opportunityStatusSchema.optional(),
  ownerId: idSchema.optional(),
  branchId: idSchema.optional(),
  campaignId: idSchema.optional(),
});
export type OpportunityListQuery = z.infer<typeof opportunityListQuerySchema>;

const probabilitySchema = z.coerce.number().int().min(0).max(100);
const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");

export const opportunityCreateSchema = z
  .object({
    name: z.string().trim().min(2, "Enter a name").max(160),
    description: optionalText(2000),
    customerId: idSchema.optional(),
    leadId: idSchema.optional(),
    stage: z.string().trim().max(60).optional(),
    estimatedValue: moneySchema.optional(),
    currency: currencySchema.optional(),
    probability: probabilitySchema.optional(),
    expectedCloseAt: dateOnlySchema.optional(),
    ownerId: idSchema.optional(),
    serviceId: idSchema.optional(),
    /** Defaults to the linked lead's campaign. */
    campaignId: idSchema.optional(),
  })
  .refine((v) => Boolean(v.customerId) !== Boolean(v.leadId), {
    message: "Link the opportunity to either a customer or a lead",
    path: ["customerId"],
  });
export type OpportunityCreateInput = z.infer<typeof opportunityCreateSchema>;

export const opportunityUpdateSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(2, "Enter a name").max(160),
  description: optionalText(2000),
  estimatedValue: moneySchema.nullable().optional(),
  currency: currencySchema.optional(),
  probability: probabilitySchema.nullable().optional(),
  expectedCloseAt: dateOnlySchema.nullable().optional(),
  ownerId: idSchema.nullable().optional(),
  serviceId: idSchema.nullable().optional(),
  /** null removes the campaign link; omit to leave it unchanged. */
  campaignId: idSchema.nullable().optional(),
});
export type OpportunityUpdateInput = z.infer<typeof opportunityUpdateSchema>;

export const opportunityMoveStageSchema = z.object({ id: idSchema, stage: z.string().trim().min(1).max(60) });
export const opportunityMarkLostSchema = z.object({
  id: idSchema,
  reason: z.string().trim().min(3, "Give a reason").max(500),
});
export const opportunityByIdSchema = byIdSchema;
