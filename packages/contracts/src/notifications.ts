import { z } from "zod";
import { idSchema, listQuerySchema } from "./common.js";

// Contracts for Notifications. Behaviour: docs/api-contracts.md §5; data: docs/data-dictionary.md §4.

/** Channels a user can choose per notification type. EMAIL is listed but has no provider yet. */
export const NOTIFICATION_CHANNELS = ["IN_APP", "SMS", "EMAIL"] as const;
export type NotificationChannelCode = (typeof NOTIFICATION_CHANNELS)[number];
/** Channels that can actually deliver today. */
export const AVAILABLE_NOTIFICATION_CHANNELS = ["IN_APP", "SMS"] as const;
export const NOTIFICATION_CHANNEL_LABELS: Record<NotificationChannelCode, string> = { IN_APP: "In the CRM", SMS: "SMS", EMAIL: "Email" };

export interface NotificationTypeDefinition {
  label: string;
  description: string;
  group: "Tasks" | "Leads" | "Loans" | "Support" | "Documents" | "Automation";
  /** What a user gets until they change their preferences. */
  defaults: { IN_APP: boolean; SMS: boolean };
  /** In-app can't be turned off (the user must see it in the CRM). */
  inAppRequired?: boolean;
}

/**
 * Every notification the system sends. Titles never contain customer names or identity numbers, because
 * the title is what goes out by SMS; details are shown in the CRM only.
 */
export const NOTIFICATION_TYPES = {
  "task.assigned": {
    label: "Task assigned to you",
    description: "Someone else gives you a task or reassigns one to you.",
    group: "Tasks",
    defaults: { IN_APP: true, SMS: false },
  },
  "task.reminder": {
    label: "Task reminder",
    description: "The reminder time you set on a task arrives.",
    group: "Tasks",
    defaults: { IN_APP: true, SMS: false },
  },
  "lead.assigned": {
    label: "Lead assigned to you",
    description: "A lead is created for you or reassigned to you.",
    group: "Leads",
    defaults: { IN_APP: true, SMS: false },
  },
  "lms.application_updated": {
    label: "Loan application update",
    description: "The loan system approves, declines or disburses an application from your opportunity, or can't accept it.",
    group: "Loans",
    defaults: { IN_APP: true, SMS: false },
  },
  "ticket.assigned": {
    label: "Support ticket assigned to you",
    description: "A ticket is logged for you or reassigned to you.",
    group: "Support",
    defaults: { IN_APP: true, SMS: false },
  },
  "ticket.escalated": {
    label: "Support ticket escalated to you",
    description: "A ticket is escalated to you, with the reason.",
    group: "Support",
    defaults: { IN_APP: true, SMS: true },
    inAppRequired: true,
  },
  "ticket.overdue": {
    label: "Your ticket is past its deadline",
    description: "An open ticket assigned to you misses its deadline.",
    group: "Support",
    defaults: { IN_APP: true, SMS: false },
  },
  "document.rejected": {
    label: "Document you uploaded was rejected",
    description: "A checker rejects a document you uploaded or asks for a new copy.",
    group: "Documents",
    defaults: { IN_APP: true, SMS: false },
  },
  "document.expiring": {
    label: "Document you uploaded expires soon",
    description: "A document you uploaded (e.g. a passport) expires within 30 days.",
    group: "Documents",
    defaults: { IN_APP: true, SMS: false },
  },
  "workflow.alert": {
    label: "Automation alert",
    description: "An automation workflow tells you about something (set up by an administrator).",
    group: "Automation",
    defaults: { IN_APP: true, SMS: false },
  },
  "workflow.approval_requested": {
    label: "Workflow waiting for your approval",
    description: "Someone submits an automation workflow and you can approve it.",
    group: "Automation",
    defaults: { IN_APP: true, SMS: false },
  },
  "workflow.decided": {
    label: "Your workflow was approved or rejected",
    description: "A checker decides on a workflow you submitted.",
    group: "Automation",
    defaults: { IN_APP: true, SMS: false },
  },
  "workflow.run_failed": {
    label: "A workflow you submitted failed",
    description: "A run of your workflow gave up after its retries.",
    group: "Automation",
    defaults: { IN_APP: true, SMS: false },
    inAppRequired: true,
  },
} as const satisfies Record<string, NotificationTypeDefinition>;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;
export const NOTIFICATION_TYPE_CODES = Object.keys(NOTIFICATION_TYPES) as NotificationType[];
export const notificationTypeSchema = z.enum(NOTIFICATION_TYPE_CODES as [NotificationType, ...NotificationType[]]);

/** Delivery of a notification over an outside channel (SMS today). */
export const NOTIFICATION_DELIVERY_STATUSES = ["PENDING", "SENDING", "SENT", "FAILED", "SKIPPED"] as const;
export type NotificationDeliveryStatus = (typeof NOTIFICATION_DELIVERY_STATUSES)[number];
export const NOTIFICATION_DELIVERY_STATUS_LABELS: Record<NotificationDeliveryStatus, string> = {
  PENDING: "Waiting to send",
  SENDING: "Sending",
  SENT: "Sent",
  FAILED: "Failed",
  SKIPPED: "Not sent",
};
/** Attempts per delivery before it is marked FAILED (permanent provider errors fail at once). */
export const NOTIFICATION_MAX_ATTEMPTS = 5;

// ---- Inputs ----

export const NOTIFICATION_VIEWS = ["all", "unread"] as const;
export const notificationListQuerySchema = listQuerySchema.omit({ search: true }).extend({
  view: z.enum(NOTIFICATION_VIEWS).default("all"),
});

export const notificationMarkReadSchema = z.object({ ids: z.array(idSchema).min(1).max(100) });

/** Full preference matrix: one entry per type and channel the user wants to change. */
export const notificationPreferencesSchema = z.object({
  preferences: z
    .array(z.object({ type: notificationTypeSchema, channel: z.enum(AVAILABLE_NOTIFICATION_CHANNELS), enabled: z.boolean() }))
    .min(1)
    .max(NOTIFICATION_TYPE_CODES.length * AVAILABLE_NOTIFICATION_CHANNELS.length),
});
export type NotificationPreferencesInput = z.infer<typeof notificationPreferencesSchema>;

export const notificationDeliveryListQuerySchema = listQuerySchema.omit({ search: true }).extend({
  status: z.enum(["FAILED", "SKIPPED", "PENDING", "SENT"]).default("FAILED"),
});

export const notificationRetrySchema = z.object({ deliveryId: idSchema });
