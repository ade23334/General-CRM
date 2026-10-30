import { z } from "zod";
import { idSchema, listQuerySchema, optionalText } from "./common.js";

// Task module contracts. Activities (logged calls/meetings/visits) live in activities.ts.

export const TASK_TYPES = ["CALL", "EMAIL", "MEETING", "FIELD_VISIT", "BRANCH_VISIT", "NOTE", "OTHER"] as const;
export const taskTypeSchema = z.enum(TASK_TYPES);
export type TaskType = (typeof TASK_TYPES)[number];

export const TASK_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const taskPrioritySchema = z.enum(TASK_PRIORITIES);
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_STATUSES = ["OPEN", "IN_PROGRESS", "COMPLETED", "CANCELLED", "ON_HOLD"] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_RECURRENCES = ["NONE", "DAILY", "WEEKLY", "MONTHLY"] as const;
export const taskRecurrenceSchema = z.enum(TASK_RECURRENCES);
export type TaskRecurrence = (typeof TASK_RECURRENCES)[number];

/** Types whose completion can be recorded as a logged activity with an outcome. */
export const LOGGABLE_TASK_TYPES: readonly TaskType[] = ["CALL", "MEETING", "FIELD_VISIT", "BRANCH_VISIT"];

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  CALL: "Call",
  EMAIL: "Email",
  MEETING: "Meeting",
  FIELD_VISIT: "Field visit",
  BRANCH_VISIT: "Branch visit",
  NOTE: "Note",
  OTHER: "To-do",
};

export const taskViewSchema = z.enum(["mine", "created", "team"]);
export type TaskView = z.infer<typeof taskViewSchema>;

const optionalId = z
  .union([idSchema, z.literal("")])
  .optional()
  .transform((v) => (v ? v : undefined));

const optionalDate = z
  .union([z.coerce.date(), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v instanceof Date ? v : undefined));

const taskFields = {
  title: z.string().trim().min(2, "Give the task a title").max(200),
  description: optionalText(2000),
  type: taskTypeSchema.default("OTHER"),
  priority: taskPrioritySchema.default("NORMAL"),
  dueAt: optionalDate,
  reminderAt: optionalDate,
  assignedToId: optionalId,
  recurrence: taskRecurrenceSchema.default("NONE"),
};

const reminderBeforeDue = (v: { dueAt?: Date; reminderAt?: Date }) => !v.dueAt || !v.reminderAt || v.reminderAt <= v.dueAt;
const recurrenceNeedsDue = (v: { dueAt?: Date; recurrence: TaskRecurrence }) => v.recurrence === "NONE" || !!v.dueAt;

export const taskCreateSchema = z
  .object({
    ...taskFields,
    leadId: optionalId,
    customerId: optionalId,
    opportunityId: optionalId,
  })
  .refine((v) => [v.leadId, v.customerId, v.opportunityId].filter(Boolean).length <= 1, {
    message: "Link the task to one record at most",
    path: ["leadId"],
  })
  .refine(reminderBeforeDue, { message: "The reminder must be before the due time", path: ["reminderAt"] })
  .refine(recurrenceNeedsDue, { message: "A repeating task needs a due date", path: ["recurrence"] });
export type TaskCreateInput = z.infer<typeof taskCreateSchema>;

/** Editing keeps the linked record; reassigning goes through `reassign`. */
export const taskUpdateSchema = z
  .object({ id: idSchema, ...taskFields })
  .refine(reminderBeforeDue, { message: "The reminder must be before the due time", path: ["reminderAt"] })
  .refine(recurrenceNeedsDue, { message: "A repeating task needs a due date", path: ["recurrence"] });

export const taskSetStatusSchema = z.object({
  id: idSchema,
  status: z.enum(["OPEN", "IN_PROGRESS", "ON_HOLD", "CANCELLED"]),
});

export const taskReassignSchema = z.object({ id: idSchema, assignedToId: idSchema });

export const taskListQuerySchema = listQuerySchema.extend({
  view: taskViewSchema.default("mine"),
  status: z.enum(["open", "COMPLETED", "CANCELLED", "OPEN", "IN_PROGRESS", "ON_HOLD", "all"]).default("open"),
  priority: taskPrioritySchema.optional(),
  type: taskTypeSchema.optional(),
  assignedToId: idSchema.optional(),
  due: z.enum(["overdue", "today", "week", "none"]).optional(),
  dueFrom: z.coerce.date().optional(),
  dueTo: z.coerce.date().optional(),
  leadId: idSchema.optional(),
  customerId: idSchema.optional(),
  opportunityId: idSchema.optional(),
});
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;

export const taskCalendarQuerySchema = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  view: taskViewSchema.default("mine"),
  includeCompleted: z.boolean().default(true),
});
