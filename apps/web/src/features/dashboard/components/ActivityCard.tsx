import { useState } from "react";
import { ArrowUp, Ellipsis } from "lucide-react";
import { activityByDay, activityChange } from "../mock-data";
import { Card, CardHeader } from "./Card";

const series = [
  { key: "calls", label: "Calls", fill: "bg-chart-1" },
  { key: "emails", label: "Emails", fill: "bg-chart-3" },
  { key: "meetings", label: "Meetings", fill: "bg-chart-5" },
] as const;

const PLOT_HEIGHT = 168;

export default function ActivityCard() {
  const [hovered, setHovered] = useState<number | null>(null);
  const totals = activityByDay.map((d) => d.calls + d.emails + d.meetings);
  const total = totals.reduce((a, b) => a + b, 0);
  const max = Math.max(...totals);

  return (
    <Card className="flex flex-col p-6 sm:p-8">
      <CardHeader
        title="Sales activity"
        subtitle="Team activity · Last 7 days"
        action={
          <button className="grid size-8 place-items-center rounded-full text-ink-muted hover:bg-surface" aria-label="Activity options">
            <Ellipsis className="size-5" />
          </button>
        }
      />

      <p className="mt-6 flex items-baseline gap-3">
        <span className="text-[2.5rem] font-bold leading-none tracking-tight text-ink">{total}</span>
        <span className="text-[15px] text-ink-muted">activities</span>
        <span className="flex items-center gap-0.5 text-sm font-medium text-positive">
          <ArrowUp className="size-3.5" aria-hidden /> {activityChange}%
        </span>
      </p>

      <div className="relative mt-8 border-t border-line pt-3" aria-hidden>
        <div className="flex items-end justify-between gap-2 border-b border-line" style={{ height: PLOT_HEIGHT }}>
          {activityByDay.map((d, i) => (
            <div
              key={d.day}
              className="relative flex h-full flex-1 cursor-default items-end justify-center"
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
            >
              <div
                className="flex w-full max-w-9 flex-col-reverse gap-[2px] transition-opacity"
                style={{ height: `${(totals[i]! / max) * 100}%`, opacity: hovered === null || hovered === i ? 1 : 0.55 }}
              >
                {series.map((s, si) => (
                  <div
                    key={s.key}
                    className={`${s.fill} ${si === series.length - 1 ? "rounded-t" : ""}`}
                    style={{ height: `${(d[s.key] / totals[i]!) * 100}%` }}
                  />
                ))}
              </div>

              {hovered === i && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-36 -translate-x-1/2 rounded-lg border border-line bg-white p-3 text-xs shadow-lg">
                  <p className="mb-1.5 font-semibold text-ink">
                    {d.day} · {totals[i]} total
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
          {activityByDay.map((d) => (
            <span key={d.day} className="flex-1 text-center text-sm text-ink-muted">
              {d.day}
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
          {activityByDay.map((d) => (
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
