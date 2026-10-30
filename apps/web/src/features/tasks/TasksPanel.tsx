import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ListChecks, Plus } from "lucide-react";
import { Button, EmptyState, ErrorNotice, Panel, PanelHeader, Spinner } from "@/components/ui";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import TaskDetailModal from "./TaskDetailModal";
import TaskFormModal from "./TaskFormModal";
import { DueText, PriorityBadge, TypeIcon, useCompleteTask, type TaskItem } from "./shared";

/** Tasks linked to one lead, customer or opportunity, embedded on that record's page. */
export default function TasksPanel({ leadId, customerId, opportunityId, title = "Tasks" }: { leadId?: string; customerId?: string; opportunityId?: string; title?: string }) {
  const trpc = useTRPC();
  const can = useCan();
  const canManage = can("tasks.manage");
  const [showCompleted, setShowCompleted] = useState(false);
  const [adding, setAdding] = useState(false);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const complete = useCompleteTask();
  const tasks = useQuery({
    ...trpc.tasks.list.queryOptions({ view: "team", status: showCompleted ? "all" : "open", leadId, customerId, opportunityId, page: 1, pageSize: 50 }),
    enabled: can("tasks.read"),
  });

  if (!can("tasks.read")) return null;

  // Overdue first, then by due date (the API already sorts by due date).
  const items: TaskItem[] = [...(tasks.data?.items ?? [])].sort((a, b) => Number(b.overdue) - Number(a.overdue));

  return (
    <Panel>
      <PanelHeader
        title={title}
        actions={
          <>
            <button onClick={() => setShowCompleted((v) => !v)} className="text-sm text-link hover:underline">
              {showCompleted ? "Hide completed" : "Show completed"}
            </button>
            {canManage && (
              <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                <Plus className="size-3.5" aria-hidden /> Add task
              </Button>
            )}
          </>
        }
      />
      <ErrorNotice error={complete.error} className="mx-5 mt-4" />
      {tasks.isPending ? (
        <Spinner />
      ) : tasks.isError ? (
        <ErrorNotice error={tasks.error} className="m-5" />
      ) : items.length === 0 ? (
        <EmptyState icon={<ListChecks className="size-7" />} title={showCompleted ? "No tasks yet" : "No open tasks"} description="Plan the next call, visit or document to collect." />
      ) : (
        <ul className="divide-y divide-line">
          {items.map((t) => {
            const done = t.status === "COMPLETED" || t.status === "CANCELLED";
            return (
              <li key={t.id} className="flex items-center gap-3 px-5 py-3">
                <input
                  type="checkbox"
                  checked={t.status === "COMPLETED"}
                  disabled={!canManage || done || complete.pending}
                  onChange={() => complete.run(t)}
                  aria-label={`Complete “${t.title}”`}
                  className="size-4 shrink-0 accent-navy"
                />
                <button onClick={() => setOpenTask(t.id)} className="min-w-0 flex-1 text-left">
                  <span className={cn("flex items-center gap-2 text-sm font-medium text-ink", done && "text-ink-muted line-through")}>
                    <TypeIcon type={t.type} /> <span className="truncate">{t.title}</span>
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                    <DueText task={t} />
                    {t.assignedTo && <span>· {t.assignedTo.name}</span>}
                  </span>
                </button>
                <PriorityBadge priority={t.priority} />
              </li>
            );
          })}
        </ul>
      )}
      {adding && <TaskFormModal defaults={{ leadId, customerId, opportunityId }} onClose={() => setAdding(false)} />}
      {openTask && <TaskDetailModal taskId={openTask} onClose={() => setOpenTask(null)} />}
    </Panel>
  );
}
