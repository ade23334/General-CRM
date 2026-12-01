import { useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@mfcrm/api/router";
import { AlertCircle } from "lucide-react";
import { TICKET_SOURCE_LABELS, TICKET_STATUS_LABELS, type TicketPriority, type TicketSource, type TicketStatus } from "@mfcrm/contracts";
import { Badge, type BadgeTone } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { useTRPC } from "@/lib/trpc";
import { cn } from "@/lib/utils";

type SupportOut = inferRouterOutputs<AppRouter>["support"];
export type TicketItem = SupportOut["list"]["items"][number];
export type TicketDetailData = SupportOut["get"];

export const PRIORITY_LABELS: Record<TicketPriority, string> = { LOW: "Low", NORMAL: "Normal", HIGH: "High", CRITICAL: "Critical" };
const priorityTone: Record<TicketPriority, BadgeTone> = { LOW: "neutral", NORMAL: "blue", HIGH: "amber", CRITICAL: "red" };
const statusTone: Record<TicketStatus, BadgeTone> = {
  OPEN: "blue",
  ASSIGNED: "blue",
  IN_PROGRESS: "blue",
  WAITING_FOR_CUSTOMER: "amber",
  ESCALATED: "red",
  RESOLVED: "green",
  CLOSED: "neutral",
  REOPENED: "amber",
};

export const sourceLabel = (s: string | null) => (s && s in TICKET_SOURCE_LABELS ? TICKET_SOURCE_LABELS[s as TicketSource] : (s ?? "—"));

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone[status as TicketStatus] ?? "neutral"}>{TICKET_STATUS_LABELS[status as TicketStatus] ?? status}</Badge>;
}

export function PriorityBadge({ priority }: { priority: string }) {
  return <Badge tone={priorityTone[priority as TicketPriority] ?? "neutral"}>{PRIORITY_LABELS[priority as TicketPriority] ?? priority}</Badge>;
}

/** "in 3 h", "2 days ago". */
export function relative(d: Date | string) {
  const ms = new Date(d).getTime() - Date.now();
  const abs = Math.abs(ms);
  const fmt = new Intl.RelativeTimeFormat("en-GB", { numeric: "auto" });
  if (abs < 3_600_000) return fmt.format(Math.round(ms / 60_000), "minute");
  if (abs < 86_400_000) return fmt.format(Math.round(ms / 3_600_000), "hour");
  return fmt.format(Math.round(ms / 86_400_000), "day");
}

/** Deadline with an overdue warning (icon + words, not colour alone). */
export function DueText({ ticket, className }: { ticket: Pick<TicketItem, "dueAt" | "overdue" | "status" | "metDeadline">; className?: string }) {
  if (!ticket.dueAt) return <span className={cn("text-ink-muted", className)}>No deadline</span>;
  if (ticket.overdue) {
    return (
      <span className={cn("inline-flex items-center gap-1 font-semibold text-danger", className)} title={formatDateTime(ticket.dueAt)}>
        <AlertCircle className="size-3.5" aria-hidden /> Overdue · {relative(ticket.dueAt)}
      </span>
    );
  }
  if (ticket.metDeadline != null) {
    return <span className={cn(ticket.metDeadline ? "text-positive" : "text-danger", className)}>{ticket.metDeadline ? "Met deadline" : "Missed deadline"}</span>;
  }
  return (
    <span className={cn("text-ink", className)} title={formatDateTime(ticket.dueAt)}>
      Due {relative(ticket.dueAt)}
    </span>
  );
}

/** Refreshes every support query (list, counts, ticket pages, the dashboard card). */
export function useInvalidateSupport() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries(trpc.support.pathFilter()),
      qc.invalidateQueries(trpc.dashboard.pathFilter()),
    ]);
}

/** Hours as a friendly duration: 4 → "4 hours", 72 → "3 days". */
export const hoursLabel = (h: number) => (h % 24 === 0 ? `${h / 24} day${h === 24 ? "" : "s"}` : `${h} hour${h === 1 ? "" : "s"}`);
