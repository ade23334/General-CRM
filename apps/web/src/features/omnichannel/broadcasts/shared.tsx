import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@mfcrm/api/router";
import { BROADCAST_STATUS_LABELS, type BroadcastStatusValue } from "@mfcrm/contracts";
import { Badge, type BadgeTone } from "@/components/ui";
import { cn } from "@/lib/utils";

type Outputs = inferRouterOutputs<AppRouter>["omnichannel"]["broadcasts"];
export type BroadcastItem = Outputs["list"]["items"][number];
export type BroadcastDetailData = Outputs["get"];
export type PreviewResult = Outputs["preview"];

const tones: Record<BroadcastStatusValue, BadgeTone> = {
  DRAFT: "neutral",
  PENDING_APPROVAL: "amber",
  SCHEDULED: "blue",
  SENDING: "blue",
  COMPLETED: "green",
  CANCELLED: "neutral",
  FAILED: "red",
};

export function BroadcastStatusBadge({ status }: { status: string }) {
  const s = status as BroadcastStatusValue;
  return <Badge tone={tones[s] ?? "neutral"}>{BROADCAST_STATUS_LABELS[s] ?? status}</Badge>;
}

/** Thin progress bar of sent/delivered out of total. */
export function MiniProgress({ done, total, className }: { done: number; total: number; className?: string }) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-chart-track">
        <div className="h-full rounded-full bg-navy transition-all" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs tabular-nums text-ink-muted">{pct}%</span>
    </div>
  );
}

export const BULK_STATUS_FILTERS: { value: BroadcastStatusValue | ""; label: string }[] = [
  { value: "", label: "All statuses" },
  { value: "PENDING_APPROVAL", label: "Pending approval" },
  { value: "SCHEDULED", label: "Scheduled" },
  { value: "SENDING", label: "Sending" },
  { value: "COMPLETED", label: "Completed" },
  { value: "CANCELLED", label: "Cancelled" },
  { value: "FAILED", label: "Failed" },
];

export const nf = new Intl.NumberFormat("en-ZM");
