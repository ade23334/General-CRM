import { useState } from "react";
import { CalendarCheck, Plus } from "lucide-react";
import { EmptyState } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import TaskFormModal from "@/features/tasks/TaskFormModal";
import { LinkedRecordLink, TypeIcon, useCompleteTask } from "@/features/tasks/shared";
import type { DashboardTask, DashboardTasks } from "../types";
import { Card, CardHeader, CardLink } from "./Card";

type Tab = "today" | "week" | "overdue";
const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

export default function TasksCard({ data }: { data: DashboardTasks }) {
  const can = useCan();
  const [tab, setTab] = useState<Tab>(data.overdue.length > 0 && data.today.length === 0 ? "overdue" : "today");
  const [adding, setAdding] = useState(false);
  const complete = useCompleteTask();
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "today", label: "Today", count: data.today.length },
    { id: "week", label: "This week", count: data.week.length },
    { id: "overdue", label: "Overdue", count: data.overdue.length },
  ];
  const items: DashboardTask[] = data[tab];
  const canManage = can("tasks.manage");

  const due = (t: DashboardTask) => {
    if (t.overdue) return { text: "Overdue", overdue: true };
    const d = new Date(t.dueAt!);
    return { text: tab === "today" ? time.format(d) : `${day.format(d)} ${time.format(d)}`, overdue: false };
  };

  return (
    <Card className="flex flex-col p-6 sm:p-8">
      <CardHeader title="Upcoming tasks" subtitle="Keep your next steps moving" action={<CardLink to="/tasks">View all</CardLink>} />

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
        <EmptyState icon={<CalendarCheck className="size-8" />} title={tab === "overdue" ? "Nothing overdue" : "No tasks due"} description="Tasks assigned to you with a due date appear here." />
      ) : (
        <ul className="divide-y divide-line">
          {items.slice(0, 8).map((t) => {
            const d = due(t);
            return (
              <li key={t.id} className="flex items-center gap-4 py-4">
                <input
                  type="checkbox"
                  checked={false}
                  disabled={!canManage || complete.pending}
                  onChange={() => complete.run(t)}
                  aria-label={`Complete “${t.title}”`}
                  className="size-5 shrink-0 rounded border-line accent-navy"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">{t.title}</p>
                  <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-sm text-ink-muted">
                    <TypeIcon type={t.type} className="size-3.5 shrink-0" />
                    {t.linked ? <LinkedRecordLink linked={t.linked} /> : <span>No linked record</span>}
                  </p>
                </div>
                <span className={cn("shrink-0 text-sm", d.overdue ? "font-medium text-danger" : "text-ink-muted")}>{d.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 8 && <p className="mt-2 text-sm text-ink-muted">+ {items.length - 8} more</p>}

      {canManage && (
        <button onClick={() => setAdding(true)} className="mt-4 flex items-center gap-2 self-start text-[15px] font-medium text-link hover:text-navy">
          <Plus className="size-4" aria-hidden /> Add a task
        </button>
      )}
      {adding && <TaskFormModal onClose={() => setAdding(false)} />}
    </Card>
  );
}
