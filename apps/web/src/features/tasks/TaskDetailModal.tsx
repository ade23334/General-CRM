import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleCheck, Pencil, RotateCcw } from "lucide-react";
import { LOGGABLE_TASK_TYPES, TASK_TYPE_LABELS } from "@mfcrm/contracts";
import { Badge, Button, DetailList, ErrorNotice, Modal, Spinner } from "@/components/ui";
import { formatDateTime, humanize } from "@/lib/format";
import { useCan } from "@/lib/hooks";
import { useTRPC } from "@/lib/trpc";
import LogActivityModal from "./activities/LogActivityModal";
import TaskFormModal from "./TaskFormModal";
import { DueText, LinkedRecordLink, PriorityBadge, RECURRENCE_LABELS, TypeIcon, useCompleteTask, useInvalidateTasks } from "./shared";

const OPEN = ["OPEN", "IN_PROGRESS", "ON_HOLD"];

export default function TaskDetailModal({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const trpc = useTRPC();
  const can = useCan();
  const canManage = can("tasks.manage");
  const invalidate = useInvalidateTasks();
  const task = useQuery(trpc.tasks.get.queryOptions({ id: taskId }));
  const [mode, setMode] = useState<null | "edit" | "log">(null);
  const complete = useCompleteTask();
  const setStatus = useMutation(trpc.tasks.setStatus.mutationOptions({ onSettled: invalidate }));
  const reopen = useMutation(trpc.tasks.reopen.mutationOptions({ onSettled: invalidate }));
  const completeAfterLog = useMutation(trpc.tasks.complete.mutationOptions({ onSettled: invalidate }));

  if (mode === "edit") return <TaskFormModal taskId={taskId} onClose={() => setMode(null)} />;

  const t = task.data;
  if (mode === "log" && t) {
    return (
      <LogActivityModal
        defaults={{
          taskId: t.id,
          type: t.type,
          subject: t.title,
          leadId: t.linked?.kind === "lead" ? t.linked.id : undefined,
          customerId: t.linked?.kind === "customer" ? t.linked.id : undefined,
          opportunityId: t.linked?.kind === "opportunity" ? t.linked.id : undefined,
        }}
        onClose={() => setMode(null)}
        // The activity may already complete the task; `complete` is idempotent, so make sure it's done.
        onLogged={() => completeAfterLog.mutate({ id: t.id }, { onSettled: () => setMode(null) })}
      />
    );
  }

  const isOpen = t ? OPEN.includes(t.status) : false;
  const loggable = t ? LOGGABLE_TASK_TYPES.includes(t.type) : false;
  const error = complete.error ?? setStatus.error ?? reopen.error ?? completeAfterLog.error;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t?.title ?? "Task"}
      description={t ? `${t.reference} · ${TASK_TYPE_LABELS[t.type]}` : undefined}
      footer={
        t && canManage ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              {isOpen && (
                <Button variant="secondary" size="sm" onClick={() => setMode("edit")}>
                  <Pencil className="size-3.5" aria-hidden /> Edit
                </Button>
              )}
              {t.status === "OPEN" && (
                <Button variant="ghost" size="sm" onClick={() => setStatus.mutate({ id: t.id, status: "IN_PROGRESS" })}>
                  Start
                </Button>
              )}
              {isOpen && t.status !== "ON_HOLD" && (
                <Button variant="ghost" size="sm" onClick={() => setStatus.mutate({ id: t.id, status: "ON_HOLD" })}>
                  Put on hold
                </Button>
              )}
              {t.status === "ON_HOLD" && (
                <Button variant="ghost" size="sm" onClick={() => setStatus.mutate({ id: t.id, status: "OPEN" })}>
                  Resume
                </Button>
              )}
              {isOpen && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => window.confirm("Cancel this task?") && setStatus.mutate({ id: t.id, status: "CANCELLED" })}
                >
                  Cancel task
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {isOpen && loggable && (
                <Button variant="secondary" onClick={() => setMode("log")}>
                  Complete and log outcome
                </Button>
              )}
              {isOpen && (
                <Button onClick={() => complete.run(t)} loading={complete.pending}>
                  <CircleCheck className="size-4" aria-hidden /> Complete
                </Button>
              )}
              {!isOpen && (
                <Button variant="secondary" onClick={() => reopen.mutate({ id: t.id })} loading={reopen.isPending}>
                  <RotateCcw className="size-4" aria-hidden /> Reopen
                </Button>
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {task.isPending ? (
        <Spinner />
      ) : task.isError ? (
        <ErrorNotice error={task.error} />
      ) : (
        <div className="space-y-5">
          <ErrorNotice error={error} />
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={t!.status === "COMPLETED" ? "green" : t!.status === "CANCELLED" ? "neutral" : t!.overdue ? "red" : "blue"}>{t!.overdue ? "Overdue" : humanize(t!.status)}</Badge>
            <PriorityBadge priority={t!.priority} />
            <span className="inline-flex items-center gap-1.5 text-sm text-ink-muted">
              <TypeIcon type={t!.type} /> {TASK_TYPE_LABELS[t!.type]}
            </span>
          </div>
          <DetailList
            items={[
              { label: "Due", value: <DueText task={t!} /> },
              { label: "Assigned to", value: t!.assignedTo?.name ?? "Unassigned" },
              { label: "Linked to", value: <LinkedRecordLink linked={t!.linked} /> },
              { label: "Reminder", value: t!.reminderAt ? formatDateTime(t!.reminderAt) : "None" },
              { label: "Repeats", value: RECURRENCE_LABELS[t!.recurrence] },
              { label: "Created", value: `${formatDateTime(t!.createdAt)} by ${t!.createdBy.name}` },
              ...(t!.completedAt ? [{ label: "Completed", value: formatDateTime(t!.completedAt) }] : []),
            ]}
          />
          {t!.description && (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Notes</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{t!.description}</p>
            </div>
          )}
          {t!.activities.length > 0 && (
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">Logged outcome</p>
              <ul className="mt-2 space-y-2">
                {t!.activities.map((a) => (
                  <li key={a.id} className="rounded-lg bg-surface px-3 py-2 text-sm">
                    <p className="font-medium text-ink">{a.subject}</p>
                    {a.outcome && <p className="text-ink-muted">{a.outcome}</p>}
                    <p className="text-xs text-ink-muted">{formatDateTime(a.occurredAt)}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
