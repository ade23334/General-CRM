import { z } from "zod";
import { idSchema } from "./common.js";
import { audienceSchema } from "./omnichannel.js";

/** Bulk SMS (broadcast) contracts. */

export const BROADCAST_STATUSES = ["DRAFT", "PENDING_APPROVAL", "SCHEDULED", "SENDING", "COMPLETED", "CANCELLED", "FAILED"] as const;
export type BroadcastStatusValue = (typeof BROADCAST_STATUSES)[number];

export const BROADCAST_STATUS_LABELS: Record<BroadcastStatusValue, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Pending approval",
  SCHEDULED: "Scheduled",
  SENDING: "Sending",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  FAILED: "Failed",
};

/** Default number of recipients above which a bulk send needs a second person's approval. */
export const DEFAULT_BULK_APPROVAL_THRESHOLD = 100;

const messageFields = {
  body: z
    .string()
    .trim()
    .max(1600, "Keep bulk messages under 1,600 characters (10 SMS parts)")
    .optional()
    .transform((s) => (s ? s : undefined)),
  templateId: idSchema.optional(),
};

const needsMessage = (v: { body?: string; templateId?: string }) => !!v.body || !!v.templateId;
const needsMessageError = { message: "Write a message or choose a template", path: ["body"] };

export const broadcastPreviewSchema = z.object({ audience: audienceSchema, ...messageFields }).refine(needsMessage, needsMessageError);
export type BroadcastPreviewInput = z.infer<typeof broadcastPreviewSchema>;

export const broadcastCreateSchema = z
  .object({
    name: z.string().trim().min(3, "Give the send a name").max(120),
    channel: z.literal("SMS").default("SMS"),
    audience: audienceSchema,
    ...messageFields,
    /** Omit to send as soon as possible (after approval, if needed). */
    scheduledAt: z.coerce.date().optional(),
    /** Link to an approved campaign; such sends need no extra bulk approval. */
    campaignId: idSchema.optional(),
  })
  .refine(needsMessage, needsMessageError)
  .refine((v) => !v.scheduledAt || v.scheduledAt.getTime() > Date.now() - 60_000, { message: "The scheduled time must be in the future", path: ["scheduledAt"] });
export type BroadcastCreateInput = z.infer<typeof broadcastCreateSchema>;

export const broadcastListSchema = z.object({
  status: z.enum(BROADCAST_STATUSES).optional(),
  campaignId: idSchema.optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});

export const broadcastGetSchema = z.object({
  id: idSchema,
  recipientsPage: z.number().int().min(1).default(1),
  recipientsPageSize: z.number().int().min(1).max(100).default(25),
  recipientsStatus: z.enum(["QUEUED", "SENT", "DELIVERED", "READ", "FAILED", "CANCELLED"]).optional(),
});

export const broadcastRejectSchema = z.object({ id: idSchema, reason: z.string().trim().min(3, "Give a reason").max(500) });

export const bulkApprovalThresholdSchema = z.object({ threshold: z.number().int().min(1).max(1_000_000) });
