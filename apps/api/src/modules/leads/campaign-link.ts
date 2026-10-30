import { TRPCError } from "@trpc/server";
import type { Prisma, PrismaClient } from "@prisma/client";
import { canSeeAllBranches } from "../../lib/scope.js";
import type { SessionUser } from "../../trpc/context.js";

// Linking leads, opportunities and bulk sends to campaigns. Read-only lookups on the Campaign table;
// the campaigns module owns campaign changes.

type Db = PrismaClient | Prisma.TransactionClient;
type CampaignStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "SCHEDULED" | "RUNNING" | "PAUSED" | "COMPLETED" | "CANCELLED";

/** Statuses a lead or opportunity may be attributed to (campaigns that were approved at some point). */
export const ATTRIBUTABLE_STATUSES: CampaignStatus[] = ["APPROVED", "SCHEDULED", "RUNNING", "PAUSED", "COMPLETED"];
/** Statuses a bulk send may be linked to. */
export const SENDABLE_STATUSES: CampaignStatus[] = ["APPROVED", "SCHEDULED", "RUNNING"];

const STATUS_WORDS: Record<CampaignStatus, string> = {
  DRAFT: "still a draft",
  PENDING_APPROVAL: "waiting for approval",
  APPROVED: "approved",
  SCHEDULED: "scheduled",
  RUNNING: "running",
  PAUSED: "paused",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
};

/** Campaigns a user may see: all with all-branch access; otherwise organisation-wide ones, their branches', and their own. */
export function campaignVisibility(user: SessionUser): Prisma.CampaignWhereInput {
  if (canSeeAllBranches(user)) return { organizationId: user.organizationId };
  return {
    organizationId: user.organizationId,
    OR: [{ branchId: null }, { branchId: { in: user.branchIds } }, { createdById: user.id }, { ownerId: user.id }],
  };
}

/** Campaigns a lead or opportunity can be attributed to, for pickers (newest first). */
export function attributableCampaignOptions(db: Db, user: SessionUser) {
  return db.campaign.findMany({
    where: { AND: [campaignVisibility(user), { status: { in: ATTRIBUTABLE_STATUSES } }] },
    select: { id: true, name: true, reference: true, status: true },
    orderBy: [{ startsAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
    take: 100,
  });
}

/**
 * Returns the campaign when the user may link a record to it, otherwise throws
 * NOT_FOUND (unknown or out of scope) or BAD_REQUEST (wrong status / ended).
 */
export async function findLinkableCampaign(db: Db, user: SessionUser, campaignId: string, allowed: CampaignStatus[]) {
  const campaign = await db.campaign.findFirst({
    where: { id: campaignId, ...campaignVisibility(user) },
    select: { id: true, name: true, reference: true, status: true, channel: true, endsAt: true, attributionDays: true },
  });
  if (!campaign) throw new TRPCError({ code: "NOT_FOUND", message: "Campaign not found." });
  if (!allowed.includes(campaign.status as CampaignStatus)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `Campaign "${campaign.name}" is ${STATUS_WORDS[campaign.status as CampaignStatus]}, so it can't be used here.` });
  }
  return campaign;
}

/**
 * The most recent campaign SMS this number received within that campaign's attribution window, if any.
 * Used to attribute new leads automatically.
 */
export async function recentCampaignMessage(db: Db, organizationId: string, normalizedPhone: string | null) {
  if (!normalizedPhone) return null;
  const messages = await db.communicationMessage.findMany({
    where: {
      organizationId,
      recipient: normalizedPhone,
      direction: "OUTBOUND",
      status: { in: ["SENT", "DELIVERED", "READ"] },
      broadcast: { campaignId: { not: null } },
      createdAt: { gte: new Date(Date.now() - 366 * 86_400_000) },
    },
    select: {
      sentAt: true,
      createdAt: true,
      broadcast: { select: { campaign: { select: { id: true, name: true, reference: true, status: true, attributionDays: true } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 5,
  });
  for (const m of messages) {
    const campaign = m.broadcast?.campaign;
    if (!campaign || !ATTRIBUTABLE_STATUSES.includes(campaign.status as CampaignStatus)) continue;
    const at = m.sentAt ?? m.createdAt;
    if (Date.now() - at.getTime() <= campaign.attributionDays * 86_400_000) {
      return { campaign: { id: campaign.id, name: campaign.name, reference: campaign.reference }, receivedAt: at };
    }
  }
  return null;
}
