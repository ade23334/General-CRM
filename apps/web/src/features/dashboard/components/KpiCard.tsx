import type { LucideIcon } from "lucide-react";
import { TrendingUp } from "lucide-react";
import { Card } from "./Card";

interface KpiCardProps {
  label: string;
  value: string;
  icon: LucideIcon;
  change: string;
  context: string;
}

export default function KpiCard({ label, value, icon: Icon, change, context }: KpiCardProps) {
  return (
    <Card className="p-6">
      <div className="flex items-start justify-between">
        <p className="text-[15px] text-ink-muted">{label}</p>
        <Icon className="size-5 text-heading" aria-hidden />
      </div>
      <p className="mt-3 text-[2.5rem] font-bold leading-none tracking-tight text-ink">{value}</p>
      <p className="mt-4 flex items-center gap-1.5 text-sm">
        <TrendingUp className="size-4 text-positive" aria-hidden />
        <span className="font-semibold text-positive">{change}</span>
        <span className="text-ink-muted">{context}</span>
      </p>
    </Card>
  );
}
