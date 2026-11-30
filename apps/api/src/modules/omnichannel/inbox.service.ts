import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { formatMsisdn, WHATSAPP_WINDOW_HOURS, type TemplateValues } from "@mfcrm/contracts";
import { branchScope, canSeeAllBranches } from "../../lib/scope.js";
import { getOrganizationBranding, organizationIdentity } from "../../lib/organization-branding.js";
import type { SessionUser } from "../../trpc/context.js";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Conversations a user may see: everything with data.all_branches; otherwise threads in their branches,
 * threads assigned to them, and unlinked threads without a branch (new inbound numbers nobody owns yet).
 */
export function conversationScope(user: SessionUser): Prisma.ConversationWhereInput {
  if (canSeeAllBranches(user)) return { organizationId: user.organizationId };
  return {
    organizationId: user.organizationId,
    OR: [{ branchId: { in: user.branchIds } }, { assignedToId: user.id }, { branchId: null }],
  };
}

export async function findConversation(db: Db, user: SessionUser, id: string) {
  const c = await db.conversation.findFirst({ where: { AND: [{ id }, conversationScope(user)] } });
  if (!c) throw new TRPCError({ code: "NOT_FOUND", message: "Conversation not found." });
  return c;
}

export const conversationInclude = {
  customer: { select: { id: true, reference: true, customerType: true, firstName: true, lastName: true, businessName: true } },
  lead: { select: { id: true, reference: true, firstName: true, lastName: true, businessName: true } },
  assignedTo: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.ConversationInclude;

type ConversationRow = Prisma.ConversationGetPayload<{ include: typeof conversationInclude }>;

const person = (p: { firstName?: string | null; lastName?: string | null }) => [p.firstName?.trim(), p.lastName?.trim()].filter(Boolean).join(" ");

export function contactOf(c: Pick<ConversationRow, "customer" | "lead">) {
  if (c.customer) {
    const name = (c.customer.customerType === "BUSINESS" ? c.customer.businessName : person(c.customer)) || person(c.customer) || "Customer";
    return { kind: "customer" as const, id: c.customer.id, reference: c.customer.reference, name };
  }
  if (c.lead) return { kind: "lead" as const, id: c.lead.id, reference: c.lead.reference, name: c.lead.businessName?.trim() || person(c.lead) };
  return null;
}

export const windowOpen = (lastInboundAt: Date | null) => !!lastInboundAt && Date.now() - lastInboundAt.getTime() < WHATSAPP_WINDOW_HOURS * 3600_000;

export function toConversationItem(c: ConversationRow, optedOut: boolean) {
  const contact = contactOf(c);
  return {
    id: c.id,
    channel: c.channel as "SMS" | "WHATSAPP",
    address: c.address,
    displayAddress: formatMsisdn(c.address),
    name: contact?.name ?? c.displayName ?? null,
    contact,
    status: c.status,
    unreadCount: c.unreadCount,
    lastMessageAt: c.lastMessageAt,
    lastInboundAt: c.lastInboundAt,
    preview: c.lastMessagePreview,
    assignedTo: c.assignedTo ? { id: c.assignedTo.id, name: person(c.assignedTo) } : null,
    windowOpen: c.channel === "WHATSAPP" ? windowOpen(c.lastInboundAt) : true,
    optedOut,
  };
}

/** Opted-out addresses among the given (channel, address) pairs. */
export async function optedOutSet(db: Db, organizationId: string, pairs: { channel: string; address: string }[]) {
  if (pairs.length === 0) return new Set<string>();
  const rows = await db.channelConsent.findMany({
    where: { organizationId, status: "OPTED_OUT", OR: pairs.map((p) => ({ channel: p.channel as "SMS" | "WHATSAPP", address: p.address })) },
    select: { channel: true, address: true },
  });
  return new Set(rows.map((r) => `${r.channel}:${r.address}`));
}

/** Template variable values for the contact linked to a conversation (or a given customer/lead). */
export async function templateValuesFor(db: Db, organizationId: string, link: { customerId?: string | null; leadId?: string | null }): Promise<TemplateValues> {
  const org = await db.organization.findUnique({ where: { id: organizationId }, select: { name: true } });
  const branding = await getOrganizationBranding(db, organizationId);
  const base: TemplateValues = { institution: organizationIdentity(org?.name ?? "", branding).brandName };
  const select = {
    reference: true,
    firstName: true,
    lastName: true,
    businessName: true,
    branch: { select: { name: true, phone: true } },
    owner: { select: { firstName: true, lastName: true } },
  } as const;
  if (link.customerId) {
    const c = await db.customer.findFirst({ where: { id: link.customerId, organizationId }, select: { ...select, customerType: true } });
    if (c) {
      const full = (c.customerType === "BUSINESS" ? c.businessName : person(c)) || person(c);
      return { ...base, first_name: c.firstName ?? c.businessName ?? "", last_name: c.lastName ?? "", full_name: full, reference: c.reference, branch: c.branch.name, branch_phone: c.branch.phone ?? "", officer: c.owner ? person(c.owner) : "" };
    }
  }
  if (link.leadId) {
    const l = await db.lead.findFirst({ where: { id: link.leadId, organizationId }, select });
    if (l) {
      return { ...base, first_name: l.firstName, last_name: l.lastName, full_name: l.businessName?.trim() || person(l), reference: l.reference, branch: l.branch.name, branch_phone: l.branch.phone ?? "", officer: l.owner ? person(l.owner) : "" };
    }
  }
  return base;
}

/** "+260 97 *** 4567" — enough to identify a thread in the audit log without storing the full number. */
export const maskAddress = (address: string) => {
  const f = formatMsisdn(address);
  return f.length > 8 ? `${f.slice(0, 7)} *** ${address.slice(-4)}` : "***";
};
