import { z } from "zod";
import { idSchema, listQuerySchema } from "./common.js";

// Workflow and automation. Behaviour: docs/architecture.md §4.5; API: docs/api-contracts.md §6;
// data: docs/data-dictionary.md §5.

// ---------------------------------------------------------------------------
// Triggers: business events modules publish, and the fields rules can test
// ---------------------------------------------------------------------------

export type FieldType = "text" | "number" | "boolean" | "enum";
export interface TriggerField {
  label: string;
  type: FieldType;
  options?: readonly string[];
}
export type RecordKind = "lead" | "ticket" | "customer" | "document";

export interface TriggerDefinition {
  label: string;
  description: string;
  /** The record the event is about; actions act on it. */
  record: RecordKind;
  fields: Record<string, TriggerField>;
}

const TEMPERATURES = ["COLD", "WARM", "HOT"] as const;
const CUSTOMER_TYPES = ["INDIVIDUAL", "BUSINESS"] as const;
const PRIORITIES = ["LOW", "NORMAL", "HIGH", "CRITICAL"] as const;
const CUSTOMER_STATUSES = ["PROSPECT", "ACTIVE", "DORMANT", "INACTIVE", "RESTRICTED", "ARCHIVED"] as const;

export const WORKFLOW_TRIGGERS = {
  "lead.created": {
    label: "Lead is created",
    description: "A new lead is captured, by staff or from a campaign.",
    record: "lead",
    fields: {
      branch: { label: "Branch", type: "text" },
      source: { label: "Lead source", type: "text" },
      service: { label: "Service", type: "text" },
      campaign: { label: "Campaign", type: "text" },
      temperature: { label: "Temperature", type: "enum", options: TEMPERATURES },
      customerType: { label: "Customer type", type: "enum", options: CUSTOMER_TYPES },
      estimatedAmount: { label: "Estimated amount", type: "number" },
      hasOwner: { label: "Has an owner", type: "boolean" },
    },
  },
  "lead.assigned": {
    label: "Lead is reassigned",
    description: "A lead gets a new owner.",
    record: "lead",
    fields: {
      branch: { label: "Branch", type: "text" },
      temperature: { label: "Temperature", type: "enum", options: TEMPERATURES },
      estimatedAmount: { label: "Estimated amount", type: "number" },
    },
  },
  "ticket.created": {
    label: "Support ticket is logged",
    description: "A customer query, request or complaint is logged.",
    record: "ticket",
    fields: {
      branch: { label: "Branch", type: "text" },
      category: { label: "Category", type: "text" },
      priority: { label: "Priority", type: "enum", options: PRIORITIES },
      source: { label: "Source", type: "text" },
      hasCustomer: { label: "Linked to a customer", type: "boolean" },
      hasAssignee: { label: "Has an assignee", type: "boolean" },
    },
  },
  "ticket.escalated": {
    label: "Support ticket is escalated",
    description: "A ticket is handed to someone more senior.",
    record: "ticket",
    fields: {
      branch: { label: "Branch", type: "text" },
      category: { label: "Category", type: "text" },
      priority: { label: "Priority", type: "enum", options: PRIORITIES },
    },
  },
  "customer.status_changed": {
    label: "Customer status changes",
    description: "A customer becomes active, dormant, inactive, restricted or archived.",
    record: "customer",
    fields: {
      branch: { label: "Branch", type: "text" },
      from: { label: "Previous status", type: "enum", options: CUSTOMER_STATUSES },
      to: { label: "New status", type: "enum", options: CUSTOMER_STATUSES },
      customerType: { label: "Customer type", type: "enum", options: CUSTOMER_TYPES },
    },
  },
  "document.rejected": {
    label: "Document is rejected",
    description: "A checker rejects a document or asks for a new copy.",
    record: "document",
    fields: {
      branch: { label: "Branch", type: "text" },
      category: { label: "Document type", type: "text" },
      requestResubmission: { label: "New copy requested", type: "boolean" },
    },
  },
} as const satisfies Record<string, TriggerDefinition>;

export type WorkflowTrigger = keyof typeof WORKFLOW_TRIGGERS;
export const WORKFLOW_TRIGGER_CODES = Object.keys(WORKFLOW_TRIGGERS) as WorkflowTrigger[];
export const workflowTriggerSchema = z.enum(WORKFLOW_TRIGGER_CODES as [WorkflowTrigger, ...WorkflowTrigger[]]);

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

export const CONDITION_OPERATORS = {
  eq: { label: "is", types: ["text", "number", "enum", "boolean"] },
  neq: { label: "is not", types: ["text", "number", "enum", "boolean"] },
  in: { label: "is one of", types: ["text", "enum"] },
  contains: { label: "contains", types: ["text"] },
  gt: { label: "is more than", types: ["number"] },
  gte: { label: "is at least", types: ["number"] },
  lt: { label: "is less than", types: ["number"] },
  lte: { label: "is at most", types: ["number"] },
  is_empty: { label: "is empty", types: ["text", "number"] },
  is_not_empty: { label: "is not empty", types: ["text", "number"] },
} as const satisfies Record<string, { label: string; types: FieldType[] }>;
export type ConditionOperator = keyof typeof CONDITION_OPERATORS;
const operatorSchema = z.enum(Object.keys(CONDITION_OPERATORS) as [ConditionOperator, ...ConditionOperator[]]);

export const workflowConditionSchema = z.object({
  field: z.string().min(1).max(50),
  op: operatorSchema,
  /** Text, number or boolean; an array for "in". Ignored by is_empty / is_not_empty. */
  value: z.union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(200)).max(50)]).optional(),
});
export type WorkflowCondition = z.infer<typeof workflowConditionSchema>;

// ---------------------------------------------------------------------------
// Actions. Texts may use {{placeholders}}: {{reference}} and any trigger field, e.g. {{category}}.
// ---------------------------------------------------------------------------

const template = (max: number) => z.string().trim().min(1, "Required").max(max);
const recipient = z.enum(["record_owner", "specific_users"]);

export const workflowActionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("notify_users"),
    /** record_owner = the lead's owner / ticket's assignee / customer's owner / document's uploader. */
    recipients: recipient,
    userIds: z.array(idSchema).max(20).default([]),
    title: template(150),
    body: template(1000),
  }),
  z.object({
    type: z.literal("create_task"),
    assignTo: z.enum(["record_owner", "specific_user"]),
    userId: idSchema.optional(),
    title: template(200),
    dueInHours: z.coerce.number().int().min(0).max(24 * 90),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  }),
  z.object({
    type: z.literal("assign_owner"),
    /** Leads: new owner. Tickets: new assignee. */
    userId: idSchema,
  }),
  z.object({
    type: z.literal("send_sms"),
    /** To the customer (or lead) the record belongs to. Opted-out numbers are skipped. */
    body: template(480),
  }),
]);
export type WorkflowAction = z.infer<typeof workflowActionSchema>;
export type WorkflowActionType = WorkflowAction["type"];

export const WORKFLOW_ACTIONS: Record<WorkflowActionType, { label: string; description: string; records: readonly RecordKind[] }> = {
  notify_users: { label: "Notify staff", description: "Send a CRM notification (and SMS if they've chosen it).", records: ["lead", "ticket", "customer", "document"] },
  create_task: { label: "Create a task", description: "Create a task linked to the record.", records: ["lead", "ticket", "customer", "document"] },
  assign_owner: { label: "Assign to someone", description: "Give the lead or ticket to a specific person.", records: ["lead", "ticket"] },
  send_sms: { label: "Text the customer", description: "Send an SMS to the customer or lead.", records: ["lead", "ticket", "customer"] },
};

/** The rule a version is saved with. Trigger-specific checks (fields, operators, actions allowed) are in validateWorkflowDefinition. */
export const workflowDefinitionSchema = z.object({
  name: z.string().trim().min(3, "Give the workflow a name").max(120),
  description: z.string().trim().max(1000).optional().transform((s) => s || undefined),
  trigger: workflowTriggerSchema,
  conditions: z.array(workflowConditionSchema).max(10).default([]),
  actions: z.array(workflowActionSchema).min(1, "Add at least one action").max(5),
});
export type WorkflowDefinitionInput = z.infer<typeof workflowDefinitionSchema>;

/** Checks the conditions and actions make sense for the trigger. Returns problems as messages. */
export function validateWorkflowDefinition(def: WorkflowDefinitionInput): string[] {
  const trigger = WORKFLOW_TRIGGERS[def.trigger] as TriggerDefinition;
  const problems: string[] = [];
  def.conditions.forEach((c, i) => {
    const field = trigger.fields[c.field];
    if (!field) return problems.push(`Condition ${i + 1}: “${c.field}” isn't available for this trigger.`);
    if (!(CONDITION_OPERATORS[c.op].types as readonly FieldType[]).includes(field.type)) problems.push(`Condition ${i + 1}: “${CONDITION_OPERATORS[c.op].label}” can't be used with ${field.label}.`);
    if (c.op === "is_empty" || c.op === "is_not_empty") return;
    if (c.value === undefined || c.value === "") return problems.push(`Condition ${i + 1}: enter a value.`);
    if (c.op === "in" && !Array.isArray(c.value)) problems.push(`Condition ${i + 1}: choose one or more values.`);
    if (field.type === "number" && typeof c.value !== "number") problems.push(`Condition ${i + 1}: ${field.label} needs a number.`);
    if (field.type === "boolean" && typeof c.value !== "boolean") problems.push(`Condition ${i + 1}: choose yes or no.`);
    if (field.type === "enum" && field.options) {
      const values = Array.isArray(c.value) ? c.value : [c.value];
      if (values.some((v) => !field.options!.includes(String(v)))) problems.push(`Condition ${i + 1}: choose from the list for ${field.label}.`);
    }
  });
  def.actions.forEach((a, i) => {
    if (!WORKFLOW_ACTIONS[a.type].records.includes(trigger.record)) problems.push(`Action ${i + 1}: “${WORKFLOW_ACTIONS[a.type].label}” can't be used when ${trigger.label.toLowerCase()}.`);
    if (a.type === "notify_users" && a.recipients === "specific_users" && a.userIds.length === 0) problems.push(`Action ${i + 1}: choose who to notify.`);
    if (a.type === "create_task" && a.assignTo === "specific_user" && !a.userId) problems.push(`Action ${i + 1}: choose who gets the task.`);
  });
  return problems;
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

export const WORKFLOW_STATUSES = ["DRAFT", "PENDING_APPROVAL", "ACTIVE", "PAUSED", "ARCHIVED"] as const;
export type WorkflowStatusCode = (typeof WORKFLOW_STATUSES)[number];
export const WORKFLOW_STATUS_LABELS: Record<WorkflowStatusCode, string> = {
  DRAFT: "Draft",
  PENDING_APPROVAL: "Awaiting approval",
  ACTIVE: "Active",
  PAUSED: "Paused",
  ARCHIVED: "Archived",
};

export const WORKFLOW_RUN_STATUSES = ["PENDING", "RUNNING", "SUCCEEDED", "SKIPPED", "FAILED", "CANCELLED"] as const;
export type WorkflowRunStatusCode = (typeof WORKFLOW_RUN_STATUSES)[number];
export const WORKFLOW_RUN_STATUS_LABELS: Record<WorkflowRunStatusCode, string> = {
  PENDING: "Waiting",
  RUNNING: "Running",
  SUCCEEDED: "Done",
  SKIPPED: "Conditions not met",
  FAILED: "Failed",
  CANCELLED: "Cancelled",
};
/** Tries per action before the run is marked FAILED (permanent errors fail at once). */
export const WORKFLOW_MAX_ATTEMPTS = 3;

// ---------------------------------------------------------------------------
// API inputs
// ---------------------------------------------------------------------------

export const workflowListQuerySchema = listQuerySchema.extend({
  status: z.enum(WORKFLOW_STATUSES).optional(),
});
export const workflowCreateSchema = workflowDefinitionSchema;
export const workflowUpdateSchema = workflowDefinitionSchema.extend({ id: idSchema });
export const workflowIdSchema = z.object({ id: idSchema });
export const workflowReasonSchema = z.object({ id: idSchema, reason: z.string().trim().min(3, "Give a reason").max(500) });
export const workflowRunListQuerySchema = listQuerySchema.omit({ search: true }).extend({
  workflowId: idSchema.optional(),
  status: z.enum(WORKFLOW_RUN_STATUSES).optional(),
});
