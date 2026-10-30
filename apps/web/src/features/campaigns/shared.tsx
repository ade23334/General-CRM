import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@mfcrm/api/router";
import {
  CAMPAIGN_CHANNEL_LABELS,
  CAMPAIGN_OBJECTIVE_INFO,
  CAMPAIGN_STATUS_LABELS,
  type CampaignChannelValue,
  type CampaignObjectiveValue,
  type CampaignStatusValue,
} from "@mfcrm/contracts";
import { Check } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui";
import { cn } from "@/lib/utils";

type Outputs = inferRouterOutputs<AppRouter>["campaigns"];
export type CampaignListItem = Outputs["list"]["items"][number];
export type CampaignDetailData = Outputs["get"];

const statusTone: Record<CampaignStatusValue, BadgeTone> = {
  DRAFT: "neutral",
  PENDING_APPROVAL: "amber",
  APPROVED: "blue",
  SCHEDULED: "blue",
  RUNNING: "green",
  PAUSED: "amber",
  COMPLETED: "green",
  CANCELLED: "red",
};

export function CampaignStatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone[status as CampaignStatusValue] ?? "neutral"}>{CAMPAIGN_STATUS_LABELS[status as CampaignStatusValue] ?? status}</Badge>;
}

export function ObjectiveBadge({ objective }: { objective: string }) {
  return <Badge tone="blue">{CAMPAIGN_OBJECTIVE_INFO[objective as CampaignObjectiveValue]?.label ?? objective}</Badge>;
}

export const channelLabel = (channel: string, medium?: string | null) =>
  channel === "OTHER" ? (medium ? `Offline · ${medium}` : "Offline") : (CAMPAIGN_CHANNEL_LABELS[channel as CampaignChannelValue] ?? channel);

const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const longDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
export function dateRange(from: Date | string | null, to: Date | string | null) {
  if (!from) return "Dates not set";
  const a = new Date(from);
  if (!to) return `From ${longDate.format(a)}`;
  const b = new Date(to);
  return a.getFullYear() === b.getFullYear() ? `${shortDate.format(a)} – ${longDate.format(b)}` : `${longDate.format(a)} – ${longDate.format(b)}`;
}

export const nf = new Intl.NumberFormat("en-ZM");

export function RoiValue({ roi, className }: { roi: number | null; className?: string }) {
  if (roi == null) return <span className={cn("text-ink-muted", className)}>—</span>;
  return (
    <span className={cn("font-semibold tabular-nums", roi >= 0 ? "text-positive" : "text-danger", className)}>
      {roi > 0 ? "+" : ""}
      {roi}%
    </span>
  );
}

/** Thin progress bar against a target; shows only the count when there's no target. */
export function TargetProgress({ value, target }: { value: number; target: number | null }) {
  if (!target) return <span className="tabular-nums text-ink">{nf.format(value)}</span>;
  const pct = Math.min(100, Math.round((value / target) * 100));
  return (
    <div className="min-w-24">
      <p className="text-sm tabular-nums text-ink">
        {nf.format(value)} <span className="text-ink-muted">/ {nf.format(target)}</span>
      </p>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-chart-track">
        <div className={cn("h-full rounded-full", pct >= 100 ? "bg-positive" : "bg-chart-3")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Multi-select as toggle chips. Empty selection means "any". */
export function Chips<T extends string>({ options, value, onChange }: { options: readonly (readonly [T, string])[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(([v, label]) => {
        const on = value.includes(v);
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== v) : [...value, v])}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors",
              on ? "border-navy bg-navy text-white" : "border-line bg-white text-ink hover:bg-surface",
            )}
          >
            {on && <Check className="size-3.5" aria-hidden />}
            {label}
          </button>
        );
      })}
    </div>
  );
}
