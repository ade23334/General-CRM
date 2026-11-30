import { z } from "zod";
import { byIdSchema, currencySchema, idSchema, listQuerySchema, moneySchema } from "./common.js";
import { audienceSchema } from "./omnichannel.js";

export const CAMPAIGN_OBJECTIVES = ["LEAD_GENERATION", "CROSS_SELL", "REACTIVATION", "AWARENESS", "PAYMENT_REMINDER"] as const;
export type CampaignObjectiveValue = (typeof CAMPAIGN_OBJECTIVES)[number];

export const CAMPAIGN_OBJECTIVE_INFO: Record<CampaignObjectiveValue, { label: string; description: string }> = {
  LEAD_GENERATION: { label: "Lead generation", description: "Find new prospects for a service." },
  CROSS_SELL: { label: "Cross-sell", description: "Offer another service to existing customers." },
  REACTIVATION: { label: "Reactivation", description: "Win back dormant or inactive customers." },
  AWARENESS: { label: "Awareness", description: "Tell people about the institution, a branch or an offer." },
  PAYMENT_REMINDER: { label: "Payment reminders", description: "Nudge customers with upcoming or overdue repayments." },
};

export const CAMPAIGN_STATUSES = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "SCHEDULED", "RUNNING", "PAUSED", "COMPLETED", "CANCELLED"] as const;
export type CampaignStatusValue = (typeof CAMPAIGN_STATUSES)[number];
export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatusValue, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Awaiting approval",
  APPROVED: "Approved",
  SCHEDULED: "Scheduled",
  RUNNING: "Running",
  PAUSED: "Paused",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};
/** Statuses in which the campaign is "live" (can send waves, appears in pickers). */
export const ACTIVE_CAMPAIGN_STATUSES: CampaignStatusValue[] = ["APPROVED", "SCHEDULED", "RUNNING"];

export const CAMPAIGN_CHANNELS = ["SMS", "WHATSAPP", "OTHER"] as const;
export type CampaignChannelValue = (typeof CAMPAIGN_CHANNELS)[number];
export const CAMPAIGN_CHANNEL_LABELS: Record<CampaignChannelValue, string> = { SMS: "SMS", WHATSAPP: "WhatsApp", OTHER: "Offline" };

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((s) => (s ? s : undefined));

const campaignFields = {
  name: z.string().trim().min(3, "Give the campaign a name").max(120),
  description: optionalText(2000),
  objective: z.enum(CAMPAIGN_OBJECTIVES),
  channel: z.enum(CAMPAIGN_CHANNELS),
  medium: optionalText(80),
  serviceId: idSchema.optional().nullable(),
  branchId: idSchema.optional().nullable(),
  ownerId: idSchema.optional().nullable(),
  startsAt: z.coerce.date(),
  endsAt: z.coerce.date(),
  budget: moneySchema.optional().nullable(),
  currency: currencySchema.optional(),
  targetLeads: z.number().int().min(0).max(1_000_000).optional().nullable(),
  targetConversions: z.number().int().min(0).max(1_000_000).optional().nullable(),
  attributionDays: z.number().int().min(1).max(180).default(30),
  audience: audienceSchema.optional().nullable(),
  messageBody: optionalText(1600),
  templateId: idSchema.optional().nullable(),
};

type CampaignShape = { channel: CampaignChannelValue; medium?: string; startsAt: Date; endsAt: Date };
const refineCampaign = <T extends CampaignShape>(v: T, ctx: z.RefinementCtx) => {
  if (v.endsAt < v.startsAt) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "The end date must be on or after the start date" });
  if (v.channel === "OTHER" && !v.medium) ctx.addIssue({ code: "custom", path: ["medium"], message: "Say how the campaign reaches people (radio, roadshow…)" });
};

export const campaignInputSchema = z.object(campaignFields).superRefine(refineCampaign);
export type CampaignInput = z.infer<typeof campaignInputSchema>;
export const campaignUpdateSchema = z.object({ id: idSchema, ...campaignFields }).superRefine(refineCampaign);

export const campaignListSchema = listQuerySchema.extend({
  /** "ACTIVE" = approved, scheduled, running or paused. */
  status: z.union([z.enum(CAMPAIGN_STATUSES), z.literal("ACTIVE")]).optional(),
  objective: z.enum(CAMPAIGN_OBJECTIVES).optional(),
  channel: z.enum(CAMPAIGN_CHANNELS).optional(),
});

export const campaignActionSchema = byIdSchema;
export const campaignRejectSchema = z.object({ id: idSchema, reason: z.string().trim().min(3, "Give a reason").max(500) });
export const campaignSpendSchema = z.object({ id: idSchema, actualSpend: moneySchema });
