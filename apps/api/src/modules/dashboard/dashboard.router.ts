import { z } from "zod";
import { Prisma } from "@prisma/client";
import { protectedProcedure, router } from "../../trpc/trpc.js";
import { assertBranchAccess, branchScope } from "../../lib/scope.js";
import { money } from "../../lib/records.js";
import type { SessionUser } from "../../trpc/context.js";
import { getPipelineStages } from "../settings/settings.service.js";
import { leadName, opportunityInclude, toOpportunityItem } from "../opportunities/opportunities.service.js";

// Read-only aggregator over the leads and opportunities modules. Each section is returned only when the
// user may read the underlying data; branch scoping matches the modules' own list endpoints.

const summaryInput = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  branchId: z.string().uuid().optional(),
  opportunitiesPage: z.number().int().min(1).default(1),
});

const CLOSED_LEAD_STATUSES = ["CONVERTED", "LOST", "DISQUALIFIED"] as const;
const DAY_MS = 86_400_000;

const pct = (current: number, previous: number) =>
  previous === 0 ? (current === 0 ? 0 : null) : Math.round(((current - previous) / previous) * 1000) / 10;

/** "2026-10-30" for a date in the organization's timezone. */
const dayKey = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** Milliseconds the timezone is ahead of UTC at the given instant (e.g. +2h for Africa/Lusaka). */
function tzOffsetMs(timeZone: string, at: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** Midnight today in the organization's timezone, as a UTC instant. */
function startOfDay(timeZone: string, at: Date) {
  const [y, m, d] = dayKey(at, timeZone).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!) - tzOffsetMs(timeZone, at));
}

function scope(user: SessionUser, branchId?: string) {
  if (branchId) assertBranchAccess(user, branchId);
  return branchId ? { ...branchScope(user), branchId } : branchScope(user);
}

const personName = (p: { firstName: string; lastName: string }) => `${p.firstName.trim()} ${p.lastName.trim()}`.trim();

export const dashboardRouter = router({
  summary: protectedProcedure.input(summaryInput).query(async ({ ctx, input }) => {
    const { user, prisma } = ctx;
    const can = (p: string) => user.permissions.includes(p);
    const where = scope(user, input.branchId);
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: user.organizationId }, select: { currency: true, timezone: true } });
    const currency = org.currency;
    const from = input.from;
    const to = input.to;
    const span = Math.max(to.getTime() - from.getTime(), DAY_MS);
    const prevFrom = new Date(from.getTime() - span);
    const now = new Date();

    // ---- Opportunities ----
    let opportunities = null;
    if (can("opportunities.read")) {
      const live = { ...where, deletedAt: null };
      const [stages, open, wonNow, wonPrev, recent, recentTotal, otherCurrencyOpen] = await Promise.all([
        getPipelineStages(prisma, user.organizationId),
        prisma.opportunity.findMany({
          where: { ...live, status: "OPEN", currency },
          select: { stage: true, estimatedValue: true, probability: true },
          take: 5000,
        }),
        prisma.opportunity.aggregate({
          where: { ...live, status: "WON", currency, wonAt: { gte: from, lt: to } },
          _sum: { estimatedValue: true },
          _count: true,
        }),
        prisma.opportunity.aggregate({
          where: { ...live, status: "WON", currency, wonAt: { gte: prevFrom, lt: from } },
          _sum: { estimatedValue: true },
        }),
        prisma.opportunity.findMany({
          where: { ...live, status: "OPEN" },
          include: opportunityInclude,
          orderBy: [{ expectedCloseAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
          skip: (input.opportunitiesPage - 1) * 5,
          take: 5,
        }),
        prisma.opportunity.count({ where: { ...live, status: "OPEN" } }),
        prisma.opportunity.count({ where: { ...live, status: "OPEN", NOT: { currency } } }),
      ]);

      const byStage = new Map(stages.map((s) => [s, { stage: s, count: 0, value: new Prisma.Decimal(0) }]));
      let openValue = new Prisma.Decimal(0);
      let weighted = new Prisma.Decimal(0);
      for (const o of open) {
        const v = o.estimatedValue ?? new Prisma.Decimal(0);
        openValue = openValue.add(v);
        weighted = weighted.add(v.mul(o.probability ?? 0).div(100));
        const bucket = byStage.get(o.stage) ?? { stage: o.stage, count: 0, value: new Prisma.Decimal(0) };
        bucket.count += 1;
        bucket.value = bucket.value.add(v);
        byStage.set(o.stage, bucket);
      }
      const wonValue = wonNow._sum.estimatedValue ?? new Prisma.Decimal(0);
      const wonPrevValue = wonPrev._sum.estimatedValue ?? new Prisma.Decimal(0);

      opportunities = {
        won: { value: money(wonValue)!, count: wonNow._count, change: pct(wonValue.toNumber(), wonPrevValue.toNumber()) },
        open: { value: money(openValue)!, count: open.length, weightedForecast: money(weighted)!, otherCurrencyCount: otherCurrencyOpen },
        pipeline: [...byStage.values()].map((s) => ({ stage: s.stage, count: s.count, value: money(s.value)! })),
        recent: { items: recent.map(toOpportunityItem), total: recentTotal, page: input.opportunitiesPage, pageSize: 5 },
      };
    }

    // ---- Leads ----
    let leads = null;
    if (can("leads.read")) {
      const live = { ...where, deletedAt: null };
      const startOfToday = startOfDay(org.timezone, now);
      const weekStart = new Date(startOfToday.getTime() - 6 * DAY_MS);
      const activityFrom = new Date(weekStart.getTime() - 7 * DAY_MS); // two weeks: this week + previous for the change
      const todayKey = dayKey(now, org.timezone);

      const [newNow, newPrev, cohortNow, cohortPrev, activityRows, followUps] = await Promise.all([
        prisma.lead.count({ where: { ...live, createdAt: { gte: from, lt: to } } }),
        prisma.lead.count({ where: { ...live, createdAt: { gte: prevFrom, lt: from } } }),
        prisma.lead.groupBy({ by: ["status"], where: { ...live, createdAt: { gte: from, lt: to } }, _count: true }),
        prisma.lead.groupBy({ by: ["status"], where: { ...live, createdAt: { gte: prevFrom, lt: from } }, _count: true }),
        prisma.lead.findMany({
          where: {
            ...live,
            OR: [{ createdAt: { gte: activityFrom } }, { firstContactAt: { gte: activityFrom } }, { convertedAt: { gte: activityFrom } }],
          },
          select: { createdAt: true, firstContactAt: true, convertedAt: true },
          take: 10_000,
        }),
        prisma.lead.findMany({
          where: { ...live, status: { notIn: [...CLOSED_LEAD_STATUSES] }, nextFollowUpAt: { not: null, lt: new Date(now.getTime() + 7 * DAY_MS) } },
          select: {
            id: true,
            reference: true,
            firstName: true,
            lastName: true,
            businessName: true,
            nextFollowUpAt: true,
            journeyPhase: true,
            owner: { select: { firstName: true, lastName: true } },
            service: { select: { name: true } },
          },
          orderBy: { nextFollowUpAt: "asc" },
          take: 200,
        }),
      ]);

      // Conversion rate: share of leads created in the period that have converted so far.
      const rate = (rows: { status: string; _count: number }[]) => {
        const total = rows.reduce((n, r) => n + r._count, 0);
        const converted = rows.find((r) => r.status === "CONVERTED")?._count ?? 0;
        return total === 0 ? null : Math.round((converted / total) * 1000) / 10;
      };
      const rateNow = rate(cohortNow);
      const ratePrev = rate(cohortPrev);

      // Last 7 days of lead activity, bucketed by day in the organization's timezone.
      const days = Array.from({ length: 7 }, (_, i) => dayKey(new Date(weekStart.getTime() + i * DAY_MS), org.timezone));
      const buckets = new Map(days.map((d) => [d, { day: d, newLeads: 0, firstContacts: 0, conversions: 0 }]));
      let previousWeek = 0;
      const bump = (d: Date | null, field: "newLeads" | "firstContacts" | "conversions") => {
        if (!d) return;
        const b = buckets.get(dayKey(d, org.timezone));
        if (b) b[field] += 1;
        else if (d >= activityFrom && d < weekStart) previousWeek += 1;
      };
      for (const r of activityRows) {
        bump(r.createdAt, "newLeads");
        bump(r.firstContactAt, "firstContacts");
        bump(r.convertedAt, "conversions");
      }
      const activity = [...buckets.values()];
      const thisWeek = activity.reduce((n, d) => n + d.newLeads + d.firstContacts + d.conversions, 0);

      const toFollowUp = (l: (typeof followUps)[number]) => ({
        id: l.id,
        reference: l.reference,
        name: leadName(l),
        dueAt: l.nextFollowUpAt!,
        phase: l.journeyPhase,
        service: l.service?.name ?? null,
        owner: l.owner ? personName(l.owner) : null,
      });
      const overdue = followUps.filter((l) => l.nextFollowUpAt! < startOfToday);
      const today = followUps.filter((l) => l.nextFollowUpAt! >= startOfToday && dayKey(l.nextFollowUpAt!, org.timezone) === todayKey);
      const week = followUps.filter((l) => l.nextFollowUpAt! >= startOfToday);

      leads = {
        newLeads: { count: newNow, change: pct(newNow, newPrev) },
        conversionRate: { value: rateNow, changePts: rateNow != null && ratePrev != null ? Math.round((rateNow - ratePrev) * 10) / 10 : null },
        activity: { days: activity, total: thisWeek, change: pct(thisWeek, previousWeek) },
        followUps: {
          today: today.map(toFollowUp),
          week: week.map(toFollowUp),
          overdue: overdue.map(toFollowUp),
        },
      };
    }

    return { currency, timezone: org.timezone, generatedAt: now, opportunities, leads };
  }),
});
