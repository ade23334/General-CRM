import type { LucideIcon } from "lucide-react";
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "./Card";

interface KpiCardProps {
  label: string;
  value: string;
  icon: LucideIcon;
  /** Change vs the previous period; null when there's nothing to compare against. */
  change?: number | null;
  /** "%" for relative change, " pts" for percentage-point change. */
  unit?: "%" | " pts";
  context: string;
  loading?: boolean;
}

export default function KpiCard({ label, value, icon: Icon, change, unit = "%", context, loading }: KpiCardProps) {
  const hasChange = change != null;
  const up = hasChange && change > 0;
  const down = hasChange && change < 0;
  const TrendIcon = up ? TrendingUp : down ? TrendingDown : Minus;

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between">
        <p className="text-[15px] text-ink-muted">{label}</p>
        <Icon className="size-5 text-heading" aria-hidden />
      </div>
      {loading ? (
        <div className="mt-3 h-10 w-40 animate-pulse rounded bg-surface" />
      ) : (
        <p className="mt-3 text-[2.5rem] font-bold leading-none tracking-tight text-ink">{value}</p>
      )}
      <p className="mt-4 flex items-center gap-1.5 text-sm">
        {hasChange && (
          <>
            <TrendIcon className={cn("size-4", up ? "text-positive" : down ? "text-danger" : "text-ink-muted")} aria-hidden />
            <span className={cn("font-semibold", up ? "text-positive" : down ? "text-danger" : "text-ink-muted")}>
              {up ? "+" : ""}
              {change}
              {unit}
            </span>
          </>
        )}
        <span className="text-ink-muted">{context}</span>
      </p>
    </Card>
  );
}
