import { useQuery } from "@tanstack/react-query";
import { Banknote, CalendarDays, Columns3, Download, Plus, Target, UserPlus } from "lucide-react";
import { useTRPC } from "@/lib/trpc";
import ActivityCard from "./components/ActivityCard";
import KpiCard from "./components/KpiCard";
import OpportunitiesCard from "./components/OpportunitiesCard";
import PipelineCard from "./components/PipelineCard";
import TasksCard from "./components/TasksCard";
import { formatMoney } from "./format";
import { kpis } from "./mock-data";

function greeting(hour: number) {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function currentMonthRange(now: Date) {
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const month = now.toLocaleString("en-GB", { month: "short" });
  return `${month} 1 – ${last}, ${now.getFullYear()}`;
}

export default function DashboardPage() {
  const trpc = useTRPC();
  const me = useQuery(trpc.auth.me.queryOptions());
  const now = new Date();

  return (
    <div className="mx-auto max-w-[1600px]">
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-4">
            <h1 className="text-4xl font-bold tracking-tight text-heading">Dashboard</h1>
            <span className="rounded-md border border-ink/70 px-2.5 py-0.5 text-sm text-ink">Admin overview</span>
          </div>
          <p className="mt-2 text-[17px] text-ink-muted">
            {greeting(now.getHours())}, {me.data?.firstName.trim()}. Here's where your business stands today.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button className="flex h-11 items-center gap-2.5 rounded-lg border border-line bg-white px-4 text-[15px] text-ink shadow-sm hover:bg-surface">
            <CalendarDays className="size-5 text-ink-muted" aria-hidden /> {currentMonthRange(now)}
          </button>
          <button className="flex h-11 items-center gap-2.5 rounded-lg border border-line bg-white px-4 text-[15px] text-ink shadow-sm hover:bg-surface">
            <Download className="size-5 text-ink-muted" aria-hidden /> Export
          </button>
          <button className="flex h-11 items-center gap-2.5 rounded-lg bg-navy px-5 text-[15px] font-medium text-white shadow-sm hover:bg-navy-hover">
            <Plus className="size-5" aria-hidden /> Create new
          </button>
        </div>
      </div>

      <div className="mt-8 grid gap-6 sm:grid-cols-2 2xl:grid-cols-4">
        <KpiCard
          label="Converted value"
          value={formatMoney(kpis.convertedValue.value)}
          icon={Banknote}
          change={`${kpis.convertedValue.change}%`}
          context="vs. last month"
        />
        <KpiCard
          label="Open pipeline"
          value={formatMoney(kpis.openPipeline.value)}
          icon={Columns3}
          change={`${kpis.openPipeline.change}%`}
          context={`${kpis.openPipeline.openOpportunities} active opportunities`}
        />
        <KpiCard label="New leads" value={String(kpis.newLeads.value)} icon={UserPlus} change={`${kpis.newLeads.change}%`} context="vs. last month" />
        <KpiCard
          label="Conversion rate"
          value={`${kpis.conversionRate.value}%`}
          icon={Target}
          change={`${kpis.conversionRate.changePts} pts`}
          context="vs. last month"
        />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr]">
        <PipelineCard />
        <ActivityCard />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr]">
        <OpportunitiesCard />
        <TasksCard />
      </div>

      <footer className="mt-8 flex flex-wrap justify-between gap-2 text-sm text-ink-muted">
        <p>
          Last updated today at {now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · All amounts in ZMW
        </p>
        <p>© {now.getFullYear()} Micro Finance Zambia Limited</p>
      </footer>
    </div>
  );
}
