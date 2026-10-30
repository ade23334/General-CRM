import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import { Briefcase, Building2, CircleCheckBig, FileText, Mail, MapPin, Phone, UserRound, Users, type LucideIcon } from "lucide-react";
import type { AppRouter } from "@mfcrm/api/router";
import type { TaskPriority, TaskRecurrence, TaskType } from "@mfcrm/contracts";
import { Badge } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";

type Outputs = inferRouterOutputs<AppRouter>;
export type TaskItem = Outputs["tasks"]["list"]["items"][number];
export type CalendarTask = Outputs["tasks"]["calendar"][number];
export type LinkedRecord = NonNullable<TaskItem["linked"]>;

export const TYPE_ICONS: Record<TaskType, LucideIcon> = {
  CALL: Phone,
  EMAIL: Mail,
  MEETING: Users,
  FIELD_VISIT: MapPin,
  BRANCH_VISIT: Building2,
  NOTE: FileText,
  OTHER: CircleCheckBig,
};

export function TypeIcon({ type, className }: { type: TaskType; className?: string }) {
  const Icon = TYPE_ICONS[type];
  return <Icon className={cn("size-4 text-ink-muted", className)} aria-hidden />;
}

export const PRIORITY_LABELS: Record<TaskPriority, string> = { LOW: "Low", NORMAL: "Normal", HIGH: "High", URGENT: "Urgent" };

export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  if (priority === "URGENT") return <Badge tone="red">Urgent</Badge>;
  if (priority === "HIGH") return <Badge tone="amber">High</Badge>;
  if (priority === "LOW") return <Badge>Low</Badge>;
  return null;
}

export const RECURRENCE_LABELS: Record<TaskRecurrence, string> = { NONE: "Doesn't repeat", DAILY: "Every day", WEEKLY: "Every week", MONTHLY: "Every month" };

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayMonth = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** "Today 14:00", "Tomorrow 09:30", "Mon 3 Nov 10:00", or a full date for far-away dates. */
export function formatDue(due: Date | string | null | undefined) {
  if (!due) return "No due date";
  const d = new Date(due);
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const t = time.format(d);
  if (sameDay(d, now)) return `Today ${t}`;
  if (sameDay(d, tomorrow)) return `Tomorrow ${t}`;
  if (sameDay(d, yesterday)) return `Yesterday ${t}`;
  if (Math.abs(d.getTime() - now.getTime()) < 6 * 86_400_000) return `${dayMonth.format(d)} ${t}`;
  return formatDate(d);
}

export function DueText({ task }: { task: Pick<TaskItem, "dueAt" | "overdue" | "status"> }) {
  return (
    <span className={cn("whitespace-nowrap text-sm", task.overdue ? "font-medium text-danger" : task.status === "COMPLETED" ? "text-ink-muted" : "text-ink")}>
      {task.overdue && "Overdue · "}
      {formatDue(task.dueAt)}
    </span>
  );
}

const LINK_ICONS = { lead: UserRound, customer: Users, opportunity: Briefcase } as const;
export const linkedPath = (l: LinkedRecord) => `/${l.kind === "opportunity" ? "opportunities" : `${l.kind}s`}/${l.id}`;

export function LinkedRecordLink({ linked, className }: { linked: LinkedRecord | null; className?: string }) {
  if (!linked) return <span className={cn("text-sm text-ink-muted", className)}>—</span>;
  const Icon = LINK_ICONS[linked.kind];
  return (
    <Link to={linkedPath(linked)} onClick={(e) => e.stopPropagation()} className={cn("inline-flex min-w-0 items-center gap-1.5 text-sm text-link hover:underline", className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{linked.name}</span>
    </Link>
  );
}

/** Next due date a repeating task will get, for the completion confirmation. */
export function nextDueLabel(task: Pick<TaskItem, "dueAt" | "recurrence">) {
  if (task.recurrence === "NONE" || !task.dueAt) return null;
  const d = new Date(task.dueAt);
  if (task.recurrence === "DAILY") d.setDate(d.getDate() + 1);
  if (task.recurrence === "WEEKLY") d.setDate(d.getDate() + 7);
  if (task.recurrence === "MONTHLY") d.setMonth(d.getMonth() + 1);
  return formatDue(d);
}

/** Invalidates every task query (lists, calendar, counts, panels) after a change. */
export function useInvalidateTasks() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries(trpc.tasks.pathFilter());
}

/** Completes a task, confirming first for repeating tasks. Returns a function to call with the task. */
export function useCompleteTask() {
  const trpc = useTRPC();
  const invalidate = useInvalidateTasks();
  const complete = useMutation(trpc.tasks.complete.mutationOptions({ onSettled: invalidate }));
  const run = (task: Pick<TaskItem, "id" | "dueAt" | "recurrence" | "title">) => {
    const next = nextDueLabel(task);
    if (next && !window.confirm(`Complete “${task.title}”? The next one will be created for ${next}.`)) return;
    complete.mutate({ id: task.id });
  };
  return { run, pending: complete.isPending, error: complete.error };
}

/** "2026-10-30T14:00" for <input type="datetime-local"> in the user's local time. */
export function toLocalInput(d: Date | string | null | undefined) {
  if (!d) return "";
  const date = new Date(d);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
