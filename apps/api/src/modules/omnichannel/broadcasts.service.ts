import { TRPCError } from "@trpc/server";
import { Prisma, type PrismaClient } from "@prisma/client";
import {
  DEFAULT_BULK_APPROVAL_THRESHOLD,
  audienceSchema,
  normalizeMsisdn,
  renderTemplate,
  smsSegments,
  type Audience,
  type TemplateValues,
} from "@mfcrm/contracts";
import { prisma } from "../../lib/prisma.js";
import { computeEffectivePermissions, grantedCodes, permissionSourcesInclude } from "../auth/permissions.js";
import { registerDispatcherTask } from "./dispatcher.js";

/**
 * Bulk SMS (broadcasts): audience resolution, message rendering and the background engine that expands
 * scheduled broadcasts into queued messages and tracks their progress. The dispatcher sends the messages.
 */

type Db = PrismaClient | Prisma.TransactionClient;

export const THRESHOLD_KEY = "omnichannel.bulk_approval_threshold";
/** Hard cap on a single broadcast's audience, to keep expansion bounded. */
export const MAX_RECIPIENTS = 50_000;
const CHUNK = 500;
/** totalRecipients is set to this while a broadcast is being expanded, so progress tracking waits for it. */
const EXPANDING = -1;

export interface AudienceScope {
  organizationId: string;
  allBranches: boolean;
  branchIds: string[];
}

export interface Recipient {
  address: string;
  customerId: string | null;
  leadId: string | null;
  branchId: string | null;
  values: TemplateValues;
}

export interface ResolvedAudience {
  recipients: Recipient[];
  invalid: number;
  optedOut: number;
  duplicates: number;
  /** True when the audience was larger than MAX_RECIPIENTS and was cut off. */
  truncated: boolean;
}

export async function getApprovalThreshold(db: Db, organizationId: string) {
  const s = await db.systemSetting.findUnique({ where: { organizationId_key: { organizationId, key: THRESHOLD_KEY } } });
  const v = typeof s?.value === "number" ? s.value : Number(s?.value);
  return Number.isInteger(v) && v > 0 ? v : DEFAULT_BULK_APPROVAL_THRESHOLD;
}

/** Branches a broadcast may target: the requested ones within the user's scope (empty = all they can see). */
export function targetBranches(scope: AudienceScope, requested: string[]): string[] | null {
  if (scope.allBranches) return requested.length ? requested : null; // null = no branch filter
  if (requested.length === 0) return scope.branchIds;
  const allowed = requested.filter((b) => scope.branchIds.includes(b));
  if (allowed.length === 0) throw new TRPCError({ code: "FORBIDDEN", message: "You can only send to your own branches." });
  return allowed;
}

const personName = (first?: string | null, last?: string | null) => [first?.trim(), last?.trim()].filter(Boolean).join(" ");

/** Resolves an audience to de-duplicated, valid, opted-in recipients with their template values. */
export async function resolveAudience(db: Db, scope: AudienceScope, rawAudience: Audience): Promise<ResolvedAudience> {
  const audience = audienceSchema.parse(rawAudience);
  const branches = targetBranches(scope, audience.branchIds);
  const branchFilter = branches ? { branchId: { in: branches } } : {};
  const org = await db.organization.findUniqueOrThrow({ where: { id: scope.organizationId }, select: { name: true } });

  type Row = { phone: string | null; customerId: string | null; leadId: string | null; branchId: string | null; values: TemplateValues };
  const rows: Row[] = [];
  let truncated = false;

  if (audience.source === "CUSTOMERS") {
    const customers = await db.customer.findMany({
      where: {
        organizationId: scope.organizationId,
        deletedAt: null,
        ...branchFilter,
        status: audience.customerStatuses.length ? { in: audience.customerStatuses } : { notIn: ["ARCHIVED"] },
        ...(audience.customerTypes.length ? { customerType: { in: audience.customerTypes } } : {}),
        ...(audience.tagIds.length ? { tags: { some: { tagId: { in: audience.tagIds } } } } : {}),
        ...(audience.hasOverdueLoan ? { loanSnapshots: { some: { overdueAmount: { gt: 0 } } } } : {}),
      },
      select: {
        id: true,
        reference: true,
        customerType: true,
        firstName: true,
        lastName: true,
        businessName: true,
        primaryPhone: true,
        normalizedPhone: true,
        branchId: true,
        branch: { select: { name: true, phone: true } },
        owner: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "asc" },
      take: MAX_RECIPIENTS + 1,
    });
    truncated = customers.length > MAX_RECIPIENTS;
    for (const c of customers.slice(0, MAX_RECIPIENTS)) {
      const full = c.customerType === "BUSINESS" ? c.businessName ?? personName(c.firstName, c.lastName) : personName(c.firstName, c.lastName);
      rows.push({
        phone: c.normalizedPhone ?? c.primaryPhone,
        customerId: c.id,
        leadId: null,
        branchId: c.branchId,
        values: {
          first_name: c.firstName ?? c.businessName ?? "",
          last_name: c.lastName ?? "",
          full_name: full,
          reference: c.reference,
          branch: c.branch.name,
          branch_phone: c.branch.phone ?? "",
          officer: c.owner ? personName(c.owner.firstName, c.owner.lastName) : "",
          institution: org.name,
        },
      });
    }
  } else {
    const leads = await db.lead.findMany({
      where: {
        organizationId: scope.organizationId,
        deletedAt: null,
        ...branchFilter,
        status: audience.leadStatuses.length ? { in: audience.leadStatuses } : { notIn: ["CONVERTED", "LOST", "DISQUALIFIED"] },
        ...(audience.serviceIds.length ? { serviceId: { in: audience.serviceIds } } : {}),
      },
      select: {
        id: true,
        reference: true,
        firstName: true,
        lastName: true,
        businessName: true,
        phone: true,
        normalizedPhone: true,
        branchId: true,
        branch: { select: { name: true, phone: true } },
        owner: { select: { firstName: true, lastName: true } },
      },
      orderBy: { createdAt: "asc" },
      take: MAX_RECIPIENTS + 1,
    });
    truncated = leads.length > MAX_RECIPIENTS;
    for (const l of leads.slice(0, MAX_RECIPIENTS)) {
      rows.push({
        phone: l.normalizedPhone ?? l.phone,
        customerId: null,
        leadId: l.id,
        branchId: l.branchId,
        values: {
          first_name: l.firstName,
          last_name: l.lastName,
          full_name: l.businessName?.trim() || personName(l.firstName, l.lastName),
          reference: l.reference,
          branch: l.branch.name,
          branch_phone: l.branch.phone ?? "",
          officer: l.owner ? personName(l.owner.firstName, l.owner.lastName) : "",
          institution: org.name,
        },
      });
    }
  }

  for (const n of audience.extraNumbers) {
    if (!n.trim()) continue;
    rows.push({ phone: n, customerId: null, leadId: null, branchId: null, values: { institution: org.name } });
  }

  let invalid = 0;
  let duplicates = 0;
  const byAddress = new Map<string, Recipient>();
  for (const r of rows) {
    const address = normalizeMsisdn(r.phone);
    if (!address) {
      invalid += 1;
      continue;
    }
    if (byAddress.has(address)) {
      duplicates += 1;
      continue;
    }
    byAddress.set(address, { address, customerId: r.customerId, leadId: r.leadId, branchId: r.branchId, values: r.values });
  }

  // Drop opted-out numbers (checked again by the dispatcher at send time).
  const addresses = [...byAddress.keys()];
  let optedOut = 0;
  for (let i = 0; i < addresses.length; i += 1000) {
    const out = await db.channelConsent.findMany({
      where: { organizationId: scope.organizationId, channel: "SMS", status: "OPTED_OUT", address: { in: addresses.slice(i, i + 1000) } },
      select: { address: true },
    });
    for (const o of out) {
      if (byAddress.delete(o.address)) optedOut += 1;
    }
  }

  return { recipients: [...byAddress.values()], invalid, optedOut, duplicates, truncated };
}

/** The message body for a broadcast: free text, or an active SMS template's body. */
export async function resolveBody(db: Db, organizationId: string, input: { body?: string; templateId?: string }) {
  if (input.templateId) {
    const template = await db.messageTemplate.findFirst({ where: { id: input.templateId, organizationId, channel: "SMS", isActive: true } });
    if (!template) throw new TRPCError({ code: "NOT_FOUND", message: "Template not found or inactive." });
    return { body: input.body ?? template.body, templateId: template.id };
  }
  return { body: input.body!, templateId: null };
}

export function summarise(resolved: ResolvedAudience, body: string) {
  let maxSegments = 1;
  let totalSegments = 0;
  for (const r of resolved.recipients) {
    const s = smsSegments(renderTemplate(body, r.values)).segments;
    totalSegments += s;
    if (s > maxSegments) maxSegments = s;
  }
  return {
    total: resolved.recipients.length,
    invalid: resolved.invalid,
    optedOut: resolved.optedOut,
    duplicates: resolved.duplicates,
    truncated: resolved.truncated,
    segmentsPerMessage: maxSegments,
    estimatedSegments: totalSegments,
  };
}

/** Scope of the broadcast's creator, for re-resolving its audience in the background. */
async function scopeOfUser(userId: string): Promise<AudienceScope> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { ...permissionSourcesInclude(), branchAccess: { select: { branchId: true } } },
  });
  const codes = grantedCodes(computeEffectivePermissions(user));
  const branchIds = new Set(user.branchAccess.map((b) => b.branchId));
  if (user.branchId) branchIds.add(user.branchId);
  return { organizationId: user.organizationId, allBranches: codes.includes("data.all_branches"), branchIds: [...branchIds] };
}

/** Creates any missing SMS conversations for these recipients and returns address → conversation id. */
async function ensureConversations(organizationId: string, recipients: Recipient[], names: Map<string, string>) {
  await prisma.conversation.createMany({
    data: recipients.map((r) => ({
      organizationId,
      channel: "SMS" as const,
      address: r.address,
      displayName: names.get(r.address) || null,
      customerId: r.customerId,
      leadId: r.leadId,
      branchId: r.branchId,
    })),
    skipDuplicates: true,
  });
  const rows = await prisma.conversation.findMany({
    where: { organizationId, channel: "SMS", address: { in: recipients.map((r) => r.address) } },
    select: { id: true, address: true },
  });
  return new Map(rows.map((r) => [r.address, r.id]));
}

const systemAudit = (organizationId: string, action: string, entityId: string, metadata?: Prisma.InputJsonValue, severity: "INFO" | "WARNING" = "INFO") =>
  prisma.auditEvent.create({ data: { organizationId, action, entityType: "Broadcast", entityId, severity, metadata } });

/** Expands a broadcast that this instance has just claimed (status SENDING, totalRecipients = EXPANDING). */
async function expand(broadcastId: string) {
  const b = await prisma.broadcast.findUniqueOrThrow({ where: { id: broadcastId } });
  const scope = await scopeOfUser(b.createdById);
  const resolved = await resolveAudience(prisma, scope, b.audience as unknown as Audience);
  const now = new Date();
  let queued = 0;

  for (let i = 0; i < resolved.recipients.length; i += CHUNK) {
    // Stop if someone cancelled while we were expanding.
    const current = await prisma.broadcast.findUnique({ where: { id: broadcastId }, select: { status: true } });
    if (current?.status !== "SENDING") return;

    const chunk = resolved.recipients.slice(i, i + CHUNK);
    const names = new Map(chunk.map((r) => [r.address, r.values.full_name ?? ""]));
    const conversations = await ensureConversations(b.organizationId, chunk, names);
    const data = chunk.map((r) => {
      const body = renderTemplate(b.body, r.values);
      return {
        organizationId: b.organizationId,
        channel: "SMS" as const,
        direction: "OUTBOUND" as const,
        status: "QUEUED" as const,
        recipient: r.address,
        body,
        senderUserId: b.createdById,
        customerId: r.customerId,
        leadId: r.leadId,
        conversationId: conversations.get(r.address) ?? null,
        templateId: b.templateId,
        broadcastId: b.id,
        segments: smsSegments(body).segments,
        nextAttemptAt: now,
      };
    });
    await prisma.communicationMessage.createMany({ data });
    queued += data.length;
  }

  // Bulk sends don't touch conversation previews or unread counts, so inboxes stay quiet.
  await prisma.broadcast.update({
    where: { id: broadcastId },
    data: { totalRecipients: queued, skippedCount: resolved.invalid + resolved.optedOut + resolved.duplicates },
  });
  await systemAudit(b.organizationId, "broadcast.started", b.id, {
    recipients: queued,
    skipped: { invalid: resolved.invalid, optedOut: resolved.optedOut, duplicates: resolved.duplicates },
    truncated: resolved.truncated,
  });
}

/** A campaign whose first send starts moves from APPROVED/SCHEDULED to RUNNING (guarded, so only once). */
async function markCampaignRunning(broadcastId: string) {
  const b = await prisma.broadcast.findUnique({ where: { id: broadcastId }, select: { campaignId: true, organizationId: true } });
  if (!b?.campaignId) return;
  const started = await prisma.campaign.updateMany({ where: { id: b.campaignId, status: { in: ["APPROVED", "SCHEDULED"] } }, data: { status: "RUNNING" } });
  if (started.count === 1) {
    await prisma.auditEvent.create({
      data: { organizationId: b.organizationId, action: "campaign.started", entityType: "Campaign", entityId: b.campaignId, metadata: { trigger: "first_bulk_send", broadcastId } },
    });
  }
}

/** Starts due scheduled broadcasts. Claiming is atomic, so only one API instance expands each. */
async function startDue() {
  const due = await prisma.broadcast.findMany({
    where: { status: "SCHEDULED", OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }] },
    select: { id: true, organizationId: true },
    orderBy: { scheduledAt: "asc" },
    take: 2,
  });
  for (const b of due) {
    const claimed = await prisma.broadcast.updateMany({
      where: { id: b.id, status: "SCHEDULED" },
      data: { status: "SENDING", startedAt: new Date(), totalRecipients: EXPANDING },
    });
    if (claimed.count === 0) continue;
    try {
      await markCampaignRunning(b.id);
      await expand(b.id);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Expansion failed";
      await prisma.broadcast.update({ where: { id: b.id }, data: { status: "FAILED", rejectedReason: `Failed to start: ${reason}`.slice(0, 500), totalRecipients: 0 } });
      await prisma.communicationMessage.updateMany({ where: { broadcastId: b.id, status: "QUEUED" }, data: { status: "CANCELLED", errorMessage: "Broadcast failed to start" } });
      await systemAudit(b.organizationId, "broadcast.failed", b.id, { reason: reason.slice(0, 200) }, "WARNING");
      console.error({ msg: "broadcast expansion failed", broadcastId: b.id, error: reason });
    }
  }
}

/** Live message counts for broadcasts, by status. */
export async function messageCounts(broadcastIds: string[]) {
  const counts = new Map<string, Record<string, number>>();
  if (broadcastIds.length === 0) return counts;
  const rows = await prisma.communicationMessage.groupBy({ by: ["broadcastId", "status"], where: { broadcastId: { in: broadcastIds } }, _count: true });
  for (const r of rows) {
    const m = counts.get(r.broadcastId!) ?? {};
    m[r.status] = r._count;
    counts.set(r.broadcastId!, m);
  }
  return counts;
}

export const sentOf = (c: Record<string, number>) => (c.SENT ?? 0) + (c.DELIVERED ?? 0) + (c.READ ?? 0);
export const deliveredOf = (c: Record<string, number>) => (c.DELIVERED ?? 0) + (c.READ ?? 0);

/** Refreshes counters of sending broadcasts and completes those with nothing left in the queue. */
async function trackProgress() {
  const sending = await prisma.broadcast.findMany({
    where: { status: "SENDING", totalRecipients: { gte: 0 } },
    select: { id: true, organizationId: true, totalRecipients: true },
    take: 20,
  });
  if (sending.length === 0) return;
  const counts = await messageCounts(sending.map((b) => b.id));
  for (const b of sending) {
    const c = counts.get(b.id) ?? {};
    const queued = c.QUEUED ?? 0;
    const done = queued === 0;
    await prisma.broadcast.update({
      where: { id: b.id },
      data: {
        sentCount: sentOf(c),
        deliveredCount: deliveredOf(c),
        failedCount: c.FAILED ?? 0,
        ...(done ? { status: "COMPLETED", completedAt: new Date() } : {}),
      },
    });
    if (done) {
      await systemAudit(b.organizationId, "broadcast.completed", b.id, { sent: sentOf(c), delivered: deliveredOf(c), failed: c.FAILED ?? 0, cancelled: c.CANCELLED ?? 0 });
    }
  }
}

registerDispatcherTask("broadcasts", async () => {
  await startDue();
  await trackProgress();
});
