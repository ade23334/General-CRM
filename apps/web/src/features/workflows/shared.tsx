import { useQueryClient } from "@tanstack/react-query";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "@mfcrm/api/router";
import {
  CONDITION_OPERATORS,
  WORKFLOW_ACTIONS,
  WORKFLOW_RUN_STATUS_LABELS,
  WORKFLOW_STATUS_LABELS,
  WORKFLOW_TRIGGERS,
  type TriggerDefinition,
  type WorkflowAction,
  type WorkflowCondition,
  type WorkflowRunStatusCode,
  type WorkflowStatusCode,
} from "@mfcrm/contracts";
import { Badge, type BadgeTone } from "@/components/ui";
import { useTRPC } from "@/lib/trpc";

type Out = inferRouterOutputs<AppRouter>["workflows"];
export type WorkflowDetailData = Out["get"];
export type RunTraceData = Out["run"];

const statusTone: Record<WorkflowStatusCode, BadgeTone> = { DRAFT: "neutral", PENDING_APPROVAL: "amber", ACTIVE: "green", PAUSED: "amber", ARCHIVED: "neutral" };
export function WorkflowStatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTone[status as WorkflowStatusCode] ?? "neutral"}>{WORKFLOW_STATUS_LABELS[status as WorkflowStatusCode] ?? status}</Badge>;
}

const runTone: Record<WorkflowRunStatusCode, BadgeTone> = { PENDING: "blue", RUNNING: "blue", SUCCEEDED: "green", SKIPPED: "neutral", FAILED: "red", CANCELLED: "neutral" };
export function RunStatusBadge({ status }: { status: string }) {
  return <Badge tone={runTone[status as WorkflowRunStatusCode] ?? "neutral"}>{WORKFLOW_RUN_STATUS_LABELS[status as WorkflowRunStatusCode] ?? status}</Badge>;
}

export const triggerOf = (code: string) => (WORKFLOW_TRIGGERS as Record<string, TriggerDefinition>)[code];
export const triggerLabel = (code: string) => triggerOf(code)?.label ?? code;

const nice = (s: string) => (/^[A-Z_]+$/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : s);
const show = (v: unknown) => (Array.isArray(v) ? v.map((x) => nice(String(x))).join(", ") : typeof v === "string" ? nice(v) : typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "number" ? v.toLocaleString("en-GB") : String(v ?? ""));

/** "Estimated amount is at least 50,000". */
export function describeCondition(trigger: string, c: WorkflowCondition) {
  const field = triggerOf(trigger)?.fields[c.field]?.label ?? c.field;
  const op = CONDITION_OPERATORS[c.op]?.label ?? c.op;
  return c.op === "is_empty" || c.op === "is_not_empty" ? `${field} ${op}` : `${field} ${op} ${show(c.value)}`;
}

/** "Create a task for the record's owner: “Call {{reference}}” (due in 4 h, High)". */
export function describeAction(a: WorkflowAction, userName: (id: string) => string) {
  switch (a.type) {
    case "notify_users":
      return `Notify ${a.recipients === "record_owner" ? "the record's owner" : a.userIds.map(userName).join(", ")}: “${a.title}”`;
    case "create_task":
      return `Create a task for ${a.assignTo === "record_owner" ? "the record's owner" : userName(a.userId ?? "")}: “${a.title}” (due in ${a.dueInHours} h, ${a.priority.toLowerCase()} priority)`;
    case "assign_owner":
      return `Assign it to ${userName(a.userId)}`;
    case "send_sms":
      return `Text the customer: “${a.body}”`;
    default:
      return WORKFLOW_ACTIONS[(a as WorkflowAction).type]?.label ?? "Action";
  }
}

export function useInvalidateWorkflows() {
  const trpc = useTRPC();
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: trpc.workflows.pathKey() });
}
