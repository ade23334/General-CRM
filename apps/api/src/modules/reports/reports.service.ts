import { Prisma, type PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { LEAD_JOURNEY_PHASE_INFO, LEAD_JOURNEY_PHASES, OPEN_TICKET_STATUSES, type ReportInput } from "@mfcrm/contracts";
import { assertBranchAccess, branchScope, canSeeAllBranches } from "../../lib/scope.js";
import { money } from "../../lib/records.js";
import type { SessionUser } from "../../trpc/context.js";
import { getPipelineStages } from "../settings/settings.service.js";
import { activityScope } from "../tasks/activities.service.js";
import { OPEN_TASK_STATUSES } from "../tasks/tasks.service.js";
import { campaignScope, rowMetrics } from "../campaigns/campaigns.service.js";
import { conversationScope } from "../omnichannel/inbox.service.js";
import { STALE_AFTER_MS } from "../lms-integration/lms.service.js";
import { ticketScope } from "../support/support.service.js";

// Read-only reports over the other modules. Every query is limited to the user's organization and the
// branches they may see (the same rules as each module's own screens), and each report also needs
// permission to read its underlying data. Money is reported in the organization's currency.

export interface ReportCtx {
  prisma: PrismaClient;
  user: SessionUser;
  input: ReportInput;
}

const D = (v: Prisma.Decimal | number | null | undefined) => new Prisma.Decimal(v ?? 0);
const can = (user: SessionUser, permission: string) => user.permissions.includes(permission);

/** Percentage with one decimal; null when there is nothing to divide by. */
const rate = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
/** Change vs the previous period, in %; null when the previous period had nothing to compare. */
const change = (current: number, previous: number) =>
  previous === 0 ? (current === 0 ? 0 : null) : Math.round(((current - previous) / previous) * 1000) / 10;

function requireAny(user: SessionUser, ...permissions: string[]) {
  if (!permissions.some((p) => can(user, p))) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You don't have permission to see the data in this report." });
  }
}

/** `where` fragment for records that carry a branchId (leads, opportunities, customers). */
function recordScope(user: SessionUser, branchId?: string) {
  if (branchId) assertBranchAccess(user, branchId);
  return branchId ? { organizationId: user.organizationId, branchId } : branchScope(user);
}

/** Header shared by every report: who, what period, which branch, and the currency used for money. */
async function reportMeta({ prisma, user, input }: ReportCtx) {
  if (input.branchId) assertBranchAccess(user, input.branchId);
  const [org, branch] = await Promise.all([
    prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { name: true, currency: true, timezone: true } }),
    input.branchId ? prisma.branch.findFirst({ where: { id: input.branchId, organizationId: user.organizationId }, select: { name: true } }) : null,
  ]);
  const span = input.to.getTime() - input.from.getTime();
  return {
    organizationName: org.name,
    currency: org.currency,
    timezone: org.timezone,
    from: input.from,
    to: input.to,
    /** The equally long period just before, used for "vs previous period". */
    previousFrom: new Date(input.from.getTime() - span),
    branchName: branch?.name ?? (canSeeAllBranches(user) ? "All branches" : "Your branches"),
    generatedAt: new Date(),
  };
}

/** Sums money for groupBy rows, counting only the organization's currency (or no currency set). */
function sumIn(currency: string, rows: { currency: string | null; _sum: { estimatedValue: Prisma.Decimal | null } }[]) {
  return rows.reduce((t, r) => (r.currency == null || r.currency === currency ? t.add(D(r._sum.estimatedValue)) : t), D(0));
}

async function namesOf(prisma: PrismaClient, model: "branch" | "leadSource" | "service", ids: (string | null)[]) {
  const real = [...new Set(ids.filter((id): id is string => !!id))];
  if (!real.length) return new Map<string, string>();
  const args = { where: { id: { in: real } }, select: { id: true, name: true } };
  const rows =
    model === "branch" ? await prisma.branch.findMany(args) : model === "leadSource" ? await prisma.leadSource.findMany(args) : await prisma.service.findMany(args);
  return new Map(rows.map((r) => [r.id, r.name]));
}

const personName = (u: { firstName: string; lastName: string }) => `${u.firstName.trim()} ${u.lastName.trim()}`.trim();

// ---------------------------------------------------------------------------------------------------------
// Leads & conversion
// ---------------------------------------------------------------------------------------------------------

type LeadGroup = { status: string; _count: number };

/** Leads, converted and closed (lost or disqualified) per key, with a conversion rate. */
function leadBreakdown<K extends string>(rows: (LeadGroup & Record<K, string | null>)[], key: K, names: Map<string, string>, missing: string) {
  const byKey = new Map<string | null, { leads: number; converted: number; closed: number }>();
  for (const r of rows) {
    const b = byKey.get(r[key]) ?? { leads: 0, converted: 0, closed: 0 };
    b.leads += r._count;
    if (r.status === "CONVERTED") b.converted += r._count;
    if (r.status === "LOST" || r.status === "DISQUALIFIED") b.closed += r._count;
    byKey.set(r[key], b);
  }
  return [...byKey.entries()]
    .map(([id, b]) => ({ id, name: id ? (names.get(id) ?? "Unknown") : missing, ...b, open: b.leads - b.converted - b.closed, conversionRate: rate(b.converted, b.leads) }))
    .sort((a, b) => b.leads - a.leads || a.name.localeCompare(b.name));
}

export async function leadsReport(ctx: ReportCtx) {
  const { prisma, user, input } = ctx;
  requireAny(user, "leads.read");
  const meta = await reportMeta(ctx);
  const live = { ...recordScope(user, input.branchId), deletedAt: null };
  // The "cohort" is the leads captured in the period; rates describe what has happened to them since.
  const cohort = { ...live, createdAt: { gte: input.from, lt: input.to } };

  const [byPhase, bySource, byBranch, byService, previous, convertedInPeriod, lostReasons, disqualifiedReasons] = await Promise.all([
    prisma.lead.groupBy({ by: ["journeyPhase", "status"], where: cohort, _count: true }),
    prisma.lead.groupBy({ by: ["sourceId", "status"], where: cohort, _count: true }),
    prisma.lead.groupBy({ by: ["branchId", "status"], where: cohort, _count: true }),
    prisma.lead.groupBy({ by: ["serviceId", "status"], where: cohort, _count: true }),
    prisma.lead.count({ where: { ...live, createdAt: { gte: meta.previousFrom, lt: input.from } } }),
    prisma.lead.count({ where: { ...live, status: "CONVERTED", convertedAt: { gte: input.from, lt: input.to } } }),
    prisma.lead.groupBy({ by: ["lostReason"], where: { ...cohort, status: "LOST" }, _count: true }),
    prisma.lead.groupBy({ by: ["disqualificationReason"], where: { ...cohort, status: "DISQUALIFIED" }, _count: true }),
  ]);
  const [sourceNames, branchNames, serviceNames] = await Promise.all([
    namesOf(prisma, "leadSource", bySource.map((r) => r.sourceId)),
    namesOf(prisma, "branch", byBranch.map((r) => r.branchId)),
    namesOf(prisma, "service", byService.map((r) => r.serviceId)),
  ]);

  const count = (pred: (r: (typeof byPhase)[number]) => boolean) => byPhase.reduce((t, r) => (pred(r) ? t + r._count : t), 0);
  const captured = count(() => true);
  const converted = count((r) => r.status === "CONVERTED");
  const lost = count((r) => r.status === "LOST");
  const disqualified = count((r) => r.status === "DISQUALIFIED");

  // A lead has "reached" a step if it is at that step or later, or has been converted.
  const phaseIndex = (p: string) => LEAD_JOURNEY_PHASES.indexOf(p as (typeof LEAD_JOURNEY_PHASES)[number]);
  const funnel = [
    ...LEAD_JOURNEY_PHASES.map((phase, i) => {
      const reached = count((r) => r.status === "CONVERTED" || phaseIndex(r.journeyPhase) >= i);
      return { key: phase as string, label: LEAD_JOURNEY_PHASE_INFO[phase].label, count: reached, share: rate(reached, captured) };
    }),
    { key: "CONVERTED", label: "Converted to customer", count: converted, share: rate(converted, captured) },
  ];

  const reasons = [
    ...lostReasons.map((r) => ({ outcome: "Lost" as const, reason: r.lostReason || "No reason given", count: r._count })),
    ...disqualifiedReasons.map((r) => ({ outcome: "Disqualified" as const, reason: r.disqualificationReason || "No reason given", count: r._count })),
  ].sort((a, b) => b.count - a.count);

  return {
    meta,
    totals: {
      captured,
      capturedChange: change(captured, previous),
      converted,
      conversionRate: rate(converted, captured),
      /** Converted during the period, whenever they were captured. */
      convertedInPeriod,
      lost,
      disqualified,
      open: captured - converted - lost - disqualified,
    },
    funnel,
    bySource: leadBreakdown(bySource, "sourceId", sourceNames, "No source recorded"),
    byBranch: leadBreakdown(byBranch, "branchId", branchNames, "No branch"),
    byService: leadBreakdown(byService, "serviceId", serviceNames, "No service chosen"),
    reasons,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Sales pipeline
// ---------------------------------------------------------------------------------------------------------

type MoneyGroup = { currency: string | null; _count: number; _sum: { estimatedValue: Prisma.Decimal | null } };

/** Won-in-period and open-now count and value per key (branch or service). */
function salesBreakdown<K extends string>(
  won: (MoneyGroup & Record<K, string | null>)[],
  open: (MoneyGroup & Record<K, string | null>)[],
  key: K,
  names: Map<string, string>,
  currency: string,
  missing: string,
) {
  const byKey = new Map<string | null, { wonCount: number; wonValue: Prisma.Decimal; openCount: number; openValue: Prisma.Decimal }>();
  const get = (k: string | null) => byKey.get(k) ?? { wonCount: 0, wonValue: D(0), openCount: 0, openValue: D(0) };
  for (const r of won) {
    const b = get(r[key]);
    b.wonCount += r._count;
    b.wonValue = b.wonValue.add(sumIn(currency, [r]));
    byKey.set(r[key], b);
  }
  for (const r of open) {
    const b = get(r[key]);
    b.openCount += r._count;
    b.openValue = b.openValue.add(sumIn(currency, [r]));
    byKey.set(r[key], b);
  }
  return [...byKey.entries()]
    .map(([id, b]) => ({ id, name: id ? (names.get(id) ?? "Unknown") : missing, wonCount: b.wonCount, wonValue: money(b.wonValue)!, openCount: b.openCount, openValue: money(b.openValue)! }))
    .sort((a, b) => Number(b.wonValue) - Number(a.wonValue) || Number(b.openValue) - Number(a.openValue) || a.name.localeCompare(b.name));
}

export async function pipelineReport(ctx: ReportCtx) {
  const { prisma, user, input } = ctx;
  requireAny(user, "opportunities.read");
  const meta = await reportMeta(ctx);
  const { currency } = meta;
  const live = { ...recordScope(user, input.branchId), deletedAt: null };
  const wonInPeriod = { ...live, status: "WON" as const, wonAt: { gte: input.from, lt: input.to } };
  const openNow = { ...live, status: "OPEN" as const };
  const sum = { _count: true, _sum: { estimatedValue: true } } as const;

  const [won, previousWon, cohort, byStage, wonByBranch, openByBranch, wonByService, openByService, lossReasons, stageOrder] = await Promise.all([
    prisma.opportunity.groupBy({ by: ["currency"], where: wonInPeriod, ...sum }),
    prisma.opportunity.groupBy({ by: ["currency"], where: { ...live, status: "WON", wonAt: { gte: meta.previousFrom, lt: input.from } }, ...sum }),
    prisma.opportunity.groupBy({ by: ["status", "currency"], where: { ...live, createdAt: { gte: input.from, lt: input.to } }, ...sum }),
    prisma.opportunity.groupBy({ by: ["stage", "currency"], where: openNow, ...sum }),
    prisma.opportunity.groupBy({ by: ["branchId", "currency"], where: wonInPeriod, ...sum }),
    prisma.opportunity.groupBy({ by: ["branchId", "currency"], where: openNow, ...sum }),
    prisma.opportunity.groupBy({ by: ["serviceId", "currency"], where: wonInPeriod, ...sum }),
    prisma.opportunity.groupBy({ by: ["serviceId", "currency"], where: openNow, ...sum }),
    prisma.opportunity.groupBy({ by: ["lossReason"], where: { ...live, status: "LOST", createdAt: { gte: input.from, lt: input.to } }, _count: true }),
    getPipelineStages(prisma, user.organizationId),
  ]);
  const [branchNames, serviceNames] = await Promise.all([
    namesOf(prisma, "branch", [...wonByBranch, ...openByBranch].map((r) => r.branchId)),
    namesOf(prisma, "service", [...wonByService, ...openByService].map((r) => r.serviceId)),
  ]);

  const wonCount = won.reduce((t, r) => t + r._count, 0);
  const wonValue = sumIn(currency, won);
  const previousWonValue = sumIn(currency, previousWon);
  const cohortOf = (status: string) => cohort.filter((r) => r.status === status);
  const cohortCount = (status: string) => cohortOf(status).reduce((t, r) => t + r._count, 0);
  const created = cohort.reduce((t, r) => t + r._count, 0);
  const cohortWon = cohortCount("WON");
  const cohortLost = cohortCount("LOST");

  // Stages in the order set in Settings; stages no longer in the list (renamed or removed) come last.
  const stages = [...stageOrder, ...new Set(byStage.map((r) => r.stage).filter((s) => !stageOrder.includes(s)))].map((stage) => {
    const rows = byStage.filter((r) => r.stage === stage);
    return { stage, count: rows.reduce((t, r) => t + r._count, 0), value: money(sumIn(currency, rows))! };
  });
  const openCount = stages.reduce((t, s) => t + s.count, 0);
  const openValue = sumIn(currency, byStage);
  const otherCurrency = [...won, ...byStage].filter((r) => r.currency != null && r.currency !== currency).reduce((t, r) => t + r._count, 0);

  return {
    meta,
    totals: {
      wonCount,
      wonValue: money(wonValue)!,
      wonValueChange: change(wonValue.toNumber(), previousWonValue.toNumber()),
      averageWonValue: wonCount ? money(wonValue.div(wonCount))! : null,
      openCount,
      openValue: money(openValue)!,
      created,
      /** Of the opportunities opened in the period that have closed: won ÷ (won + lost). */
      winRate: rate(cohortWon, cohortWon + cohortLost),
      /** Opportunities in another currency, left out of the money totals. */
      otherCurrency,
    },
    cohort: (["OPEN", "WON", "LOST", "ON_HOLD"] as const).map((status) => ({ status, count: cohortCount(status), value: money(sumIn(currency, cohortOf(status)))! })),
    stages,
    byBranch: salesBreakdown(wonByBranch, openByBranch, "branchId", branchNames, currency, "No branch"),
    byService: salesBreakdown(wonByService, openByService, "serviceId", serviceNames, currency, "No service chosen"),
    lossReasons: lossReasons.map((r) => ({ reason: r.lossReason || "No reason given", count: r._count })).sort((a, b) => b.count - a.count),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Staff performance
// ---------------------------------------------------------------------------------------------------------

const VISIT_TYPES = new Set(["MEETING", "FIELD_VISIT", "BRANCH_VISIT"]);

export async function staffReport(ctx: ReportCtx) {
  const { prisma, user, input } = ctx;
  requireAny(user, "leads.read", "opportunities.read", "tasks.read");
  const meta = await reportMeta(ctx);
  const show = { leads: can(user, "leads.read"), sales: can(user, "opportunities.read"), work: can(user, "tasks.read") };
  const period = { gte: input.from, lt: input.to };
  const live = { ...recordScope(user, input.branchId), deletedAt: null };

  // People whose home branch is in view. Head office staff without a branch appear under "All branches".
  const staff = await prisma.user.findMany({
    where: {
      organizationId: user.organizationId,
      deletedAt: null,
      ...(input.branchId ? { branchId: input.branchId } : canSeeAllBranches(user) ? {} : { branchId: { in: user.branchIds } }),
    },
    select: { id: true, firstName: true, lastName: true, status: true, branch: { select: { name: true } }, employeeType: { select: { name: true } } },
  });
  const ids = staff.map((s) => s.id);
  const none = Promise.resolve([] as never[]);
  const [captured, converted, activities, completed, overdue, won] = await Promise.all([
    show.leads ? prisma.lead.groupBy({ by: ["createdById"], where: { ...live, createdById: { in: ids }, createdAt: period }, _count: true }) : none,
    show.leads ? prisma.lead.groupBy({ by: ["ownerId"], where: { ...live, ownerId: { in: ids }, status: "CONVERTED", convertedAt: period }, _count: true }) : none,
    show.work ? prisma.activity.groupBy({ by: ["createdById", "type"], where: { organizationId: user.organizationId, createdById: { in: ids }, occurredAt: period }, _count: true }) : none,
    show.work ? prisma.task.groupBy({ by: ["assignedToId"], where: { organizationId: user.organizationId, assignedToId: { in: ids }, status: "COMPLETED", completedAt: period }, _count: true }) : none,
    show.work
      ? prisma.task.groupBy({ by: ["assignedToId"], where: { organizationId: user.organizationId, assignedToId: { in: ids }, status: { in: [...OPEN_TASK_STATUSES] }, dueAt: { lt: new Date() } }, _count: true })
      : none,
    show.sales
      ? prisma.opportunity.groupBy({ by: ["ownerId", "currency"], where: { ...live, ownerId: { in: ids }, status: "WON", wonAt: period }, _count: true, _sum: { estimatedValue: true } })
      : none,
  ]);

  const countFor = <K extends string>(rows: (Record<K, string | null> & { _count: number })[], key: K, id: string) =>
    rows.reduce((t, r) => (r[key] === id ? t + r._count : t), 0);

  const rows = staff
    .map((s) => {
      const acts = activities.filter((a) => a.createdById === s.id);
      const wonRows = won.filter((w) => w.ownerId === s.id);
      return {
        id: s.id,
        name: personName(s),
        role: s.employeeType?.name ?? null,
        branch: s.branch?.name ?? null,
        active: s.status === "ACTIVE",
        leadsCaptured: show.leads ? countFor(captured, "createdById", s.id) : null,
        leadsConverted: show.leads ? countFor(converted, "ownerId", s.id) : null,
        activities: show.work ? acts.reduce((t, a) => t + a._count, 0) : null,
        calls: show.work ? acts.reduce((t, a) => (a.type === "CALL" ? t + a._count : t), 0) : null,
        visits: show.work ? acts.reduce((t, a) => (VISIT_TYPES.has(a.type) ? t + a._count : t), 0) : null,
        tasksCompleted: show.work ? countFor(completed, "assignedToId", s.id) : null,
        tasksOverdue: show.work ? countFor(overdue, "assignedToId", s.id) : null,
        wonCount: show.sales ? wonRows.reduce((t, w) => t + w._count, 0) : null,
        wonValue: show.sales ? money(sumIn(meta.currency, wonRows))! : null,
      };
    })
    // Inactive accounts only appear if they did something in the period.
    .filter((r) => r.active || [r.leadsCaptured, r.leadsConverted, r.activities, r.tasksCompleted, r.wonCount].some((n) => (n ?? 0) > 0))
    .sort(
      (a, b) =>
        Number(b.wonValue ?? 0) - Number(a.wonValue ?? 0) ||
        (b.leadsConverted ?? 0) - (a.leadsConverted ?? 0) ||
        (b.activities ?? 0) - (a.activities ?? 0) ||
        a.name.localeCompare(b.name),
    );

  const total = (k: "leadsCaptured" | "leadsConverted" | "activities" | "calls" | "visits" | "tasksCompleted" | "tasksOverdue" | "wonCount") =>
    rows.reduce((t, r) => t + (r[k] ?? 0), 0);
  return {
    meta,
    columns: show,
    rows,
    totals: {
      staff: rows.length,
      leadsCaptured: total("leadsCaptured"),
      leadsConverted: total("leadsConverted"),
      activities: total("activities"),
      calls: total("calls"),
      visits: total("visits"),
      tasksCompleted: total("tasksCompleted"),
      tasksOverdue: total("tasksOverdue"),
      wonCount: total("wonCount"),
      wonValue: money(rows.reduce((t, r) => t.add(D(Number(r.wonValue ?? 0))), D(0)))!,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Messaging & campaigns
// ---------------------------------------------------------------------------------------------------------

const SENT_STATUSES = new Set(["SENT", "DELIVERED", "READ"]);
const DELIVERED_STATUSES = new Set(["DELIVERED", "READ"]);
const PENDING_STATUSES = new Set(["QUEUED", "UNKNOWN"]);

/** Messages have no branch of their own: they belong to a conversation's or a bulk send's branch. */
function messageScope(user: SessionUser, branchId?: string): Prisma.CommunicationMessageWhereInput {
  const organizationId = user.organizationId;
  if (branchId) return { organizationId, OR: [{ conversation: { is: { branchId } } }, { broadcast: { is: { branchId } } }] };
  if (canSeeAllBranches(user)) return { organizationId };
  return {
    organizationId,
    OR: [
      { conversation: { is: conversationScope(user) } },
      { broadcast: { is: { OR: [{ createdById: user.id }, { branchId: { in: user.branchIds } }] } } },
      { senderUserId: user.id },
    ],
  };
}

function broadcastScope(user: SessionUser, branchId?: string): Prisma.BroadcastWhereInput {
  if (branchId) return { organizationId: user.organizationId, branchId };
  return canSeeAllBranches(user)
    ? { organizationId: user.organizationId }
    : { organizationId: user.organizationId, OR: [{ createdById: user.id }, { branchId: { in: user.branchIds } }] };
}

export async function messagingReport(ctx: ReportCtx) {
  const { prisma, user, input } = ctx;
  requireAny(user, "communications.read", "campaigns.read");
  const meta = await reportMeta(ctx);
  const show = { messages: can(user, "communications.read"), campaigns: can(user, "campaigns.read") };
  const period = { gte: input.from, lt: input.to };

  let messages = null;
  if (show.messages) {
    const [groups, optOuts, bulk] = await Promise.all([
      prisma.communicationMessage.groupBy({
        by: ["channel", "direction", "status"],
        where: { AND: [messageScope(user, input.branchId), { createdAt: period }] },
        _count: true,
        _sum: { segments: true },
      }),
      // Opt-outs belong to a phone number, not a branch, so they are always organization-wide.
      prisma.channelConsent.groupBy({ by: ["channel"], where: { organizationId: user.organizationId, status: "OPTED_OUT", changedAt: period }, _count: true }),
      prisma.broadcast.findMany({
        where: { AND: [broadcastScope(user, input.branchId), { status: { not: "DRAFT" } }, { createdAt: period }] },
        select: {
          id: true, reference: true, name: true, channel: true, status: true, createdAt: true, totalRecipients: true,
          sentCount: true, deliveredCount: true, failedCount: true, skippedCount: true, estimatedSegments: true,
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);
    const channels = [...new Set(groups.map((g) => g.channel))].sort();
    const byChannel = channels.map((channel) => {
      const out = groups.filter((g) => g.channel === channel && g.direction === "OUTBOUND");
      const of = (set: Set<string>) => out.reduce((t, g) => (set.has(g.status) ? t + g._count : t), 0);
      const sent = of(SENT_STATUSES);
      const delivered = of(DELIVERED_STATUSES);
      return {
        channel,
        sent,
        delivered,
        failed: of(new Set(["FAILED"])),
        pending: of(PENDING_STATUSES),
        received: groups.filter((g) => g.channel === channel && g.direction === "INBOUND").reduce((t, g) => t + g._count, 0),
        deliveryRate: rate(delivered, sent),
        /** Billable SMS parts for messages that went out. */
        segments: out.reduce((t, g) => (SENT_STATUSES.has(g.status) ? t + (g._sum.segments ?? 0) : t), 0),
        optOuts: optOuts.find((o) => o.channel === channel)?._count ?? 0,
      };
    });
    for (const o of optOuts) {
      if (!channels.includes(o.channel)) byChannel.push({ channel: o.channel, sent: 0, delivered: 0, failed: 0, pending: 0, received: 0, deliveryRate: null, segments: 0, optOuts: o._count });
    }
    const t = (k: "sent" | "delivered" | "failed" | "received" | "optOuts") => byChannel.reduce((s, c) => s + c[k], 0);
    messages = {
      totals: { sent: t("sent"), delivered: t("delivered"), failed: t("failed"), received: t("received"), optOuts: t("optOuts"), deliveryRate: rate(t("delivered"), t("sent")) },
      byChannel,
      bulkSends: bulk,
    };
  }

  let campaigns = null;
  if (show.campaigns) {
    const rows = await prisma.campaign.findMany({
      where: {
        AND: [
          campaignScope(user),
          input.branchId ? { branchId: input.branchId } : {},
          // Only campaigns that were approved to run; drafts and ones awaiting approval have no results yet.
          { status: { notIn: ["DRAFT", "PENDING_APPROVAL", "CANCELLED"] } },
          // Running at some point in the period (a campaign without dates counts from when it was created).
          { OR: [{ startsAt: { lt: input.to } }, { startsAt: null, createdAt: { lt: input.to } }] },
          { OR: [{ endsAt: null }, { endsAt: { gte: input.from } }] },
        ],
      },
      select: {
        id: true, name: true, reference: true, channel: true, medium: true, status: true, startsAt: true, endsAt: true,
        targetLeads: true, targetConversions: true, budget: true, actualSpend: true, currency: true,
      },
      orderBy: [{ startsAt: "desc" }, { createdAt: "desc" }],
      take: 100,
    });
    const metrics = await rowMetrics(prisma, rows);
    campaigns = rows.map((c) => {
      const m = metrics.get(c.id)!;
      const spend = c.actualSpend?.toNumber() ?? null;
      return {
        id: c.id,
        name: c.name,
        reference: c.reference,
        channel: c.channel,
        medium: c.medium,
        status: c.status,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        currency: c.currency ?? meta.currency,
        sent: m.sent,
        delivered: m.delivered,
        leads: m.leads,
        targetLeads: c.targetLeads,
        conversions: m.conversions,
        targetConversions: c.targetConversions,
        budget: money(c.budget),
        spend: money(c.actualSpend),
        costPerLead: spend != null && m.leads > 0 ? money(D(spend).div(m.leads)) : null,
        wonValue: money(m.wonValue)!,
        roi: m.roi,
      };
    });
  }

  return { meta, messages, campaigns };
}

// ---------------------------------------------------------------------------------------------------------
// Summary: the headline numbers from every area, plus a branch comparison
// ---------------------------------------------------------------------------------------------------------

export async function summaryReport(ctx: ReportCtx) {
  const { prisma, user, input } = ctx;
  const meta = await reportMeta(ctx);
  const show = {
    leads: can(user, "leads.read"),
    sales: can(user, "opportunities.read"),
    work: can(user, "tasks.read"),
    messages: can(user, "communications.read"),
    customers: can(user, "customers.read"),
  };
  const period = { gte: input.from, lt: input.to };
  const previous = { gte: meta.previousFrom, lt: input.from };
  const live = { ...recordScope(user, input.branchId), deletedAt: null };
  const branchFilter = input.branchId ? { branchId: input.branchId } : {};

  const [leads, sales, work, messages, customers] = await Promise.all([
    show.leads
      ? Promise.all([
          prisma.lead.count({ where: { ...live, createdAt: period } }),
          prisma.lead.count({ where: { ...live, createdAt: previous } }),
          prisma.lead.count({ where: { ...live, createdAt: period, status: "CONVERTED" } }),
          prisma.lead.count({ where: { ...live, status: "CONVERTED", convertedAt: period } }),
        ]).then(([captured, prev, cohortConverted, convertedInPeriod]) => ({
          captured,
          capturedChange: change(captured, prev),
          convertedInPeriod,
          conversionRate: rate(cohortConverted, captured),
        }))
      : null,
    show.sales
      ? Promise.all([
          prisma.opportunity.groupBy({ by: ["currency"], where: { ...live, status: "WON", wonAt: period }, _count: true, _sum: { estimatedValue: true } }),
          prisma.opportunity.groupBy({ by: ["currency"], where: { ...live, status: "WON", wonAt: previous }, _count: true, _sum: { estimatedValue: true } }),
          prisma.opportunity.groupBy({ by: ["currency"], where: { ...live, status: "OPEN" }, _count: true, _sum: { estimatedValue: true } }),
        ]).then(([won, prevWon, open]) => {
          const wonValue = sumIn(meta.currency, won);
          return {
            wonCount: won.reduce((t, r) => t + r._count, 0),
            wonValue: money(wonValue)!,
            wonValueChange: change(wonValue.toNumber(), sumIn(meta.currency, prevWon).toNumber()),
            openCount: open.reduce((t, r) => t + r._count, 0),
            openValue: money(sumIn(meta.currency, open))!,
          };
        })
      : null,
    show.work
      ? Promise.all([
          prisma.activity.count({ where: { AND: [activityScope(user), branchFilter, { occurredAt: period }] } }),
          prisma.task.count({ where: { ...recordScope(user, input.branchId), status: "COMPLETED", completedAt: period } }),
          prisma.task.count({ where: { ...recordScope(user, input.branchId), status: { in: [...OPEN_TASK_STATUSES] }, dueAt: { lt: new Date() } } }),
        ]).then(([activities, tasksCompleted, tasksOverdue]) => ({ activities, tasksCompleted, tasksOverdue }))
      : null,
    show.messages
      ? prisma.communicationMessage
          .groupBy({ by: ["status"], where: { AND: [messageScope(user, input.branchId), { direction: "OUTBOUND", createdAt: period }] }, _count: true })
          .then((g) => {
            const sent = g.reduce((t, r) => (SENT_STATUSES.has(r.status) ? t + r._count : t), 0);
            const delivered = g.reduce((t, r) => (DELIVERED_STATUSES.has(r.status) ? t + r._count : t), 0);
            return { sent, deliveryRate: rate(delivered, sent) };
          })
      : null,
    show.customers ? prisma.customer.count({ where: { ...live, createdAt: period } }).then((newCustomers) => ({ newCustomers })) : null,
  ]);

  // Branch comparison: one row per branch with something to show.
  let branches = null;
  if (show.leads || show.sales) {
    const none = Promise.resolve([] as never[]);
    const [leadRows, wonRows, openRows] = await Promise.all([
      show.leads ? prisma.lead.groupBy({ by: ["branchId", "status"], where: { ...live, createdAt: period }, _count: true }) : none,
      show.sales ? prisma.opportunity.groupBy({ by: ["branchId", "currency"], where: { ...live, status: "WON", wonAt: period }, _count: true, _sum: { estimatedValue: true } }) : none,
      show.sales ? prisma.opportunity.groupBy({ by: ["branchId", "currency"], where: { ...live, status: "OPEN" }, _count: true, _sum: { estimatedValue: true } }) : none,
    ]);
    const ids = [...new Set([...leadRows, ...wonRows, ...openRows].map((r) => r.branchId))];
    const names = await namesOf(prisma, "branch", ids);
    branches = ids
      .map((id) => {
        const l = leadRows.filter((r) => r.branchId === id);
        const captured = l.reduce((t, r) => t + r._count, 0);
        const converted = l.reduce((t, r) => (r.status === "CONVERTED" ? t + r._count : t), 0);
        const w = wonRows.filter((r) => r.branchId === id);
        const o = openRows.filter((r) => r.branchId === id);
        return {
          id,
          name: names.get(id) ?? "Unknown",
          leadsCaptured: show.leads ? captured : null,
          leadsConverted: show.leads ? converted : null,
          conversionRate: show.leads ? rate(converted, captured) : null,
          wonCount: show.sales ? w.reduce((t, r) => t + r._count, 0) : null,
          wonValue: show.sales ? money(sumIn(meta.currency, w))! : null,
          openValue: show.sales ? money(sumIn(meta.currency, o))! : null,
        };
      })
      .sort((a, b) => Number(b.wonValue ?? 0) - Number(a.wonValue ?? 0) || (b.leadsCaptured ?? 0) - (a.leadsCaptured ?? 0) || a.name.localeCompare(b.name));
  }

  // Customer service: tickets opened in the period, and the open queue today.
  const support = can(user, "support.read")
    ? await (async () => {
        const where: Prisma.SupportTicketWhereInput = { AND: [ticketScope(user), input.branchId ? { branchId: input.branchId } : {}] };
        const open: Prisma.SupportTicketWhereInput = { AND: [where, { status: { in: [...OPEN_TICKET_STATUSES] } }] };
        const [opened, openNow, overdueNow] = await Promise.all([
          prisma.supportTicket.count({ where: { AND: [where, { createdAt: period }] } }),
          prisma.supportTicket.count({ where: open }),
          prisma.supportTicket.count({ where: { AND: [open, { dueAt: { lt: new Date() } }] } }),
        ]);
        return { opened, openNow, overdueNow };
      })()
    : null;

  // Loan book from the LMS (today's position), with how fresh it is.
  const portfolio = show.customers
    ? await portfolioTotals(prisma, loanScope(user, input.branchId), meta.currency).then((p) => ({
        loans: p.loans,
        outstanding: money(p.outstanding)!,
        overdue: money(p.overdue)!,
        portfolioAtRisk: p.portfolioAtRisk,
        lastSyncedAt: p.lastSyncedAt,
        stale: !p.lastSyncedAt || Date.now() - p.lastSyncedAt.getTime() > STALE_AFTER_MS,
      }))
    : null;

  return { meta, leads, sales, work, messages, customers, support, portfolio, branches };
}

// ---------------------------------------------------------------------------------------------------------
// Loan portfolio (read-only LMS snapshots)
// ---------------------------------------------------------------------------------------------------------
// The LMS owns loans. These figures are the last loan summaries the LMS sent, never recalculated here,
// and always shown with how fresh they are. The portfolio is today's position: the period doesn't apply.

type LoanSums = {
  currency: string | null;
  _count: number;
  _sum: { principalAmount?: Prisma.Decimal | null; outstandingBalance?: Prisma.Decimal | null; overdueAmount?: Prisma.Decimal | null };
};
const loanSum = (currency: string, rows: LoanSums[], field: "principalAmount" | "outstandingBalance" | "overdueAmount") =>
  rows.reduce((t, r) => (r.currency == null || r.currency === currency ? t.add(D(r._sum[field])) : t), D(0));

/** Customers in view: loans follow their customer's branch, as on the customer page. */
function loanCustomerScope(user: SessionUser, branchId?: string): Prisma.CustomerWhereInput {
  const branch = branchId ? { branchId } : canSeeAllBranches(user) ? {} : { branchId: { in: user.branchIds } };
  return { deletedAt: null, ...branch };
}
const loanScope = (user: SessionUser, branchId?: string): Prisma.LmsLoanSnapshotWhereInput => ({
  organizationId: user.organizationId,
  customer: { is: loanCustomerScope(user, branchId) },
});

/** "Today" as a calendar date in the organization's timezone (LMS due dates are plain dates). */
function todayIn(timeZone: string) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return new Date(`${day}T00:00:00Z`);
}

const customerName = (c: { businessName: string | null; firstName: string | null; lastName: string | null }) =>
  c.businessName || [c.firstName, c.lastName].filter(Boolean).join(" ").trim() || "Unnamed customer";

const parRate = (atRisk: Prisma.Decimal, outstanding: Prisma.Decimal) =>
  outstanding.gt(0) ? Math.round(atRisk.div(outstanding).toNumber() * 1000) / 10 : null;

/** Headline portfolio numbers, shared by the portfolio report and the summary. */
async function portfolioTotals(prisma: PrismaClient, where: Prisma.LmsLoanSnapshotWhereInput, currency: string) {
  const sums = { principalAmount: true, outstandingBalance: true, overdueAmount: true } as const;
  const [all, atRisk, synced] = await Promise.all([
    prisma.lmsLoanSnapshot.groupBy({ by: ["currency"], where, _count: true, _sum: sums }),
    prisma.lmsLoanSnapshot.groupBy({ by: ["currency"], where: { AND: [where, { overdueAmount: { gt: 0 } }] }, _count: true, _sum: { outstandingBalance: true } }),
    prisma.lmsLoanSnapshot.aggregate({ where, _max: { syncedAt: true }, _min: { syncedAt: true } }),
  ]);
  const outstanding = loanSum(currency, all, "outstandingBalance");
  const atRiskOutstanding = loanSum(currency, atRisk, "outstandingBalance");
  return {
    loans: all.reduce((t, r) => t + r._count, 0),
    principal: loanSum(currency, all, "principalAmount"),
    outstanding,
    overdue: loanSum(currency, all, "overdueAmount"),
    loansInArrears: atRisk.reduce((t, r) => t + r._count, 0),
    atRiskOutstanding,
    /** Portfolio at risk: outstanding balance of loans with anything overdue ÷ total outstanding. */
    portfolioAtRisk: parRate(atRiskOutstanding, outstanding),
    otherCurrency: all.filter((r) => r.currency != null && r.currency !== currency).reduce((t, r) => t + r._count, 0),
    lastSyncedAt: synced._max.syncedAt,
    oldestSyncedAt: synced._min.syncedAt,
  };
}

export async function portfolioReport(ctx: ReportCtx) {
  const { prisma, user, input } = ctx;
  requireAny(user, "customers.read");
  const meta = await reportMeta(ctx);
  const { currency } = meta;
  const where = loanScope(user, input.branchId);
  const risky: Prisma.LmsLoanSnapshotWhereInput = { AND: [where, { overdueAmount: { gt: 0 } }] };
  const sums = { principalAmount: true, outstandingBalance: true, overdueAmount: true } as const;
  const today = todayIn(meta.timezone);
  const dueWithin = (days: number): Prisma.LmsLoanSnapshotWhereInput => ({
    AND: [where, { nextDueAt: { gte: today, lt: new Date(today.getTime() + days * 86_400_000) } }],
  });
  const staleBefore = new Date(Date.now() - STALE_AFTER_MS);

  const [totals, active, byStatus, byProduct, riskByProduct, byCustomer, riskByCustomer, due7, due30, arrears, staleLoans, links] = await Promise.all([
    portfolioTotals(prisma, where, currency),
    prisma.lmsLoanSnapshot.count({ where: { AND: [where, { outstandingBalance: { gt: 0 } }] } }),
    prisma.lmsLoanSnapshot.groupBy({ by: ["loanStatus", "currency"], where, _count: true, _sum: sums }),
    prisma.lmsLoanSnapshot.groupBy({ by: ["productName", "currency"], where, _count: true, _sum: sums }),
    prisma.lmsLoanSnapshot.groupBy({ by: ["productName", "currency"], where: risky, _count: true, _sum: { outstandingBalance: true } }),
    prisma.lmsLoanSnapshot.groupBy({ by: ["customerId", "currency"], where, _count: true, _sum: sums }),
    prisma.lmsLoanSnapshot.groupBy({ by: ["customerId", "currency"], where: risky, _count: true, _sum: { outstandingBalance: true } }),
    prisma.lmsLoanSnapshot.groupBy({ by: ["currency"], where: dueWithin(7), _count: true, _sum: { nextDueAmount: true } }),
    prisma.lmsLoanSnapshot.groupBy({ by: ["currency"], where: dueWithin(30), _count: true, _sum: { nextDueAmount: true } }),
    prisma.lmsLoanSnapshot.findMany({
      where: risky,
      orderBy: [{ overdueAmount: "desc" }],
      take: 25,
      select: {
        id: true, externalLoanId: true, productName: true, loanStatus: true, currency: true, outstandingBalance: true, overdueAmount: true,
        nextDueAt: true, nextDueAmount: true, syncedAt: true,
        customer: { select: { id: true, reference: true, businessName: true, firstName: true, lastName: true, branch: { select: { name: true } } } },
      },
    }),
    prisma.lmsLoanSnapshot.count({ where: { AND: [where, { syncedAt: { lt: staleBefore } }] } }),
    prisma.lmsCustomerLink.groupBy({
      by: ["syncStatus"],
      where: { organizationId: user.organizationId, customer: { is: loanCustomerScope(user, input.branchId) } },
      _count: true,
    }),
  ]);

  // Loans follow their customer's branch.
  const customerIds = [...new Set(byCustomer.map((r) => r.customerId))];
  const branchOf = new Map<string, string>();
  for (let i = 0; i < customerIds.length; i += 5000) {
    const rows = await prisma.customer.findMany({ where: { id: { in: customerIds.slice(i, i + 5000) } }, select: { id: true, branchId: true } });
    for (const r of rows) branchOf.set(r.id, r.branchId);
  }
  const branchNames = await namesOf(prisma, "branch", [...branchOf.values()]);

  /** Groups loan rows (and their at-risk rows) by a key, then totals each group. */
  function breakdown<T extends LoanSums>(rows: T[], risk: T[], keyOf: (r: T) => string, missing: string, names?: Map<string, string>) {
    const groups = new Map<string, { rows: LoanSums[]; risk: LoanSums[] }>();
    const get = (k: string) => groups.get(k) ?? groups.set(k, { rows: [], risk: [] }).get(k)!;
    for (const r of rows) get(keyOf(r)).rows.push(r);
    for (const r of risk) get(keyOf(r)).risk.push(r);
    return [...groups.entries()]
      .map(([key, g]) => {
        const outstanding = loanSum(currency, g.rows, "outstandingBalance");
        return {
          name: key === "" ? missing : (names?.get(key) ?? key),
          loans: g.rows.reduce((t, r) => t + r._count, 0),
          principal: money(loanSum(currency, g.rows, "principalAmount"))!,
          outstanding: money(outstanding)!,
          overdue: money(loanSum(currency, g.rows, "overdueAmount"))!,
          inArrears: g.risk.reduce((t, r) => t + r._count, 0),
          portfolioAtRisk: parRate(loanSum(currency, g.risk, "outstandingBalance"), outstanding),
        };
      })
      .sort((a, b) => Number(b.outstanding) - Number(a.outstanding) || b.loans - a.loans);
  }
  const due = (rows: { currency: string | null; _count: number; _sum: { nextDueAmount: Prisma.Decimal | null } }[]) => ({
    loans: rows.reduce((t, r) => t + r._count, 0),
    amount: money(rows.reduce((t, r) => (r.currency == null || r.currency === currency ? t.add(D(r._sum.nextDueAmount)) : t), D(0)))!,
  });
  const statuses = new Map<string, LoanSums[]>();
  for (const r of byStatus) statuses.set(r.loanStatus, [...(statuses.get(r.loanStatus) ?? []), r]);

  return {
    meta,
    totals: {
      loans: totals.loans,
      activeLoans: active,
      borrowers: customerIds.length,
      principal: money(totals.principal)!,
      outstanding: money(totals.outstanding)!,
      overdue: money(totals.overdue)!,
      loansInArrears: totals.loansInArrears,
      atRiskOutstanding: money(totals.atRiskOutstanding)!,
      portfolioAtRisk: totals.portfolioAtRisk,
      otherCurrency: totals.otherCurrency,
    },
    freshness: {
      lastSyncedAt: totals.lastSyncedAt,
      oldestSyncedAt: totals.oldestSyncedAt,
      staleAfterHours: STALE_AFTER_MS / 3_600_000,
      /** Loans whose summary is older than staleAfterHours: shown, but may no longer match the LMS. */
      staleLoans,
      links: Object.fromEntries(links.map((l) => [l.syncStatus, l._count])) as Record<string, number>,
    },
    dueSoon: { next7Days: due(due7), next30Days: due(due30) },
    byStatus: [...statuses.entries()]
      .map(([status, rows]) => ({
        status,
        loans: rows.reduce((t, r) => t + r._count, 0),
        outstanding: money(loanSum(currency, rows, "outstandingBalance"))!,
        overdue: money(loanSum(currency, rows, "overdueAmount"))!,
      }))
      .sort((a, b) => Number(b.outstanding) - Number(a.outstanding) || b.loans - a.loans),
    byProduct: breakdown(byProduct, riskByProduct, (r) => r.productName ?? "", "Product not given"),
    byBranch: breakdown(byCustomer, riskByCustomer, (r) => branchOf.get(r.customerId) ?? "", "No branch", branchNames),
    arrears: arrears.map((l) => ({
      id: l.id,
      customerId: l.customer.id,
      customerName: customerName(l.customer),
      customerReference: l.customer.reference,
      branch: l.customer.branch.name,
      externalLoanId: l.externalLoanId,
      productName: l.productName,
      loanStatus: l.loanStatus,
      currency: l.currency ?? currency,
      outstanding: money(l.outstandingBalance),
      overdue: money(l.overdueAmount)!,
      nextDueAt: l.nextDueAt,
      nextDueAmount: money(l.nextDueAmount),
      syncedAt: l.syncedAt,
      stale: l.syncedAt < staleBefore,
    })),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Customers & activity
// ---------------------------------------------------------------------------------------------------------

const ACTIVITY_LABELS: Record<string, string> = {
  CALL: "Calls",
  EMAIL: "Emails",
  MEETING: "Meetings",
  FIELD_VISIT: "Field visits",
  BRANCH_VISIT: "Branch visits",
  NOTE: "Notes",
  OTHER: "Other",
};

export async function customersActivityReport(ctx: ReportCtx) {
  const { prisma, user, input } = ctx;
  requireAny(user, "customers.read", "tasks.read");
  const meta = await reportMeta(ctx);
  const period = { gte: input.from, lt: input.to };

  let customers = null;
  if (can(user, "customers.read")) {
    const live = { ...recordScope(user, input.branchId), deletedAt: null };
    const created = { ...live, createdAt: period };
    const [byBranchType, previous, fromLeads, byStatus] = await Promise.all([
      prisma.customer.groupBy({ by: ["branchId", "customerType"], where: created, _count: true }),
      prisma.customer.count({ where: { ...live, createdAt: { gte: meta.previousFrom, lt: input.from } } }),
      // A customer created by converting a lead takes the lead's source as its origin.
      prisma.lead.groupBy({ by: ["sourceId"], where: { organizationId: user.organizationId, deletedAt: null, convertedCustomer: { is: created } }, _count: true }),
      prisma.customer.groupBy({ by: ["status"], where: live, _count: true }),
    ]);
    const [branchNames, sourceNames] = await Promise.all([
      namesOf(prisma, "branch", byBranchType.map((r) => r.branchId)),
      namesOf(prisma, "leadSource", fromLeads.map((r) => r.sourceId)),
    ]);
    const total = byBranchType.reduce((t, r) => t + r._count, 0);
    const viaLeads = Math.min(fromLeads.reduce((t, r) => t + r._count, 0), total);
    const branches = new Map<string, { individual: number; business: number }>();
    for (const r of byBranchType) {
      const b = branches.get(r.branchId) ?? { individual: 0, business: 0 };
      if (r.customerType === "BUSINESS") b.business += r._count;
      else b.individual += r._count;
      branches.set(r.branchId, b);
    }
    customers = {
      totals: {
        newCustomers: total,
        newCustomersChange: change(total, previous),
        individual: byBranchType.reduce((t, r) => (r.customerType === "BUSINESS" ? t : t + r._count), 0),
        business: byBranchType.reduce((t, r) => (r.customerType === "BUSINESS" ? t + r._count : t), 0),
        fromLeads: viaLeads,
        addedDirectly: total - viaLeads,
        allCustomers: byStatus.reduce((t, r) => t + r._count, 0),
      },
      byBranch: [...branches.entries()]
        .map(([id, b]) => ({ id, name: branchNames.get(id) ?? "Unknown", ...b, total: b.individual + b.business }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
      byOrigin: [
        ...fromLeads.map((r) => ({ origin: `Converted lead · ${r.sourceId ? (sourceNames.get(r.sourceId) ?? "unknown source") : "no source recorded"}`, count: r._count })),
        ...(total - viaLeads > 0 ? [{ origin: "Added directly (not from a lead)", count: total - viaLeads }] : []),
      ].sort((a, b) => b.count - a.count),
      byStatus: byStatus.map((r) => ({ status: r.status as string, count: r._count })).sort((a, b) => b.count - a.count),
    };
  }

  let activity = null;
  if (can(user, "tasks.read")) {
    const where: Prisma.ActivityWhereInput = { AND: [activityScope(user), input.branchId ? { branchId: input.branchId } : {}, { occurredAt: period }] };
    const days = (input.to.getTime() - input.from.getTime()) / 86_400_000;
    const unit = days <= 45 ? "day" : days <= 200 ? "week" : "month";
    // The same visibility rules as activityScope(), in SQL, so the trend can be bucketed by date in the database.
    const conds = [Prisma.sql`a."organizationId" = ${user.organizationId}::uuid`];
    if (input.branchId) conds.push(Prisma.sql`a."branchId" = ${input.branchId}::uuid`);
    if (!canSeeAllBranches(user)) {
      conds.push(Prisma.sql`(a."branchId" = ANY(${user.branchIds}::uuid[]) OR a."createdById" = ${user.id}::uuid OR a."assignedToId" = ${user.id}::uuid)`);
    }
    const tz = meta.timezone;
    const [byTypeBranch, trend] = await Promise.all([
      prisma.activity.groupBy({ by: ["type", "branchId"], where, _count: true, _sum: { durationMinutes: true } }),
      prisma.$queryRaw<{ bucket: string; n: number }[]>`
        WITH b AS (
          SELECT generate_series(
            date_trunc(${unit}, ${input.from}::timestamptz AT TIME ZONE ${tz}),
            date_trunc(${unit}, (${input.to}::timestamptz - interval '1 second') AT TIME ZONE ${tz}),
            ('1 ' || ${unit})::interval
          ) AS bucket
        )
        SELECT to_char(b.bucket, 'YYYY-MM-DD') AS bucket, count(a.id)::int AS n
        FROM b
        LEFT JOIN crm."Activity" a
          ON date_trunc(${unit}, a."occurredAt" AT TIME ZONE ${tz}) = b.bucket
          AND a."occurredAt" >= ${input.from}::timestamptz AND a."occurredAt" < ${input.to}::timestamptz
          AND ${Prisma.join(conds, " AND ")}
        GROUP BY b.bucket
        ORDER BY b.bucket`,
    ]);
    const branchNames = await namesOf(prisma, "branch", byTypeBranch.map((r) => r.branchId));
    const byType = Object.entries(ACTIVITY_LABELS)
      .map(([type, label]) => {
        const rows = byTypeBranch.filter((r) => r.type === type);
        return { type, label, count: rows.reduce((t, r) => t + r._count, 0), minutes: rows.reduce((t, r) => t + (r._sum.durationMinutes ?? 0), 0) };
      })
      .filter((t) => t.count > 0);
    const countOf = (rows: { type: string; _count: number }[], ...types: string[]) => rows.reduce((t, r) => (types.includes(r.type) ? t + r._count : t), 0);
    const branchIds = [...new Set(byTypeBranch.map((r) => r.branchId))];
    activity = {
      totals: {
        activities: byTypeBranch.reduce((t, r) => t + r._count, 0),
        calls: countOf(byTypeBranch, "CALL"),
        visits: countOf(byTypeBranch, ...VISIT_TYPES),
        hours: Math.round((byType.reduce((t, r) => t + r.minutes, 0) / 60) * 10) / 10,
      },
      byType,
      byBranch: branchIds
        .map((id) => {
          const rows = byTypeBranch.filter((r) => r.branchId === id);
          return {
            id,
            name: id ? (branchNames.get(id) ?? "Unknown") : "No branch",
            calls: countOf(rows, "CALL"),
            visits: countOf(rows, ...VISIT_TYPES),
            other: countOf(rows, "EMAIL", "NOTE", "OTHER"),
            total: rows.reduce((t, r) => t + r._count, 0),
          };
        })
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
      trend: { unit, points: trend.map((t) => ({ start: t.bucket, count: Number(t.n) })) },
    };
  }

  return { meta, customers, activity };
}

// ---------------------------------------------------------------------------------------------------------
// Customer service (support tickets)
// ---------------------------------------------------------------------------------------------------------

type TicketFacts = {
  id: string;
  branchId: string | null;
  assignedToId: string | null;
  category: string;
  priority: string;
  status: string;
  createdAt: Date;
  dueAt: Date | null;
  firstResponseAt: Date | null;
  resolvedAt: Date | null;
};

const hoursBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 3_600_000;
const avgHours = (values: number[]) => (values.length ? Math.round((values.reduce((t, v) => t + v, 0) / values.length) * 10) / 10 : null);

/** Opened / resolved / open-now numbers and deadline performance for a set of tickets. */
function serviceStats(all: TicketFacts[], from: Date, to: Date, now: Date) {
  const inPeriod = (d: Date | null) => !!d && d >= from && d < to;
  const opened = all.filter((t) => inPeriod(t.createdAt));
  const resolved = all.filter((t) => inPeriod(t.resolvedAt));
  const openNow = all.filter((t) => (OPEN_TICKET_STATUSES as readonly string[]).includes(t.status));
  const withDeadline = resolved.filter((t) => t.dueAt);
  const met = withDeadline.filter((t) => t.resolvedAt! <= t.dueAt!).length;
  return {
    opened: opened.length,
    resolved: resolved.length,
    openNow: openNow.length,
    overdueNow: openNow.filter((t) => t.dueAt && t.dueAt < now).length,
    /** Of tickets resolved in the period that had a deadline, % resolved on time. */
    metDeadline: rate(met, withDeadline.length),
    /** Hours from logging to the first note, status change or escalation (tickets opened in the period). */
    avgFirstResponseHours: avgHours(opened.filter((t) => t.firstResponseAt).map((t) => hoursBetween(t.createdAt, t.firstResponseAt!))),
    /** Hours from logging to resolution (tickets resolved in the period). */
    avgResolutionHours: avgHours(resolved.map((t) => hoursBetween(t.createdAt, t.resolvedAt!))),
  };
}

export async function supportReport(ctx: ReportCtx) {
  const { prisma, user, input } = ctx;
  requireAny(user, "support.read");
  const meta = await reportMeta(ctx);
  const now = new Date();
  const scope: Prisma.SupportTicketWhereInput = {
    AND: [
      ticketScope(user),
      input.branchId ? { branchId: input.branchId } : {},
      // Opened or resolved in the period, or still open today.
      {
        OR: [
          { createdAt: { gte: input.from, lt: input.to } },
          { resolvedAt: { gte: input.from, lt: input.to } },
          { status: { in: [...OPEN_TICKET_STATUSES] } },
        ],
      },
    ],
  };
  const tickets: TicketFacts[] = await prisma.supportTicket.findMany({
    where: scope,
    select: { id: true, branchId: true, assignedToId: true, category: true, priority: true, status: true, createdAt: true, dueAt: true, firstResponseAt: true, resolvedAt: true },
    take: 50_000,
  });
  const [branchNames, people] = await Promise.all([
    namesOf(prisma, "branch", tickets.map((t) => t.branchId)),
    prisma.user.findMany({
      where: { id: { in: [...new Set(tickets.map((t) => t.assignedToId).filter((id): id is string => !!id))] } },
      select: { id: true, firstName: true, lastName: true },
    }),
  ]);
  const personNames = new Map(people.map((p) => [p.id, personName(p)]));

  const stats = (rows: TicketFacts[]) => serviceStats(rows, input.from, input.to, now);
  const groupBy = (keyOf: (t: TicketFacts) => string | null, nameOf: (key: string | null) => string) => {
    const groups = new Map<string | null, TicketFacts[]>();
    for (const t of tickets) groups.set(keyOf(t), [...(groups.get(keyOf(t)) ?? []), t]);
    return [...groups.entries()]
      .map(([key, rows]) => ({ name: nameOf(key), ...stats(rows) }))
      .filter((r) => r.opened + r.resolved + r.openNow > 0)
      .sort((a, b) => b.opened - a.opened || b.openNow - a.openNow || a.name.localeCompare(b.name));
  };
  const priorityOrder = ["CRITICAL", "HIGH", "NORMAL", "LOW"];

  return {
    meta,
    totals: { ...stats(tickets), complaints: tickets.filter((t) => t.createdAt >= input.from && t.createdAt < input.to && t.category.toLowerCase() === "complaint").length },
    byCategory: groupBy((t) => t.category, (k) => k ?? "—"),
    byPriority: groupBy((t) => t.priority, (k) => (k ? k.charAt(0) + k.slice(1).toLowerCase() : "—")).sort(
      (a, b) => priorityOrder.indexOf(a.name.toUpperCase()) - priorityOrder.indexOf(b.name.toUpperCase()),
    ),
    byBranch: groupBy((t) => t.branchId, (k) => (k ? (branchNames.get(k) ?? "Unknown") : "No branch")),
    byPerson: groupBy((t) => t.assignedToId, (k) => (k ? (personNames.get(k) ?? "Unknown") : "Unassigned")),
  };
}
