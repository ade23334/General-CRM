import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AlertCircle, Banknote, Briefcase, CalendarDays, Check, ChevronDown, ClipboardCheck, Columns3, Download, FileSearch, LifeBuoy, Plus, Target, UserPlus, UserCheck, Users } from "lucide-react";
import { ErrorNotice, Select } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { useCan, useMe } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import ActivityCard from "./components/ActivityCard";
import TasksCard from "./components/TasksCard";
import CampaignsCard from "./components/CampaignsCard";
import KpiCard from "./components/KpiCard";
import OpportunitiesCard from "./components/OpportunitiesCard";
import PipelineCard from "./components/PipelineCard";
import CreditReviewCard from "./components/CreditReviewCard";
import SupportQueueCard from "./components/SupportQueueCard";
import { dateRanges, rangeLabel, type DashboardSummary, type DateRange } from "./types";

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Small click-to-open menu that closes on outside click or Escape. */
function Menu({ trigger, children, align = "right" }: { trigger: (open: boolean) => ReactNode; children: (close: () => void) => ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative" onClick={(e) => (e.target as HTMLElement).closest("[data-menu-trigger]") && setOpen((v) => !v)}>
      {trigger(open)}
      {open && (
        <div role="menu" className={cn("absolute z-30 mt-2 min-w-56 rounded-xl border border-line bg-white p-1.5 shadow-lg", align === "right" ? "right-0" : "left-0")}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const menuItem = "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-ink hover:bg-surface";

function exportCsv(summary: DashboardSummary, range: DateRange, branchName: string, brandName: string, organizationName: string) {
  const rows: (string | number | null)[][] = [
    [`${brandName} CRM — dashboard export`],
    ["Institution", organizationName],
    ["Period", rangeLabel(range)],
    ["Branch", branchName],
    ["Generated", new Date(summary.generatedAt).toISOString()],
    ["Currency", summary.currency],
    [],
  ];
  if (summary.opportunities) {
    const o = summary.opportunities;
    rows.push(["Won value", o.won.value], ["Won deals", o.won.count], ["Open pipeline", o.open.value], ["Open opportunities", o.open.count], ["Weighted forecast", o.open.weightedForecast], []);
    rows.push(["Stage", "Open deals", "Value"], ...o.pipeline.map((s) => [s.stage, s.count, s.value]), []);
  }
  if (summary.activity) {
    rows.push([], ["Day", "Calls", "Emails", "Meetings"], ...summary.activity.days.map((d) => [d.day, d.calls, d.emails, d.meetings]));
  }
  if (summary.leads) {
    const l = summary.leads;
    rows.push(["New leads", l.newLeads.count], ["Conversion rate (%)", l.conversionRate.value], []);
  }
  if (summary.creditReview) {
    rows.push(
      ["Cases in qualification", summary.creditReview.inQualification],
      ["Qualified prospects", summary.creditReview.qualified],
      ["Documents pending verification", summary.creditReview.pendingDocuments],
      [],
    );
  }
  if (summary.customerSupport) {
    rows.push(
      ["Open support tickets", summary.customerSupport.open],
      ["Overdue tickets", summary.customerSupport.overdue],
      ["Unassigned tickets", summary.customerSupport.unassigned],
      ["High-priority tickets", summary.customerSupport.urgent],
      [],
    );
  }
  const csv = rows.map((r) => r.map((c) => (c == null ? "" : /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  const brandSlug = brandName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "crm";
  a.download = `${brandSlug}-dashboard-${range.key}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function DashboardPage() {
  const trpc = useTRPC();
  const branding = useQuery(trpc.auth.branding.queryOptions());
  const me = useMe();
  const can = useCan();
  const ranges = useMemo(() => dateRanges(), []);
  const [rangeKey, setRangeKey] = useState("this-month");
  const [branchId, setBranchId] = useState("");
  const [opportunitiesPage, setOpportunitiesPage] = useState(1);
  const range = ranges.find((r) => r.key === rangeKey) ?? ranges[0]!;
  const allBranches = can("data.all_branches");
  const isBranchManager = me?.employeeTypeCode === "BRANCH_MANAGER";
  const isLoanOfficer = me?.employeeTypeCode === "LOAN_OFFICER";
  const isCreditAnalyst = me?.employeeTypeCode === "CREDIT_ANALYST";
  const isCustomerService = me?.employeeTypeCode === "CUSTOMER_SERVICE";
  const canChooseBranch = allBranches || isBranchManager;

  const branches = useQuery({ ...trpc.branches.options.queryOptions(), enabled: canChooseBranch });
  const summary = useQuery({
    ...trpc.dashboard.summary.queryOptions({ from: range.from, to: range.to, branchId: branchId || undefined, opportunitiesPage }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const data = summary.data;
  const currency = data?.currency ?? "ZMW";
  const loading = summary.isPending;
  const branchName = branchId
    ? (branches.data?.find((b) => b.id === branchId)?.name ?? "Branch")
    : allBranches
      ? "All branches"
      : me?.primaryBranchName ?? "Your branches";

  useEffect(() => {
    if (!branchId && isBranchManager && me?.primaryBranchId) {
      setBranchId(me.primaryBranchId);
    }
  }, [branchId, isBranchManager, me?.primaryBranchId]);

  const createOptions = [
    { show: can("leads.manage"), to: "/leads/new", label: "New lead", hint: "Start a lead journey", icon: UserPlus },
    { show: can("customers.manage"), to: "/customers/new", label: "New customer", hint: "Add an existing client", icon: Users },
    { show: can("opportunities.manage"), to: "/opportunities/new", label: "New opportunity", hint: "For a customer or lead", icon: Briefcase },
  ].filter((o) => o.show);

  const generatedAt = data ? new Date(data.generatedAt) : new Date();

  return (
    <div className="mx-auto max-w-[1600px]">
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-4">
            <h1 className="text-4xl font-bold tracking-tight text-heading">Dashboard</h1>
            <span className="rounded-md border border-ink/70 px-2.5 py-0.5 text-sm text-ink">{branchName}</span>
          </div>
          <p className="mt-2 text-[17px] text-ink-muted">
            {greeting(new Date().getHours())}, {me?.firstName.trim()}.{" "}
            {isBranchManager
              ? `Here's how ${branchName} is performing today.`
              : isLoanOfficer
                ? "Here's your pipeline, leads, and follow-ups for today."
                : isCreditAnalyst
                  ? "Review qualified prospects and keep application documents moving."
                  : isCustomerService
                    ? "Stay on top of customer queries, escalations, and follow-ups."
                    : "Here's where your business stands today."}
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          {canChooseBranch && (
            <Select
              aria-label="Branch"
              value={branchId}
              onChange={(e) => {
                setBranchId(e.target.value);
                setOpportunitiesPage(1);
              }}
              className="h-11 w-auto min-w-44 shadow-sm"
            >
              {allBranches && <option value="">All branches</option>}
              {branches.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          )}

          <Menu
            align="left"
            trigger={(open) => (
              <button
                data-menu-trigger
                aria-haspopup="menu"
                aria-expanded={open}
                className="flex h-11 items-center gap-2.5 rounded-lg border border-line bg-white px-4 text-[15px] text-ink shadow-sm hover:bg-surface"
              >
                <CalendarDays className="size-5 text-ink-muted" aria-hidden /> {rangeLabel(range)}
                <ChevronDown className="size-4 text-ink-muted" aria-hidden />
              </button>
            )}
          >
            {(close) =>
              ranges.map((r) => (
                <button
                  key={r.key}
                  role="menuitemradio"
                  aria-checked={r.key === rangeKey}
                  onClick={() => {
                    setRangeKey(r.key);
                    setOpportunitiesPage(1);
                    close();
                  }}
                  className={menuItem}
                >
                  <Check className={cn("size-4", r.key === rangeKey ? "text-navy" : "invisible")} aria-hidden />
                  <span className="flex-1">{r.label}</span>
                  <span className="text-xs text-ink-muted">{rangeLabel(r)}</span>
                </button>
              ))
            }
          </Menu>

          <button
            onClick={() => data && branding.data && exportCsv(data, range, branchName, branding.data.brandName, branding.data.organizationName)}
            disabled={!data}
            className="flex h-11 items-center gap-2.5 rounded-lg border border-line bg-white px-4 text-[15px] text-ink shadow-sm hover:bg-surface disabled:opacity-50"
          >
            <Download className="size-5 text-ink-muted" aria-hidden /> Export
          </button>

          {createOptions.length > 0 && (
            <Menu
              trigger={(open) => (
                <button
                  data-menu-trigger
                  aria-haspopup="menu"
                  aria-expanded={open}
                  className="flex h-11 items-center gap-2.5 rounded-lg bg-navy px-5 text-[15px] font-medium text-white shadow-sm hover:bg-navy-hover"
                >
                  <Plus className="size-5" aria-hidden /> Create new <ChevronDown className="size-4" aria-hidden />
                </button>
              )}
            >
              {(close) =>
                createOptions.map((o) => (
                  <Link key={o.to} to={o.to} role="menuitem" onClick={close} className={menuItem}>
                    <o.icon className="size-4 text-link" aria-hidden />
                    <span>
                      <span className="block font-medium">{o.label}</span>
                      <span className="block text-xs text-ink-muted">{o.hint}</span>
                    </span>
                  </Link>
                ))
              }
            </Menu>
          )}
        </div>
      </div>

      <ErrorNotice error={summary.error} className="mt-6" />

      {data?.team && (
        <div className="mt-6 grid gap-6 sm:grid-cols-3">
          <KpiCard
            label="Active team members"
            value={String(data.team.activeStaff)}
            icon={Users}
            context="assigned to this branch"
            loading={loading}
          />
          <KpiCard
            label="Loan officers"
            value={String(data.team.loanOfficers)}
            icon={UserCheck}
            context="active in this branch"
            loading={loading}
          />
          <KpiCard
            label="Overdue tasks"
            value={String(data.team.overdueTasks)}
            icon={AlertCircle}
            context="need branch attention"
            loading={loading}
          />
        </div>
      )}

      {data?.creditReview && (
        <>
          <div className="mt-6 grid gap-6 sm:grid-cols-3">
            <KpiCard
              label="Cases in qualification"
              value={String(data.creditReview.inQualification)}
              icon={ClipboardCheck}
              context="active cases awaiting review"
              loading={loading}
            />
            <KpiCard
              label="Qualified prospects"
              value={String(data.creditReview.qualified)}
              icon={UserCheck}
              context="ready for conversion"
              loading={loading}
            />
            <KpiCard
              label="Documents to verify"
              value={String(data.creditReview.pendingDocuments)}
              icon={FileSearch}
              context="awaiting verification"
              loading={loading}
            />
          </div>
          <div className="mt-6">
            <CreditReviewCard data={data.creditReview} />
          </div>
        </>
      )}

      {data?.customerSupport && (
        <>
          <div className="mt-6 grid gap-6 sm:grid-cols-2 2xl:grid-cols-4">
            <KpiCard label="Open queries" value={String(data.customerSupport.open)} icon={LifeBuoy} context="need customer service" loading={loading} />
            <KpiCard label="Overdue" value={String(data.customerSupport.overdue)} icon={AlertCircle} context="past their due date" loading={loading} />
            <KpiCard label="Unassigned" value={String(data.customerSupport.unassigned)} icon={Users} context="need an owner" loading={loading} />
            <KpiCard label="High priority" value={String(data.customerSupport.urgent)} icon={FileSearch} context="high or critical priority" loading={loading} />
          </div>
          <div className="mt-6">
            <SupportQueueCard data={data.customerSupport} />
          </div>
        </>
      )}

      <div className="mt-8 grid gap-6 sm:grid-cols-2 2xl:grid-cols-4">
        {(loading || data?.opportunities) && !isCreditAnalyst && !isCustomerService && (
          <KpiCard
            label={isLoanOfficer ? "My won value" : "Won value"}
            value={formatMoney(data?.opportunities?.won.value ?? 0, currency)}
            icon={Banknote}
            change={data?.opportunities?.won.change}
            context={`${data?.opportunities?.won.count ?? 0} deal${data?.opportunities?.won.count === 1 ? "" : "s"} won${data?.opportunities?.won.change != null ? " · vs previous period" : " · nothing won in the previous period"}`}
            loading={loading}
          />
        )}
        {(loading || data?.opportunities) && !isCreditAnalyst && !isCustomerService && (
          <KpiCard
            label={isLoanOfficer ? "My open pipeline" : "Open pipeline"}
            value={formatMoney(data?.opportunities?.open.value ?? 0, currency)}
            icon={Columns3}
            context={`${data?.opportunities?.open.count ?? 0} active opportunit${data?.opportunities?.open.count === 1 ? "y" : "ies"}`}
            loading={loading}
          />
        )}
        {(loading || data?.leads) && !isCreditAnalyst && !isCustomerService && (
          <KpiCard
            label={isLoanOfficer ? "My new leads" : "New leads"}
            value={String(data?.leads?.newLeads.count ?? 0)}
            icon={UserPlus}
            change={data?.leads?.newLeads.change}
            context={data?.leads?.newLeads.change != null ? "vs previous period" : "no leads in the previous period"}
            loading={loading}
          />
        )}
        {(loading || data?.leads) && !isCreditAnalyst && !isCustomerService && (
          <KpiCard
            label={isLoanOfficer ? "My conversion rate" : "Conversion rate"}
            value={data?.leads?.conversionRate.value != null ? `${data.leads.conversionRate.value}%` : "—"}
            icon={Target}
            change={data?.leads?.conversionRate.changePts}
            unit=" pts"
            context={data?.leads?.conversionRate.value != null ? "of this period's leads converted" : "no leads in this period"}
            loading={loading}
          />
        )}
      </div>

      {data && (data.opportunities || data.activity || data.tasks) && (
        <>
          <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr]">
            {data.opportunities && <PipelineCard data={data.opportunities} currency={currency} isPersonal={isLoanOfficer} />}
            {data.activity && <ActivityCard data={data.activity} isPersonal={isLoanOfficer} />}
          </div>
          <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr]">
            {data.opportunities && <OpportunitiesCard data={data.opportunities} currency={currency} onPage={setOpportunitiesPage} isPersonal={isLoanOfficer} />}
            {data.tasks && <TasksCard data={data.tasks} />}
          </div>
        </>
      )}

      {data?.campaigns && (
        <div className="mt-6">
          <CampaignsCard data={data.campaigns} />
        </div>
      )}

      {data && !data.opportunities && !data.leads && !data.tasks && !data.campaigns && (
        <p className="mt-8 rounded-xl border border-dashed border-line bg-white px-6 py-10 text-center text-ink-muted">
          Your role doesn't include lead or opportunity data, so there's nothing to summarise here yet.
        </p>
      )}

      <footer className="mt-8 flex flex-wrap justify-between gap-2 text-sm text-ink-muted">
        <p>
          Last updated today at {generatedAt.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · Refreshes every minute · All amounts in {currency}
        </p>
        <p>© {generatedAt.getFullYear()} {branding.data?.organizationName ?? "Institution"}</p>
      </footer>
    </div>
  );
}
