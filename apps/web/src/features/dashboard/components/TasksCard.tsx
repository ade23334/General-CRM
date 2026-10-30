import { useState } from "react";
import { FileText, Phone, Plus, Video, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { tasks, type TaskBucket, type TaskKind } from "../mock-data";
import { Card, CardHeader, CardLink } from "./Card";

const kindIcon: Record<TaskKind, LucideIcon> = { document: FileText, call: Phone, meeting: Video };

const tabs: { id: TaskBucket; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "overdue", label: "Overdue" },
];

export default function TasksCard() {
  const [tab, setTab] = useState<TaskBucket>("today");
  const [done, setDone] = useState<Set<string>>(new Set());
  const count = (b: TaskBucket) => tasks.filter((t) => t.buckets.includes(b)).length;
  const visible = tasks.filter((t) => t.buckets.includes(tab));

  function toggle(id: string) {
    setDone((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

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
            )}
          >
            {t.label}
            {t.id === "today" && <span className="ml-2 font-normal">{count("today")}</span>}
            {t.id === "overdue" && <span className="ml-1 font-normal">({count("overdue")})</span>}
          </button>
        ))}
      </div>

      <ul className="divide-y divide-line">
        {visible.map((t) => {
          const Icon = kindIcon[t.kind];
          const isDone = done.has(t.id);
          return (
            <li key={t.id} className="flex items-center gap-4 py-4">
              <input
                type="checkbox"
                checked={isDone}
                onChange={() => toggle(t.id)}
                aria-label={`Mark "${t.title}" as done`}
                className="size-5 shrink-0 rounded border-line accent-navy"
              />
              <div className="min-w-0 flex-1">
                <p className={cn("font-medium text-ink", isDone && "text-ink-muted line-through")}>{t.title}</p>
                <p className="mt-0.5 flex items-center gap-1.5 truncate text-sm text-ink-muted">
                  <Icon className="size-3.5 shrink-0" aria-hidden />
                  {t.customer} · {t.owner}
                </p>
              </div>
              <span className={cn("shrink-0 text-sm", t.due === "Overdue" ? "font-medium text-danger" : "text-ink-muted")}>{t.due}</span>
            </li>
          );
        })}
      </ul>

      <button className="mt-4 flex items-center gap-2 self-start border-t border-transparent text-[15px] font-medium text-link hover:text-navy">
        <Plus className="size-4" aria-hidden /> Add a task
      </button>
    </Card>
  );
}
