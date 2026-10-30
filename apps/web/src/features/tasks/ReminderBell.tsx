import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bell, BellOff } from "lucide-react";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import TaskDetailModal from "./TaskDetailModal";
import { formatDue, useInvalidateTasks } from "./shared";

const bellClass = "relative grid size-9 place-items-center rounded-full text-ink-muted hover:bg-surface hover:text-ink";

/** Header bell: the signed-in user's task reminders that are due. */
export default function ReminderBell() {
  const can = useCan();
  if (!can("tasks.read")) {
    return (
      <button className={bellClass} aria-label="Notifications" disabled>
        <Bell className="size-5" />
      </button>
    );
  }
  return <Reminders />;
}

function Reminders() {
  const trpc = useTRPC();
  const invalidate = useInvalidateTasks();
  const [open, setOpen] = useState(false);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const counts = useQuery({ ...trpc.tasks.counts.queryOptions(), refetchInterval: 60_000 });
  const reminders = useQuery({ ...trpc.tasks.reminders.queryOptions(), enabled: open });
  const dismiss = useMutation(trpc.tasks.dismissReminder.mutationOptions({ onSettled: invalidate }));
  const count = counts.data?.reminders ?? 0;

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className={bellClass}
        aria-label={count > 0 ? `${count} task reminder${count === 1 ? "" : "s"}` : "Task reminders"}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Bell className="size-5" />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-brand-red px-1 text-[10px] font-bold leading-[18px] text-white ring-2 ring-white">
            {count > 9 ? "9+" : count}
          </span>
        )}
      </button>

      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="text-sm font-semibold text-ink">Reminders</p>
            {counts.data && counts.data.overdue > 0 && <span className="text-xs font-medium text-danger">{counts.data.overdue} overdue</span>}
          </div>
          {reminders.isPending ? (
            <p className="px-4 py-6 text-center text-sm text-ink-muted">Loading…</p>
          ) : !reminders.data?.length ? (
            <div className="flex flex-col items-center px-4 py-6 text-center text-sm text-ink-muted">
              <BellOff className="mb-2 size-6" aria-hidden /> No reminders due
            </div>
          ) : (
            <ul className="max-h-80 divide-y divide-line overflow-y-auto">
              {reminders.data.map((r) => (
                <li key={r.id} className="px-4 py-3">
                  <p className="truncate text-sm font-medium text-ink">{r.title}</p>
                  <p className={cn("mt-0.5 truncate text-xs", r.overdue ? "text-danger" : "text-ink-muted")}>
                    {formatDue(r.dueAt)}
                    {r.linked && ` · ${r.linked.name}`}
                  </p>
                  <div className="mt-2 flex gap-3 text-xs font-medium">
                    <button
                      onClick={() => {
                        setOpenTask(r.id);
                        setOpen(false);
                      }}
                      className="text-link hover:underline"
                    >
                      Open
                    </button>
                    <button onClick={() => dismiss.mutate({ id: r.id })} disabled={dismiss.isPending} className="text-ink-muted hover:text-ink">
                      Dismiss
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Link to="/tasks" onClick={() => setOpen(false)} className="block border-t border-line px-4 py-2.5 text-center text-sm font-medium text-link hover:bg-surface">
            View all tasks
          </Link>
        </div>
      )}
      {openTask && <TaskDetailModal taskId={openTask} onClose={() => setOpenTask(null)} />}
    </div>
  );
}
