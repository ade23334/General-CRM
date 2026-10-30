import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ListChecks } from "lucide-react";
import { TASK_PRIORITIES, TASK_TYPE_LABELS, TASK_TYPES, type TaskPriority, type TaskType, type TaskView } from "@mfcrm/contracts";
import { EmptyState, ErrorNotice, Pagination, Panel, SearchInput, Select, Spinner, Table } from "@/components/ui";
import { useCan, useDebounced } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import TaskDetailModal from "./TaskDetailModal";
import { DueText, LinkedRecordLink, PRIORITY_LABELS, PriorityBadge, TypeIcon, useCompleteTask } from "./shared";

type Due = "" | "overdue" | "today" | "week" | "none";
type Status = "open" | "COMPLETED" | "CANCELLED" | "all";

const VIEWS: { id: TaskView; label: string }[] = [
  { id: "mine", label: "My tasks" },
  { id: "created", label: "Created by me" },
  { id: "team", label: "Team" },
];
const DUE_CHIPS: { id: Due; label: string }[] = [
  { id: "", label: "Any time" },
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "week", label: "This week" },
  { id: "none", label: "No date" },
];

export default function TaskList() {
  const trpc = useTRPC();
  const can = useCan();
  const canManage = can("tasks.manage");
  const [view, setView] = useState<TaskView>("mine");
  const [status, setStatus] = useState<Status>("open");
  const [due, setDue] = useState<Due>("");
  const [priority, setPriority] = useState<TaskPriority | "">("");
  const [type, setType] = useState<TaskType | "">("");
  const [assignee, setAssignee] = useState("");
  const [search, setSearch] = useState("");
  const [pageNo, setPageNo] = useState(1);
  const [openTask, setOpenTask] = useState<string | null>(null);
  const q = useDebounced(search);
  const complete = useCompleteTask();
  const users = useQuery({ ...trpc.users.options.queryOptions(), enabled: view === "team" });

  const tasks = useQuery({
    ...trpc.tasks.list.queryOptions({
      view,
      status,
      due: due || undefined,
      priority: priority || undefined,
      type: type || undefined,
      assignedToId: view === "team" && assignee ? assignee : undefined,
      search: q || undefined,
      page: pageNo,
      pageSize: 25,
    }),
    placeholderData: keepPreviousData,
  });
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPageNo(1);
  };

  return (
    <>
      <nav className="mb-4 flex gap-6 border-b border-line text-[15px]" aria-label="Task views">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            onClick={() => reset(setView)(v.id)}
            className={cn("-mb-px border-b-2 pb-2.5", view === v.id ? "border-navy font-semibold text-navy" : "border-transparent text-ink-muted hover:text-ink")}
          >
            {v.label}
          </button>
        ))}
      </nav>

      <Panel>
        <div className="space-y-3 border-b border-line p-4">
          <div className="flex flex-wrap gap-3">
            <SearchInput value={search} onChange={reset(setSearch)} placeholder="Search title or reference…" />
            <Select aria-label="Status" value={status} onChange={(e) => reset(setStatus)(e.target.value as Status)} className="w-auto">
              <option value="open">Open</option>
              <option value="COMPLETED">Completed</option>
              <option value="CANCELLED">Cancelled</option>
              <option value="all">All statuses</option>
            </Select>
            <Select aria-label="Priority" value={priority} onChange={(e) => reset(setPriority)(e.target.value as TaskPriority | "")} className="w-auto">
              <option value="">Any priority</option>
              {TASK_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABELS[p]}
                </option>
              ))}
            </Select>
            <Select aria-label="Type" value={type} onChange={(e) => reset(setType)(e.target.value as TaskType | "")} className="w-auto">
              <option value="">Any type</option>
              {TASK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TASK_TYPE_LABELS[t]}
                </option>
              ))}
            </Select>
            {view === "team" && (
              <Select aria-label="Assignee" value={assignee} onChange={(e) => reset(setAssignee)(e.target.value)} className="w-auto">
                <option value="">Anyone</option>
                {users.data?.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DUE_CHIPS.map((c) => (
              <button
                key={c.id}
                onClick={() => reset(setDue)(c.id)}
                className={cn(
                  "rounded-full border px-3 py-1 text-sm",
                  due === c.id ? "border-navy bg-navy text-white" : "border-line text-ink-muted hover:bg-surface",
                  c.id === "overdue" && due !== c.id && "text-danger",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <ErrorNotice error={complete.error} className="mx-4 mt-4" />
        {tasks.isPending ? (
          <Spinner />
        ) : tasks.isError ? (
          <ErrorNotice error={tasks.error} className="m-4" />
        ) : tasks.data.items.length === 0 ? (
          <EmptyState
            icon={<ListChecks className="size-8" />}
            title={status === "open" ? "Nothing to do here" : "No tasks found"}
            description={view === "mine" ? "Tasks assigned to you appear here." : "Try a different filter."}
          />
        ) : (
          <>
            <Table head={["", "Task", "Linked to", view === "mine" ? "Created by" : "Assigned to", "Due", "Priority"]} minWidth={760}>
              {tasks.data.items.map((t) => {
                const done = t.status === "COMPLETED" || t.status === "CANCELLED";
                return (
                  <tr key={t.id} onClick={() => setOpenTask(t.id)} className="cursor-pointer hover:bg-surface/60">
                    <td className="w-10" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={t.status === "COMPLETED"}
                        disabled={!canManage || done || complete.pending}
                        onChange={() => complete.run(t)}
                        aria-label={`Complete “${t.title}”`}
                        className="size-4 accent-navy"
                      />
                    </td>
                    <td>
                      <p className={cn("flex items-center gap-2 font-medium text-ink", done && "text-ink-muted line-through")}>
                        <TypeIcon type={t.type} /> {t.title}
                      </p>
                      <p className="ml-6 font-mono text-xs text-ink-muted">
                        {t.reference}
                        {t.recurrence !== "NONE" && " · repeats"}
                      </p>
                    </td>
                    <td className="max-w-56">
                      <LinkedRecordLink linked={t.linked} />
                    </td>
                    <td className="text-ink-muted">{view === "mine" ? t.createdBy.name : (t.assignedTo?.name ?? "Unassigned")}</td>
                    <td>
                      <DueText task={t} />
                    </td>
                    <td>
                      <PriorityBadge priority={t.priority} />
                    </td>
                  </tr>
                );
              })}
            </Table>
            <Pagination page={tasks.data.page} pageSize={tasks.data.pageSize} total={tasks.data.total} onPage={setPageNo} />
          </>
        )}
      </Panel>
      {openTask && <TaskDetailModal taskId={openTask} onClose={() => setOpenTask(null)} />}
    </>
  );
}
