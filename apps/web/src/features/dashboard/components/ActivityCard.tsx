import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { DashboardActivity } from "../types";
import { Card, CardHeader } from "./Card";

const series = [
  { key: "calls", label: "Calls", fill: "bg-chart-1" },
  { key: "emails", label: "Emails", fill: "bg-chart-3" },
  { key: "meetings", label: "Meetings", fill: "bg-chart-5" },
] as const;

const PLOT_HEIGHT = 168;
const weekday = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short" });

export default function ActivityCard({ data, isPersonal = false }: { data: DashboardActivity; isPersonal?: boolean }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const totals = data.days.map((d) => d.calls + d.emails + d.meetings);
  const max = Math.max(1, ...totals);

  return (
    <Card className="flex flex-col p-6 sm:p-8">
      <CardHeader title={isPersonal ? "My activity" : "Sales activity"} subtitle={`${isPersonal ? "Your activity" : "Team activity"} · Last 7 days`} />

      <p className="mt-6 flex items-baseline gap-3">
        <span className="text-[2.5rem] font-bold leading-none tracking-tight text-ink">{data.total}</span>
        <span className="text-[15px] text-ink-muted">activities</span>
        {data.change != null && data.change !== 0 && (
          <span className={`flex items-center gap-0.5 text-sm font-medium ${data.change > 0 ? "text-positive" : "text-danger"}`}>
            {data.change > 0 ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />}
            {Math.abs(data.change)}%
          </span>
        )}
      </p>

      <div className="relative mt-8 border-t border-line pt-3" aria-hidden>
        <div className="flex items-end justify-between gap-2 border-b border-line" style={{ height: PLOT_HEIGHT }}>
          {data.days.map((d, i) => (
            <div
              key={d.day}
              className="relative flex h-full flex-1 cursor-default items-end justify-center"
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
            >
              {totals[i]! > 0 && (
                <div
                  className="flex w-full max-w-9 flex-col-reverse gap-[2px] transition-opacity"
                  style={{ height: `${(totals[i]! / max) * 100}%`, opacity: hovered === null || hovered === i ? 1 : 0.55 }}
                >
                  {series.map((s, si) =>
                    d[s.key] > 0 ? (
                      <div key={s.key} className={`${s.fill} ${si === series.length - 1 ? "rounded-t" : ""}`} style={{ height: `${(d[s.key] / totals[i]!) * 100}%` }} />
                    ) : null,
                  )}
                </div>
              )}

              {hovered === i && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-36 -translate-x-1/2 rounded-lg border border-line bg-white p-3 text-xs shadow-lg">
                  <p className="mb-1.5 font-semibold text-ink">
                    {weekday(d.day)} · {totals[i]} total
                  </p>
                  {[...series].reverse().map((s) => (
                    <p key={s.key} className="flex items-center justify-between text-ink-muted">
                      <span className="flex items-center gap-1.5">
                        <span className={`size-2 rounded-sm ${s.fill}`} /> {s.label}
                      </span>
                      <span className="font-medium tabular-nums text-ink">{d[s.key]}</span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="mt-3 flex justify-between gap-2">
          {data.days.map((d) => (
            <span key={d.day} className="flex-1 text-center text-sm text-ink-muted">
              {weekday(d.day)}
            </span>
          ))}
        </div>
      </div>

      <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-muted">
        {series.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className={`size-2.5 rounded-sm ${s.fill}`} aria-hidden /> {s.label}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-ink-muted">Meetings include field and branch visits.</p>

      <table className="sr-only">
        <caption>Team activity by day, last 7 days</caption>
        <thead>
          <tr>
            <th>Day</th>
            {series.map((s) => (
              <th key={s.key}>{s.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.days.map((d) => (
            <tr key={d.day}>
              <th>{d.day}</th>
              {series.map((s) => (
                <td key={s.key}>{d[s.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
