import { z } from "zod";
import { Prisma } from "@prisma/client";
import { protectedProcedure, router } from "../../trpc/trpc.js";
import { assertBranchAccess, branchScope } from "../../lib/scope.js";
import { money } from "../../lib/records.js";
import type { SessionUser } from "../../trpc/context.js";
import { getPipelineStages } from "../settings/settings.service.js";
import { opportunityInclude, toOpportunityItem } from "../opportunities/opportunities.service.js";
import { activityScope } from "../tasks/activities.service.js";
import { campaignVisibility } from "../leads/campaign-link.js";
import { dayBounds, OPEN_TASK_STATUSES, taskInclude, toTaskItem } from "../tasks/tasks.service.js";

// Read-only aggregator over the leads and opportunities modules. Each section is returned only when the
// user may read the underlying data; branch scoping matches the modules' own list endpoints.

const summaryInput = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  branchId: z.string().uuid().optional(),
  opportunitiesPage: z.number().int().min(1).default(1),
});

// Meetings in the activity chart include field and branch visits.
const MEETING_TYPES = new Set(["MEETING", "FIELD_VISIT", "BRANCH_VISIT"]);
const DAY_MS = 86_400_000;

const pct = (current: number, previous: number) =>
  previous === 0 ? (current === 0 ? 0 : null) : Math.round(((current - previous) / previous) * 1000) / 10;

/** "2026-10-30" for a date in the organization's timezone. */
const dayKey = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

function scope(user: SessionUser, branchId?: string) {
  if (branchId) assertBranchAccess(user, branchId);
  return branchId ? { ...branchScope(user), branchId } : branchScope(user);
}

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
    const isLoanOfficer = user.employeeTypeCode === "LOAN_OFFICER";
    const isCreditAnalyst = user.employeeTypeCode === "CREDIT_ANALYST";
    const isCustomerService = user.employeeTypeCode === "CUSTOMER_SERVICE";

    // ---- Branch team ----
    let team = null;
    if (user.employeeTypeCode === "BRANCH_MANAGER") {
      const teamScope = input.branchId
        ? scope(user, input.branchId)
        : branchScope(user);
      const [activeStaff, loanOfficers, overdueTasks] = await Promise.all([
        prisma.user.count({
          where: { ...teamScope, status: "ACTIVE", deletedAt: null },
        }),
        prisma.user.count({
          where: {
            ...teamScope,
            status: "ACTIVE",
            deletedAt: null,
            employeeType: { code: "LOAN_OFFICER", isActive: true },
          },
        }),
        prisma.task.count({
          where: {
            ...teamScope,
            status: { in: [...OPEN_TASK_STATUSES] },
            dueAt: { lt: now },
          },
        }),
      ]);
      team = { activeStaff, loanOfficers, overdueTasks };
    }

    // ---- Credit review queue ----
    let creditReview = null;
    if (isCreditAnalyst && can("leads.read")) {
      const reviewCases: Prisma.LeadWhereInput = {
        ...where,
        deletedAt: null,
        journeyPhase: { in: ["QUALIFICATION", "CONVERSION"] },
        status: { notIn: ["CONVERTED", "DISQUALIFIED", "LOST"] },
      };
      const branchAccess = branchScope(user);
      const [inQualification, qualified, pendingDocuments, cases] = await Promise.all([
        prisma.lead.count({ where: { ...where, deletedAt: null, journeyPhase: "QUALIFICATION", status: { notIn: ["CONVERTED", "DISQUALIFIED", "LOST"] } } }),
        prisma.lead.count({ where: { ...where, deletedAt: null, status: "QUALIFIED" } }),
        can("documents.read")
          ? prisma.customerDocument.count({
              where: {
                organizationId: user.organizationId,
                status: "PENDING_VERIFICATION",
                OR: [{ lead: { is: { ...branchAccess, deletedAt: null } } }, { customer: { is: { ...branchAccess, deletedAt: null } } }],
              },
            })
          : Promise.resolve(0),
        prisma.lead.findMany({
          where: reviewCases,
          select: {
            id: true,
            reference: true,
            firstName: true,
            lastName: true,
            businessName: true,
            status: true,
            journeyPhase: true,
            updatedAt: true,
            branch: { select: { name: true } },
            service: { select: { name: true } },
          },
          orderBy: { updatedAt: "desc" },
          take: 6,
        }),
      ]);
      creditReview = { inQualification, qualified, pendingDocuments, cases };
    }

    // ---- Customer service queue ----
    let customerSupport = null;
    if (isCustomerService && can("support.read")) {
      const openStatuses = ["OPEN", "ASSIGNED", "IN_PROGRESS", "WAITING_FOR_CUSTOMER", "ESCALATED", "REOPENED"] as const;
      const activeTickets = { ...where, status: { in: [...openStatuses] } };
      const [open, overdue, unassigned, urgent, queue] = await Promise.all([
        prisma.supportTicket.count({ where: activeTickets }),
        prisma.supportTicket.count({ where: { ...activeTickets, dueAt: { lt: now } } }),
        prisma.supportTicket.count({ where: { ...activeTickets, assignedToId: null } }),
        prisma.supportTicket.count({ where: { ...activeTickets, priority: { in: ["HIGH", "CRITICAL"] } } }),
        prisma.supportTicket.findMany({
          where: activeTickets,
          select: {
            id: true,
            reference: true,
            subject: true,
            category: true,
            status: true,
            priority: true,
            dueAt: true,
            updatedAt: true,
            customer: { select: { firstName: true, lastName: true, businessName: true } },
            branch: { select: { name: true } },
          },
          orderBy: [{ priority: "desc" }, { dueAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
          take: 6,
        }),
      ]);
      customerSupport = { open, overdue, unassigned, urgent, queue };
    }

    // ---- Opportunities ----
    let opportunities = null;
    if (can("opportunities.read")) {
      const live = { ...where, ...(isLoanOfficer ? { ownerId: user.id } : {}), deletedAt: null };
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
      const live = { ...where, ...(isLoanOfficer ? { ownerId: user.id } : {}), deletedAt: null };
      const [newNow, newPrev, cohortNow, cohortPrev] = await Promise.all([
        prisma.lead.count({ where: { ...live, createdAt: { gte: from, lt: to } } }),
        prisma.lead.count({ where: { ...live, createdAt: { gte: prevFrom, lt: from } } }),
        prisma.lead.groupBy({ by: ["status"], where: { ...live, createdAt: { gte: from, lt: to } }, _count: true }),
        prisma.lead.groupBy({ by: ["status"], where: { ...live, createdAt: { gte: prevFrom, lt: from } }, _count: true }),
      ]);

      // Conversion rate: share of leads created in the period that have converted so far.
      const rate = (rows: { status: string; _count: number }[]) => {
        const total = rows.reduce((n, r) => n + r._count, 0);
        const converted = rows.find((r) => r.status === "CONVERTED")?._count ?? 0;
        return total === 0 ? null : Math.round((converted / total) * 1000) / 10;
      };
      const rateNow = rate(cohortNow);
      const ratePrev = rate(cohortPrev);

      leads = {
        newLeads: { count: newNow, change: pct(newNow, newPrev) },
        conversionRate: { value: rateNow, changePts: rateNow != null && ratePrev != null ? Math.round((rateNow - ratePrev) * 10) / 10 : null },
      };
    }

    // ---- Sales activity (logged calls, emails, meetings) and my upcoming tasks ----
    let activity = null;
    let tasks = null;
    if (can("tasks.read")) {
      const { startOfToday, startOfTomorrow, endOfWeek } = dayBounds(org.timezone, now);
      const weekStart = new Date(startOfToday.getTime() - 6 * DAY_MS);
      const activityFrom = new Date(weekStart.getTime() - 7 * DAY_MS); // this week + previous week for the change

      const [activityRows, myTasks] = await Promise.all([
        prisma.activity.findMany({
          where: {
            AND: [
              activityScope(user),
              isLoanOfficer ? { OR: [{ createdById: user.id }, { assignedToId: user.id }] } : {},
              input.branchId ? { branchId: input.branchId } : {},
              { occurredAt: { gte: activityFrom } },
            ],
          },
          select: { type: true, occurredAt: true },
          take: 20_000,
        }),
        // A personal list: always the signed-in user's own open tasks, regardless of the branch filter.
        prisma.task.findMany({
          where: { organizationId: user.organizationId, assignedToId: user.id, status: { in: [...OPEN_TASK_STATUSES] }, dueAt: { not: null, lt: endOfWeek } },
          include: taskInclude,
          orderBy: { dueAt: "asc" },
          take: 200,
        }),
      ]);

      const days = Array.from({ length: 7 }, (_, i) => dayKey(new Date(weekStart.getTime() + i * DAY_MS), org.timezone));
      const buckets = new Map(days.map((d) => [d, { day: d, calls: 0, emails: 0, meetings: 0 }]));
      let previousWeek = 0;
      for (const a of activityRows) {
        const field = a.type === "CALL" ? "calls" : a.type === "EMAIL" ? "emails" : MEETING_TYPES.has(a.type) ? "meetings" : null;
        if (!field) continue;
        const b = buckets.get(dayKey(a.occurredAt, org.timezone));
        if (b) b[field] += 1;
        else if (a.occurredAt < weekStart) previousWeek += 1;
      }
      const daysOut = [...buckets.values()];
      const thisWeek = daysOut.reduce((n, d) => n + d.calls + d.emails + d.meetings, 0);
      activity = { days: daysOut, total: thisWeek, change: pct(thisWeek, previousWeek) };

      const items = myTasks.map((t) => toTaskItem(t, now));
      tasks = {
        today: items.filter((t) => t.dueAt! >= startOfToday && t.dueAt! < startOfTomorrow),
        week: items.filter((t) => t.dueAt! >= startOfToday),
        overdue: items.filter((t) => t.dueAt! < startOfToday),
      };
    }

    // ---- Campaigns: live ones with their lead, conversion and won-value counts ----
    let campaigns = null;
    if (can("campaigns.read")) {
      const rows = await prisma.campaign.findMany({
        where: {
          AND: [
            campaignVisibility(user),
            { status: { in: ["RUNNING", "SCHEDULED", "APPROVED"] } },
            input.branchId ? { OR: [{ branchId: null }, { branchId: input.branchId }] } : {},
          ],
        },
        select: { id: true, name: true, reference: true, status: true, channel: true, startsAt: true, endsAt: true, targetLeads: true, targetConversions: true, budget: true, actualSpend: true, currency: true },
        orderBy: [{ status: "desc" }, { startsAt: "asc" }],
        take: 5,
      });
      const ids = rows.map((c) => c.id);
      const [leadCounts, convertedCounts, won] = ids.length
        ? await Promise.all([
            prisma.lead.groupBy({ by: ["campaignId"], where: { campaignId: { in: ids }, deletedAt: null }, _count: true }),
            prisma.lead.groupBy({ by: ["campaignId"], where: { campaignId: { in: ids }, deletedAt: null, status: "CONVERTED" }, _count: true }),
            prisma.opportunity.groupBy({ by: ["campaignId"], where: { campaignId: { in: ids }, deletedAt: null, status: "WON", currency }, _sum: { estimatedValue: true } }),
          ])
        : [[], [], []];
      const count = (list: { campaignId: string | null; _count: number }[], id: string) => list.find((r) => r.campaignId === id)?._count ?? 0;
      campaigns = rows.map((c) => {
        const wonValue = won.find((r) => r.campaignId === c.id)?._sum.estimatedValue ?? new Prisma.Decimal(0);
        const spend = c.actualSpend ?? null;
        return {
          id: c.id,
          name: c.name,
          reference: c.reference,
          status: c.status,
          channel: c.channel,
          startsAt: c.startsAt,
          endsAt: c.endsAt,
          leads: count(leadCounts, c.id),
          targetLeads: c.targetLeads,
          conversions: count(convertedCounts, c.id),
          targetConversions: c.targetConversions,
          wonValue: money(wonValue)!,
          spend: money(spend),
          budget: money(c.budget),
          currency: c.currency ?? currency,
          /** (won value − spend) ÷ spend, as a percentage; null until spend is recorded. */
          roi: spend && spend.gt(0) ? Math.round(wonValue.sub(spend).div(spend).mul(100).toNumber()) : null,
        };
      });
    }

    return { currency, timezone: org.timezone, generatedAt: now, team, creditReview, customerSupport, opportunities, leads, activity, tasks, campaigns };
  }),
});
