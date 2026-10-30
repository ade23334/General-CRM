import { Prisma, type PrismaClient } from "@prisma/client";
import { canSeeAllBranches } from "../../lib/scope.js";
import { money } from "../../lib/records.js";
import type { SessionUser } from "../../trpc/context.js";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Campaigns a user can see: everything with data.all_branches; otherwise campaigns for their branches,
 * org-wide campaigns (no branch), and ones they created or own.
 */
export function campaignScope(user: SessionUser): Prisma.CampaignWhereInput {
  if (canSeeAllBranches(user)) return { organizationId: user.organizationId };
  return {
    organizationId: user.organizationId,
    OR: [{ branchId: { in: user.branchIds } }, { branchId: null }, { createdById: user.id }, { ownerId: user.id }],
  };
}

const OUTBOUND_SENT = ["SENT", "DELIVERED", "READ"];
const zero = () => new Prisma.Decimal(0);
const ratio = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

/** Per-campaign headline numbers for list rows (one grouped query per source for the whole page). */
export async function rowMetrics(db: Db, campaigns: { id: string; currency: string | null; actualSpend: Prisma.Decimal | null }[]) {
  const ids = campaigns.map((c) => c.id);
  const result = new Map(ids.map((id) => [id, { delivered: 0, sent: 0, leads: 0, conversions: 0, wonValue: zero(), roi: null as number | null }]));
  if (ids.length === 0) return result;

  const [broadcasts, leads, opps] = await Promise.all([
    db.broadcast.findMany({ where: { campaignId: { in: ids } }, select: { id: true, campaignId: true } }),
    db.lead.groupBy({ by: ["campaignId", "status"], where: { campaignId: { in: ids }, deletedAt: null }, _count: true }),
    db.opportunity.groupBy({ by: ["campaignId", "currency"], where: { campaignId: { in: ids }, deletedAt: null, status: "WON" }, _sum: { estimatedValue: true } }),
  ]);
  const broadcastCampaign = new Map(broadcasts.map((b) => [b.id, b.campaignId!]));
  if (broadcasts.length) {
    const msgs = await db.communicationMessage.groupBy({ by: ["broadcastId", "status"], where: { broadcastId: { in: [...broadcastCampaign.keys()] } }, _count: true });
    for (const m of msgs) {
      const r = result.get(broadcastCampaign.get(m.broadcastId!)!);
      if (!r) continue;
      if (OUTBOUND_SENT.includes(m.status)) r.sent += m._count;
      if (m.status === "DELIVERED" || m.status === "READ") r.delivered += m._count;
    }
  }
  for (const l of leads) {
    const r = result.get(l.campaignId!);
    if (!r) continue;
    r.leads += l._count;
    if (l.status === "CONVERTED") r.conversions += l._count;
  }
  const currencyOf = new Map(campaigns.map((c) => [c.id, c.currency]));
  for (const o of opps) {
    const r = result.get(o.campaignId!);
    if (r && (o.currency ?? currencyOf.get(o.campaignId!)) === currencyOf.get(o.campaignId!)) r.wonValue = r.wonValue.add(o._sum.estimatedValue ?? 0);
  }
  for (const c of campaigns) {
    const r = result.get(c.id)!;
    const spend = c.actualSpend?.toNumber() ?? 0;
    r.roi = spend > 0 ? Math.round(((r.wonValue.toNumber() - spend) / spend) * 1000) / 10 : null;
  }
  return result;
}

export interface CampaignForMetrics {
  id: string;
  currency: string | null;
  actualSpend: Prisma.Decimal | null;
  attributionDays: number;
  startsAt: Date | null;
  endsAt: Date | null;
  targetLeads: number | null;
  targetConversions: number | null;
}

/** Full results for one campaign: reach, responses, leads, opportunities, spend and a daily series. */
export async function campaignMetrics(db: Db, campaign: CampaignForMetrics, timezone: string) {
  const broadcastIds = (await db.broadcast.findMany({ where: { campaignId: campaign.id }, select: { id: true } })).map((b) => b.id);

  const [messageStatus, segments, responses, leadStatus, oppStatus] = await Promise.all([
    broadcastIds.length
      ? db.communicationMessage.groupBy({ by: ["status"], where: { broadcastId: { in: broadcastIds } }, _count: true })
      : Promise.resolve([] as { status: string; _count: number }[]),
    broadcastIds.length
      ? db.communicationMessage.aggregate({ where: { broadcastId: { in: broadcastIds }, status: { in: ["SENT", "DELIVERED", "READ"] } }, _sum: { segments: true } })
      : Promise.resolve({ _sum: { segments: 0 } }),
    broadcastIds.length
      ? db.$queryRaw<{ n: number }[]>(Prisma.sql`
          SELECT COUNT(DISTINCT i."conversationId")::int AS n
          FROM "crm"."CommunicationMessage" o
          JOIN "crm"."CommunicationMessage" i
            ON i."conversationId" = o."conversationId"
           AND i.direction = 'INBOUND'
           AND i."createdAt" > COALESCE(o."sentAt", o."createdAt")
           AND i."createdAt" <= COALESCE(o."sentAt", o."createdAt") + make_interval(days => ${campaign.attributionDays}::int)
          WHERE o."broadcastId" = ANY(${broadcastIds}::uuid[]) AND o.direction = 'OUTBOUND'`)
      : Promise.resolve([{ n: 0 }]),
    db.lead.groupBy({ by: ["status"], where: { campaignId: campaign.id, deletedAt: null }, _count: true }),
    db.opportunity.groupBy({ by: ["status", "currency"], where: { campaignId: campaign.id, deletedAt: null }, _count: true, _sum: { estimatedValue: true } }),
  ]);

  const status = Object.fromEntries(messageStatus.map((m) => [m.status, m._count])) as Record<string, number>;
  const reach = {
    total: messageStatus.reduce((n, m) => n + m._count, 0),
    sent: (status.SENT ?? 0) + (status.DELIVERED ?? 0) + (status.READ ?? 0),
    delivered: (status.DELIVERED ?? 0) + (status.READ ?? 0),
    failed: status.FAILED ?? 0,
    notSent: status.CANCELLED ?? 0,
    queued: status.QUEUED ?? 0,
    smsParts: segments._sum.segments ?? 0,
  };

  const totalLeads = leadStatus.reduce((n, l) => n + l._count, 0);
  const converted = leadStatus.find((l) => l.status === "CONVERTED")?._count ?? 0;
  const lost = leadStatus.filter((l) => l.status === "LOST" || l.status === "DISQUALIFIED").reduce((n, l) => n + l._count, 0);

  // Opportunity values only count in the campaign's currency (no mixing currencies).
  const sameCurrency = oppStatus.filter((o) => !o.currency || o.currency === campaign.currency);
  const sumFor = (s: string) => sameCurrency.filter((o) => o.status === s).reduce((v, o) => v.add(o._sum.estimatedValue ?? 0), zero());
  const countFor = (s: string) => oppStatus.filter((o) => o.status === s).reduce((n, o) => n + o._count, 0);
  const wonValue = sumFor("WON");

  const spend = campaign.actualSpend;
  const spendNum = spend?.toNumber() ?? 0;
  const costPer = (n: number) => (spend && n > 0 ? money(spend.div(n)) : null);

  return {
    reach,
    responses: { conversations: responses[0]?.n ?? 0, rate: ratio(responses[0]?.n ?? 0, reach.delivered) },
    leads: { total: totalLeads, converted, lost, open: totalLeads - converted - lost, conversionRate: ratio(converted, totalLeads), target: campaign.targetLeads },
    conversions: { total: converted, target: campaign.targetConversions },
    opportunities: {
      open: countFor("OPEN") + countFor("ON_HOLD"),
      won: countFor("WON"),
      lost: countFor("LOST"),
      openValue: money(sumFor("OPEN").add(sumFor("ON_HOLD"))),
      wonValue: money(wonValue),
    },
    spend: {
      actual: money(spend),
      costPerLead: costPer(totalLeads),
      costPerConversion: costPer(converted),
      roi: spendNum > 0 ? Math.round(((wonValue.toNumber() - spendNum) / spendNum) * 1000) / 10 : null,
    },
    daily: await dailySeries(db, campaign, broadcastIds, timezone),
  };
}

/** Delivered messages, new leads and conversions per day over the campaign period (max 92 days). */
async function dailySeries(db: Db, campaign: CampaignForMetrics, broadcastIds: string[], timezone: string) {
  if (!campaign.startsAt) return [];
  const end = new Date(Math.min((campaign.endsAt ?? new Date()).getTime() + 86_400_000, Date.now() + 86_400_000));
  const start = new Date(Math.max(campaign.startsAt.getTime(), end.getTime() - 92 * 86_400_000));
  if (end <= start) return [];

  const dayOf = (col: Prisma.Sql) => Prisma.sql`to_char(${col} AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`;
  const [delivered, leads, conversions] = await Promise.all([
    broadcastIds.length
      ? db.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
          SELECT ${dayOf(Prisma.sql`"deliveredAt"`)} AS day, COUNT(*)::int AS n FROM "crm"."CommunicationMessage"
          WHERE "broadcastId" = ANY(${broadcastIds}::uuid[]) AND "deliveredAt" >= ${start} AND "deliveredAt" < ${end}
          GROUP BY 1`)
      : Promise.resolve([] as { day: string; n: number }[]),
    db.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
      SELECT ${dayOf(Prisma.sql`"createdAt"`)} AS day, COUNT(*)::int AS n FROM "crm"."Lead"
      WHERE "campaignId" = ${campaign.id}::uuid AND "deletedAt" IS NULL AND "createdAt" >= ${start} AND "createdAt" < ${end}
      GROUP BY 1`),
    db.$queryRaw<{ day: string; n: number }[]>(Prisma.sql`
      SELECT ${dayOf(Prisma.sql`"convertedAt"`)} AS day, COUNT(*)::int AS n FROM "crm"."Lead"
      WHERE "campaignId" = ${campaign.id}::uuid AND "deletedAt" IS NULL AND "convertedAt" >= ${start} AND "convertedAt" < ${end}
      GROUP BY 1`),
  ]);

  const key = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const days = new Map<string, { day: string; delivered: number; leads: number; conversions: number }>();
  for (let t = start.getTime(); t < end.getTime(); t += 86_400_000) {
    const k = key(new Date(t));
    days.set(k, { day: k, delivered: 0, leads: 0, conversions: 0 });
  }
  for (const r of delivered) days.get(r.day) && (days.get(r.day)!.delivered = r.n);
  for (const r of leads) days.get(r.day) && (days.get(r.day)!.leads = r.n);
  for (const r of conversions) days.get(r.day) && (days.get(r.day)!.conversions = r.n);
  return [...days.values()];
}
