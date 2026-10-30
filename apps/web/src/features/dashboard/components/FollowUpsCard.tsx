import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarCheck, ChevronRight } from "lucide-react";
import { LEAD_JOURNEY_PHASE_INFO } from "@mfcrm/contracts";
import { EmptyState } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { DashboardLeads, FollowUp } from "../types";
import { Card, CardHeader, CardLink } from "./Card";

type Tab = "today" | "week" | "overdue";
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

export default function FollowUpsCard({ data }: { data: DashboardLeads["followUps"] }) {
  const [tab, setTab] = useState<Tab>(data.overdue.length > 0 && data.today.length === 0 ? "overdue" : "today");
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "today", label: "Today", count: data.today.length },
    { id: "week", label: "This week", count: data.week.length },
    { id: "overdue", label: "Overdue", count: data.overdue.length },
  ];
  const items: FollowUp[] = data[tab];

  const due = (f: FollowUp) => {
    if (tab === "overdue") return { text: formatDate(f.dueAt), overdue: true };
    if (tab === "today") return { text: time.format(new Date(f.dueAt)), overdue: false };
    return { text: new Date(f.dueAt).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }), overdue: false };
  };

  return (
    <Card className="flex flex-col p-6 sm:p-8">
      <CardHeader title="Follow-ups" subtitle="Leads with a follow-up due" action={<CardLink to="/leads">All leads</CardLink>} />

      <div role="tablist" className="mt-6 flex gap-6 border-b border-line text-[15px]">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "-mb-px border-b-2 pb-2.5 transition-colors",
              tab === t.id ? "border-heading font-semibold text-heading" : "border-transparent text-ink-muted hover:text-ink",
              t.id === "overdue" && t.count > 0 && tab !== t.id && "text-danger",
            )}
          >
            {t.label}
            <span className="ml-1.5 font-normal">{t.id === "overdue" ? `(${t.count})` : t.count}</span>
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={<CalendarCheck className="size-8" />}
          title={tab === "overdue" ? "Nothing overdue" : "No follow-ups due"}
          description="Follow-up dates are set in a lead's First contact section."
        />
      ) : (
        <ul className="divide-y divide-line">
          {items.slice(0, 8).map((f) => {
            const d = due(f);
            return (
              <li key={f.id}>
                <Link to={`/leads/${f.id}`} className="group flex items-center gap-4 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink group-hover:text-link">{f.name}</p>
                    <p className="mt-0.5 truncate text-sm text-ink-muted">
                      {[f.service, LEAD_JOURNEY_PHASE_INFO[f.phase].label, f.owner].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <span className={cn("shrink-0 text-sm", d.overdue ? "font-medium text-danger" : "text-ink-muted")}>{d.text}</span>
                  <ChevronRight className="size-4 shrink-0 text-ink-muted group-hover:text-link" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 8 && <p className="mt-2 text-sm text-ink-muted">+ {items.length - 8} more</p>}
    </Card>
  );
}
