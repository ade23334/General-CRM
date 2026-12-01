import type { Prisma, PrismaClient } from "@prisma/client";
import {
  DEFAULT_TICKET_CATEGORIES,
  DEFAULT_TICKET_SLA_HOURS,
  normalizeMsisdn,
  OPEN_TICKET_STATUSES,
  ticketSlaSchema,
  type TicketPriority,
  type TicketSla,
} from "@mfcrm/contracts";
import { canSeeAllBranches } from "../../lib/scope.js";
import { getOrganizationBranding, organizationIdentity } from "../../lib/organization-branding.js";
import type { SessionUser } from "../../trpc/context.js";
import { isOptedOut, queueMessage } from "../omnichannel/messaging.service.js";

type Db = PrismaClient | Prisma.TransactionClient;

export const SLA_KEY = "support.sla_hours";
export const OPEN_STATUSES = [...OPEN_TICKET_STATUSES];

/**
 * Tickets a user may see: everything with data.all_branches; otherwise tickets in their branches,
 * plus ones they logged or are assigned (e.g. escalated to them from another branch).
 */
export function ticketScope(user: SessionUser): Prisma.SupportTicketWhereInput {
  if (canSeeAllBranches(user)) return { organizationId: user.organizationId };
  return {
    organizationId: user.organizationId,
    OR: [{ branchId: { in: user.branchIds } }, { assignedToId: user.id }, { createdById: user.id }],
  };
}

export async function getSla(db: Db, organizationId: string): Promise<TicketSla> {
  const setting = await db.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key: SLA_KEY } } });
  const parsed = ticketSlaSchema.safeParse(setting?.value);
  return parsed.success ? parsed.data : DEFAULT_TICKET_SLA_HOURS;
}

export const dueFrom = (start: Date, priority: TicketPriority, sla: TicketSla) => new Date(start.getTime() + sla[priority] * 3_600_000);

/** Active ticket categories. Creates the default list the first time an organization uses Support. */
export async function ticketCategories(db: Db, organizationId: string) {
  const any = await db.lookupValue.count({ where: { organizationId, listKey: "TICKET_CATEGORY" } });
  if (any === 0) {
    await db.lookupValue.createMany({
      data: DEFAULT_TICKET_CATEGORIES.map((label, i) => ({
        organizationId,
        listKey: "TICKET_CATEGORY",
        code: label.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, ""),
        label,
        sortOrder: i,
      })),
      skipDuplicates: true,
    });
  }
  const rows = await db.lookupValue.findMany({
    where: { organizationId, listKey: "TICKET_CATEGORY", isActive: true },
    select: { label: true },
    orderBy: [{ sortOrder: "asc" }, { label: "asc" }],
  });
  return rows.map((r) => r.label);
}

const person = (u: { firstName: string; lastName: string } | null) => (u ? `${u.firstName.trim()} ${u.lastName.trim()}` : null);
const customerName = (c: { customerType: string; businessName: string | null; firstName: string | null; lastName: string | null }) =>
  (c.customerType === "BUSINESS" ? c.businessName : [c.firstName, c.lastName].filter(Boolean).join(" ")) || c.businessName || "Customer";

export const ticketInclude = {
  customer: { select: { id: true, reference: true, customerType: true, firstName: true, lastName: true, businessName: true, primaryPhone: true } },
  branch: { select: { id: true, name: true } },
  assignedTo: { select: { id: true, firstName: true, lastName: true } },
  createdBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.SupportTicketInclude;
type TicketRow = Prisma.SupportTicketGetPayload<{ include: typeof ticketInclude }>;

export function toTicketItem(t: TicketRow, now = new Date()) {
  const open = (OPEN_STATUSES as string[]).includes(t.status);
  return {
    id: t.id,
    reference: t.reference,
    subject: t.subject,
    description: t.description,
    category: t.category,
    status: t.status,
    priority: t.priority,
    source: t.source,
    dueAt: t.dueAt,
    overdue: open && !!t.dueAt && t.dueAt < now,
    /** Resolved on or before the deadline; null while open or with no deadline. */
    metDeadline: t.resolvedAt && t.dueAt ? t.resolvedAt <= t.dueAt : null,
    firstResponseAt: t.firstResponseAt,
    resolvedAt: t.resolvedAt,
    closedAt: t.closedAt,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    customer: t.customer ? { id: t.customer.id, reference: t.customer.reference, name: customerName(t.customer), phone: t.customer.primaryPhone } : null,
    branch: t.branch,
    assignedTo: t.assignedTo ? { id: t.assignedTo.id, name: person(t.assignedTo)! } : null,
    createdBy: { id: t.createdBy.id, name: person(t.createdBy)! },
  };
}
export type TicketItem = ReturnType<typeof toTicketItem>;

/**
 * Texts the customer about their ticket (logged / resolved). Never throws: a missing phone or an
 * opt-out just means no SMS, and the outcome is returned so it can be shown and audited.
 */
export async function notifyCustomer(
  db: PrismaClient,
  user: SessionUser,
  ticket: { id: string; reference: string; branchId: string | null; dueAt: Date | null; customerId: string | null },
  kind: "created" | "resolved",
): Promise<{ sent: boolean; reason?: string }> {
  try {
    if (!ticket.customerId) return { sent: false, reason: "No customer linked" };
    const customer = await db.customer.findFirst({
      where: { id: ticket.customerId, organizationId: user.organizationId, deletedAt: null },
      select: { id: true, customerType: true, firstName: true, businessName: true, primaryPhone: true, normalizedPhone: true },
    });
    // The same number format the messaging system and the opt-out list use.
    const phone = normalizeMsisdn(customer?.primaryPhone ?? customer?.normalizedPhone ?? "");
    if (!customer || !phone) return { sent: false, reason: "Customer has no valid phone number" };
    if (await isOptedOut(db, user.organizationId, "SMS", phone)) return { sent: false, reason: "Customer opted out of SMS" };

    const [org, branding] = await Promise.all([
      db.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { name: true, timezone: true } }),
      getOrganizationBranding(db, user.organizationId),
    ]);
    const brand = organizationIdentity(org.name, branding).brandName;
    const greeting = customer.customerType === "BUSINESS" ? "Hello" : `Hello ${customer.firstName?.trim() || ""}`.trim();
    const by = ticket.dueAt
      ? new Intl.DateTimeFormat("en-GB", { timeZone: org.timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(ticket.dueAt)
      : null;
    const body =
      kind === "created"
        ? `${greeting}, we have received your request (ref ${ticket.reference}).${by ? ` We will get back to you by ${by}.` : ""} ${brand}`
        : `${greeting}, your request ${ticket.reference} has been resolved. If you still need help, reply to this message. ${brand}`;
    await queueMessage(db, {
      organizationId: user.organizationId,
      channel: "SMS",
      to: phone,
      body,
      senderUserId: user.id,
      customerId: customer.id,
      branchId: ticket.branchId,
    });
    return { sent: true };
  } catch (err) {
    console.error({ msg: "Ticket SMS failed", ticketId: ticket.id, err });
    return { sent: false, reason: "The SMS couldn't be queued" };
  }
}
