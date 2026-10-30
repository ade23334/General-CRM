import { CircleCheck } from "lucide-react";
import { formatMoney } from "../format";
import { kpis, pipelineStages, pipelineSummary } from "../mock-data";
import { Card, CardHeader, CardLink } from "./Card";

// Earlier stages light, later stages dark: the same navy ramp as the activity chart.
const stageFill = ["bg-chart-5", "bg-chart-4", "bg-chart-3", "bg-chart-2", "bg-chart-1"];

export default function PipelineCard() {
  const max = Math.max(...pipelineStages.map((s) => s.value));

  return (
    <Card className="flex flex-col p-6 sm:p-8">
      <CardHeader
        title="Sales pipeline"
        subtitle={`${formatMoney(kpis.openPipeline.value)} across ${kpis.openPipeline.openOpportunities} open opportunities`}
        action={<CardLink to="/opportunities">View pipeline</CardLink>}
      />

      <ul className="mt-8 flex-1 space-y-6">
        {pipelineStages.map((s, i) => (
          <li key={s.stage} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-4 sm:grid-cols-[8.5rem_1fr_7rem_4.5rem]">
            <span className="text-[15px] text-ink-muted">{s.stage}</span>
            <div className="h-6 overflow-hidden rounded bg-chart-track" title={`${s.stage}: ${formatMoney(s.value)} · ${s.deals} deals`}>
              <div className={`h-full rounded ${stageFill[i]}`} style={{ width: `${(s.value / max) * 78}%` }} />
            </div>
            <span className="text-right text-[15px] font-semibold tabular-nums text-ink">{formatMoney(s.value)}</span>
            <span className="hidden text-right text-sm text-ink-muted sm:block">{s.deals} deals</span>
          </li>
        ))}
      </ul>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6 text-[15px]">
        <p className="text-ink-muted">
          Weighted forecast <span className="ml-1 font-semibold text-heading">{formatMoney(pipelineSummary.weightedForecast)}</span>
        </p>
        <p className="flex items-center gap-1.5 text-sm text-positive">
          <CircleCheck className="size-4" aria-hidden /> {pipelineSummary.coverage}× pipeline coverage
        </p>
      </div>
    </Card>
  );
}
