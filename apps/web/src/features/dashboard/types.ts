import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@mfcrm/api/router";

export type DashboardSummary = inferRouterOutputs<AppRouter>["dashboard"]["summary"];
export type DashboardOpportunities = NonNullable<DashboardSummary["opportunities"]>;
export type DashboardLeads = NonNullable<DashboardSummary["leads"]>;
export type DashboardActivity = NonNullable<DashboardSummary["activity"]>;
export type DashboardTasks = NonNullable<DashboardSummary["tasks"]>;
export type DashboardTask = DashboardTasks["today"][number];
export type DashboardCampaign = NonNullable<DashboardSummary["campaigns"]>[number];
export type DashboardCreditReview = NonNullable<DashboardSummary["creditReview"]>;
export type DashboardCustomerSupport = NonNullable<DashboardSummary["customerSupport"]>;

export interface DateRange {
  key: string;
  label: string;
  from: Date;
  to: Date;
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Preset reporting periods. `to` is exclusive. */
export function dateRanges(now = new Date()): DateRange[] {
  const today = startOfDay(now);
  const tomorrow = new Date(today.getTime() + 86_400_000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const quarterStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
  const yearStart = new Date(now.getFullYear(), 0, 1);
  return [
    { key: "this-month", label: "This month", from: monthStart, to: tomorrow },
    { key: "last-month", label: "Last month", from: lastMonthStart, to: monthStart },
    { key: "last-30", label: "Last 30 days", from: new Date(tomorrow.getTime() - 30 * 86_400_000), to: tomorrow },
    { key: "this-quarter", label: "This quarter", from: quarterStart, to: tomorrow },
    { key: "this-year", label: "This year", from: yearStart, to: tomorrow },
  ];
}

const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const withYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** "1 Oct – 30 Oct 2026" for display (to is exclusive, so show the day before). */
export function rangeLabel(r: DateRange) {
  const last = new Date(r.to.getTime() - 86_400_000);
  return `${short.format(r.from)} – ${withYear.format(last)}`;
}
