import { z } from "zod";
import { idSchema, listQuerySchema } from "./common.js";

// ---- Statuses, priorities and where a ticket came from ----

export const TICKET_STATUSES = ["OPEN", "ASSIGNED", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "ESCALATED", "RESOLVED", "CLOSED", "REOPENED"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
/** Statuses of a ticket that still needs work (counts towards the queue, can be overdue). */
export const OPEN_TICKET_STATUSES = ["OPEN", "ASSIGNED", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "ESCALATED", "REOPENED"] as const;
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  OPEN: "New",
  ASSIGNED: "Assigned",
  IN_PROGRESS: "In progress",
  WAITING_FOR_CUSTOMER: "Waiting for customer",
  ESCALATED: "Escalated",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
  REOPENED: "Reopened",
};

export const TICKET_PRIORITIES = ["LOW", "NORMAL", "HIGH", "CRITICAL"] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export const ticketPrioritySchema = z.enum(TICKET_PRIORITIES);

export const TICKET_SOURCES = ["WALK_IN", "PHONE", "SMS", "WHATSAPP", "EMAIL", "OTHER"] as const;
export type TicketSource = (typeof TICKET_SOURCES)[number];
export const TICKET_SOURCE_LABELS: Record<TicketSource, string> = {
  WALK_IN: "Walk-in",
  PHONE: "Phone call",
  SMS: "SMS",
  WHATSAPP: "WhatsApp",
  EMAIL: "Email",
  OTHER: "Other",
};

/** Starting categories, created the first time an organization uses Support. Edited in Settings → Dropdown lists. */
export const DEFAULT_TICKET_CATEGORIES = [
  "Loan repayment query",
  "Balance or statement request",
  "Complaint",
  "Product enquiry",
  "Change of personal details",
  "Mobile money or payment issue",
  "Other",
];

// ---- Deadlines (SLA) ----

/** Hours from when a ticket is logged (or reopened) until it is due, by priority. */
export const DEFAULT_TICKET_SLA_HOURS: Record<TicketPriority, number> = { CRITICAL: 4, HIGH: 24, NORMAL: 72, LOW: 120 };
const slaHours = z.coerce.number().int("Whole hours only").min(1, "At least 1 hour").max(2160, "At most 90 days (2160 hours)");
export const ticketSlaSchema = z.object({ CRITICAL: slaHours, HIGH: slaHours, NORMAL: slaHours, LOW: slaHours });
export type TicketSla = z.infer<typeof ticketSlaSchema>;

// ---- Inputs ----

export const ticketCreateSchema = z.object({
  subject: z.string().trim().min(3, "Give the ticket a short subject").max(200),
  description: z.string().trim().min(3, "Describe the request").max(5000),
  category: z.string().trim().min(1, "Choose a category").max(100),
  priority: ticketPrioritySchema.default("NORMAL"),
  source: z.enum(TICKET_SOURCES).default("WALK_IN"),
  customerId: idSchema.optional(),
  /** Branch for a ticket with no customer; otherwise the customer's branch is used. */
  branchId: idSchema.optional(),
  assignedToId: idSchema.optional(),
  /** Created from an inbox conversation: links its customer and branch and quotes the latest message. */
  conversationId: idSchema.optional(),
});
export type TicketCreateInput = z.infer<typeof ticketCreateSchema>;

export const TICKET_VIEWS = ["open", "mine", "unassigned", "overdue", "escalated", "closed", "all"] as const;
export const ticketListQuerySchema = listQuerySchema.extend({
  view: z.enum(TICKET_VIEWS).default("open"),
  priority: ticketPrioritySchema.optional(),
  category: z.string().trim().max(100).optional(),
  branchId: idSchema.optional(),
  customerId: idSchema.optional(),
});
export type TicketListQuery = z.infer<typeof ticketListQuerySchema>;

export const ticketUpdateSchema = z.object({
  id: idSchema,
  subject: z.string().trim().min(3).max(200).optional(),
  category: z.string().trim().min(1).max(100).optional(),
  priority: ticketPrioritySchema.optional(),
  /** Set a specific deadline; null clears it. Changing priority without this recalculates the deadline. */
  dueAt: z.coerce.date().nullable().optional(),
});

export const ticketAssignSchema = z.object({ id: idSchema, assignedToId: idSchema.nullable() });

/** Status moves a person makes directly (assigning and escalating have their own actions). */
export const TICKET_STATUS_ACTIONS = ["IN_PROGRESS", "WAITING_FOR_CUSTOMER", "RESOLVED", "CLOSED", "REOPENED"] as const;
export const ticketStatusSchema = z
  .object({
    id: idSchema,
    status: z.enum(TICKET_STATUS_ACTIONS),
    note: z.string().trim().max(2000).optional(),
  })
  .refine((v) => v.status !== "RESOLVED" || (v.note?.length ?? 0) >= 3, { message: "Describe how the request was resolved", path: ["note"] })
  .refine((v) => v.status !== "REOPENED" || (v.note?.length ?? 0) >= 3, { message: "Say why the ticket is being reopened", path: ["note"] });

export const ticketEscalateSchema = z.object({
  id: idSchema,
  assignedToId: idSchema,
  reason: z.string().trim().min(3, "Say why it needs escalating").max(1000),
});

export const ticketCommentSchema = z.object({ id: idSchema, body: z.string().trim().min(1, "Write a note").max(4000) });
