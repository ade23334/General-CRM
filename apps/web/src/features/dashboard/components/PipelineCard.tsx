import { Briefcase, CircleCheck } from "lucide-react";
import { EmptyState } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import type { DashboardOpportunities } from "../types";
import { Card, CardHeader, CardLink } from "./Card";

// Earlier stages light, later stages dark: the same navy ramp as the activity chart.
const stageFill = ["bg-chart-5", "bg-chart-4", "bg-chart-3", "bg-chart-2", "bg-chart-1"];

export default function PipelineCard({ data, currency, isPersonal = false }: { data: DashboardOpportunities; currency: string; isPersonal?: boolean }) {
  const max = Math.max(1, ...data.pipeline.map((s) => Number(s.value)));
  const coverage = Number(data.open.weightedForecast) > 0 ? Number(data.open.value) / Number(data.open.weightedForecast) : null;

  return (
    <Card className="flex flex-col p-6 sm:p-8">
      <CardHeader
        title={isPersonal ? "My sales pipeline" : "Sales pipeline"}
        subtitle={`${formatMoney(data.open.value, currency)} across ${data.open.count} open opportunit${data.open.count === 1 ? "y" : "ies"}`}
        action={<CardLink to="/opportunities">View pipeline</CardLink>}
      />

      {data.open.count === 0 ? (
        <EmptyState icon={<Briefcase className="size-8" />} title="No open opportunities" description="Opportunities appear here when leads convert or are created directly." />
      ) : (
        <ul className="mt-8 flex-1 space-y-6">
          {data.pipeline.map((s, i) => (
            <li key={s.stage} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-4 sm:grid-cols-[8.5rem_1fr_7.5rem_4.5rem]">
              <span className="truncate text-[15px] text-ink-muted">{s.stage}</span>
              <div className="h-6 overflow-hidden rounded bg-chart-track" title={`${s.stage}: ${formatMoney(s.value, currency)} · ${s.count} deals`}>
                <div className={`h-full rounded ${stageFill[Math.min(i, stageFill.length - 1)]}`} style={{ width: `${(Number(s.value) / max) * 100}%` }} />
              </div>
              <span className="text-right text-[15px] font-semibold tabular-nums text-ink">{formatMoney(s.value, currency)}</span>
              <span className="hidden text-right text-sm text-ink-muted sm:block">
                {s.count} deal{s.count === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6 text-[15px]">
        <p className="text-ink-muted">
          Weighted forecast <span className="ml-1 font-semibold text-heading">{formatMoney(data.open.weightedForecast, currency)}</span>
        </p>
        {coverage != null && (
          <p className="flex items-center gap-1.5 text-sm text-positive">
            <CircleCheck className="size-4" aria-hidden /> {coverage.toFixed(1)}× pipeline coverage
          </p>
        )}
      </div>
      {data.open.otherCurrencyCount > 0 && (
        <p className="mt-2 text-xs text-ink-muted">
          {data.open.otherCurrencyCount} open opportunit{data.open.otherCurrencyCount === 1 ? "y" : "ies"} in other currencies not included in these totals.
        </p>
      )}
    </Card>
  );
}
