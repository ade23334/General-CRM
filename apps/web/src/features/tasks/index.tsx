import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, List, Plus } from "lucide-react";
import { Button, PageHeader } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import TaskCalendar from "./TaskCalendar";
import TaskDetailModal from "./TaskDetailModal";
import TaskFormModal from "./TaskFormModal";
import TaskList from "./TaskList";

export default function TasksPage() {
  const trpc = useTRPC();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "calendar" ? "calendar" : "list";
  const [creating, setCreating] = useState(false);
  const openTask = params.get("task");
  const counts = useQuery({ ...trpc.tasks.counts.queryOptions(), refetchInterval: 60_000 });

  const summary = counts.data
    ? [counts.data.overdue > 0 && `${counts.data.overdue} overdue`, `${counts.data.today} due today`].filter(Boolean).join(" · ")
    : "Calls, visits and to-dos for you and your team.";

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader
        title="Tasks"
        description={
          <span className={cn(counts.data && counts.data.overdue > 0 && "text-danger")}>
            {counts.data ? `You have ${summary}.` : summary}
          </span>
        }
        actions={
          <>
            <div className="flex rounded-lg border border-line bg-white p-0.5 shadow-sm">
              {(["list", "calendar"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setParams(v === "list" ? {} : { view: v }, { replace: true })}
                  className={cn("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm", view === v ? "bg-brand-tint font-medium text-navy" : "text-ink-muted hover:text-ink")}
                  aria-pressed={view === v}
                >
                  {v === "list" ? <List className="size-4" aria-hidden /> : <CalendarDays className="size-4" aria-hidden />}
                  {v === "list" ? "List" : "Calendar"}
                </button>
              ))}
            </div>
            {can("tasks.manage") && (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden /> New task
              </Button>
            )}
          </>
        }
      />
      {view === "list" ? <TaskList /> : <TaskCalendar />}
      {creating && <TaskFormModal onClose={() => setCreating(false)} />}
      {/* Opened from a notification link: /tasks?task=<id> */}
      {openTask && (
        <TaskDetailModal
          taskId={openTask}
          onClose={() => {
            const next = new URLSearchParams(params);
            next.delete("task");
            setParams(next, { replace: true });
          }}
        />
      )}
    </div>
  );
}
