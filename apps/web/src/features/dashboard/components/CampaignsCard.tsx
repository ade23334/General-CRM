import { Link } from "react-router-dom";
import { Megaphone } from "lucide-react";
import { Badge, EmptyState, type BadgeTone } from "@/components/ui";
import { formatDate, formatMoney, humanize } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DashboardCampaign } from "../types";
import { Card, CardHeader, CardLink } from "./Card";

const statusTone: Record<string, BadgeTone> = { RUNNING: "green", SCHEDULED: "blue", APPROVED: "blue" };

/** Progress towards a target, or just the count when no target was set. */
function Progress({ label, value, target }: { label: string; value: number; target: number | null }) {
  const pct = target ? Math.min(100, Math.round((value / target) * 100)) : null;
  return (
    <div className="min-w-0">
      <p className="text-xs text-ink-muted">{label}</p>
      <p className="text-sm font-semibold tabular-nums text-ink">
        {value}
        {target ? <span className="font-normal text-ink-muted"> / {target}</span> : null}
      </p>
      {pct !== null && (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-chart-track" aria-hidden>
          <div className="h-full rounded-full bg-chart-3" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

export default function CampaignsCard({ data }: { data: DashboardCampaign[] }) {
  return (
    <Card className="flex flex-col p-6 sm:p-8">
      <CardHeader title="Campaigns" subtitle="Live and upcoming campaigns, with leads and conversions so far" action={<CardLink to="/campaigns">View all</CardLink>} />

      {data.length === 0 ? (
        <EmptyState icon={<Megaphone className="size-8" />} title="No live campaigns" description="Approved, scheduled and running campaigns appear here." />
      ) : (
        <ul className="mt-6 divide-y divide-line">
          {data.map((c) => (
            <li key={c.id} className="grid gap-4 py-4 sm:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))] sm:items-center">
              <div className="min-w-0">
                <Link to={`/campaigns/${c.id}`} className="font-medium text-link hover:underline">
                  {c.name}
                </Link>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                  <Badge tone={statusTone[c.status] ?? "neutral"}>{humanize(c.status)}</Badge>
                  <span>{c.channel === "OTHER" ? "Offline" : humanize(c.channel)}</span>
                  {c.endsAt && <span>· ends {formatDate(c.endsAt)}</span>}
                </p>
              </div>
              <Progress label="Leads" value={c.leads} target={c.targetLeads} />
              <Progress label="Conversions" value={c.conversions} target={c.targetConversions} />
              <div className="min-w-0">
                <p className="text-xs text-ink-muted">{c.roi !== null ? "Return on spend" : "Won value"}</p>
                {c.roi !== null ? (
                  <p className={cn("text-sm font-semibold tabular-nums", c.roi >= 0 ? "text-positive" : "text-danger")}>
                    {c.roi > 0 ? "+" : ""}
                    {c.roi}%
                  </p>
                ) : (
                  <p className="text-sm font-semibold tabular-nums text-ink">{formatMoney(c.wonValue, c.currency)}</p>
                )}
                <p className="truncate text-xs text-ink-muted">{c.spend ? `Spend ${formatMoney(c.spend, c.currency)}` : "No spend recorded"}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
