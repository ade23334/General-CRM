import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import {
  normalizeMsisdn,
  WORKFLOW_MAX_ATTEMPTS,
  WORKFLOW_TRIGGERS,
  type TriggerDefinition,
  type WorkflowAction,
  type WorkflowCondition,
} from "@mfcrm/contracts";
import { generateReference } from "../../lib/records.js";
import { notify } from "../notifications/notifications.service.js";
import { isOptedOut, queueMessage } from "../omnichannel/messaging.service.js";
import { userCanReadLeadInBranch } from "../customers/customers.service.js";
import type { Db, EventPayload } from "./events.js";

/**
 * Workflow engine. Two stages, both driven by the dispatcher loop:
 *  1. Events → runs. Each PENDING BusinessEvent becomes one WorkflowExecution per ACTIVE workflow version
 *     with that trigger; (workflowId, eventId) is unique, so re-processing an event adds nothing.
 *  2. Runs → steps. Conditions are evaluated once and stored; then each action is a WorkflowStep whose
 *     effect and SUCCEEDED mark are written in ONE transaction. A retry resumes at the first unfinished
 *     step, so finished steps are never repeated. Failed steps retry with backoff, up to
 *     WORKFLOW_MAX_ATTEMPTS; then the run is FAILED, audited and its submitter notified.
 * Actions taken by workflows do not publish events themselves, so workflows can't trigger each other in loops.
 */

type Tx = Prisma.TransactionClient;
const isClient = (db: Db): db is PrismaClient => typeof (db as PrismaClient).$transaction === "function";

/**
 * Runs fn atomically: a real transaction on the client, or a SAVEPOINT when `db` is already a transaction
 * (so a failing step is rolled back on its own either way).
 */
export async function atomically<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (isClient(db)) return db.$transaction(fn, { timeout: 30_000 });
  const name = `wf_${randomUUID().replace(/-/g, "")}`;
  await db.$executeRawUnsafe(`SAVEPOINT ${name}`);
  try {
    const out = await fn(db);
    await db.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`);
    return out;
  } catch (err) {
    await db.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
    throw err;
  }
}

/** An error retrying won't fix (record gone, user inactive, bad configuration). */
export class PermanentActionError extends Error {}

// ---------------------------------------------------------------------------
// Conditions and templates (pure)
// ---------------------------------------------------------------------------

export function evaluateCondition(c: WorkflowCondition, fields: EventPayload["fields"]) {
  const actual = fields[c.field] ?? null;
  const empty = actual === null || actual === "";
  const text = (v: unknown) => String(v ?? "").trim().toLowerCase();
  let matched: boolean;
  switch (c.op) {
    case "is_empty":
      matched = empty;
      break;
    case "is_not_empty":
      matched = !empty;
      break;
    case "eq":
      matched = typeof actual === "number" || typeof actual === "boolean" ? actual === c.value : text(actual) === text(c.value);
      break;
    case "neq":
      matched = typeof actual === "number" || typeof actual === "boolean" ? actual !== c.value : text(actual) !== text(c.value);
      break;
    case "in":
      matched = Array.isArray(c.value) && c.value.some((v) => text(v) === text(actual));
      break;
    case "contains":
      matched = !empty && text(actual).includes(text(c.value));
      break;
    case "gt":
      matched = typeof actual === "number" && actual > Number(c.value);
      break;
    case "gte":
      matched = typeof actual === "number" && actual >= Number(c.value);
      break;
    case "lt":
      matched = typeof actual === "number" && actual < Number(c.value);
      break;
    case "lte":
      matched = typeof actual === "number" && actual <= Number(c.value);
      break;
  }
  return { field: c.field, op: c.op, value: c.value ?? null, actual, matched };
}

export function evaluateConditions(conditions: WorkflowCondition[], fields: EventPayload["fields"]) {
  const results = conditions.map((c) => evaluateCondition(c, fields));
  return { matched: results.every((r) => r.matched), results };
}

/** Replaces {{reference}} and {{field}} placeholders. Unknown placeholders become empty. */
export function renderTemplate(text: string, payload: EventPayload) {
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
    if (key === "reference") return payload.reference;
    const v = payload.fields[key];
    return v === null || v === undefined ? "" : String(v);
  });
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export interface ActionContext {
  organizationId: string;
  workflow: { id: string; name: string; version: number; createdById: string };
  execution: { id: string };
  event: { type: string; entityType: string; entityId: string; payload: EventPayload };
  /** Stable per step; used as the idempotency key for anything the step creates elsewhere. */
  stepKey: string;
}
export type ActionResult = { status: "SUCCEEDED" | "SKIPPED"; output: Record<string, unknown> };
export type ActionHandler = (tx: Tx, action: WorkflowAction, ctx: ActionContext) => Promise<ActionResult>;

const RECORD_URL: Record<string, (id: string) => string> = {
  Lead: (id) => `/leads/${id}`,
  SupportTicket: (id) => `/support/${id}`,
  Customer: (id) => `/customers/${id}`,
  CustomerDocument: (id) => `/documents/${id}`,
};

/** The record's current owner (lead owner, ticket assignee, customer owner, document uploader). */
async function currentOwner(tx: Tx, ctx: ActionContext): Promise<string | null> {
  const { entityType, entityId } = ctx.event;
  const where = { id: entityId, organizationId: ctx.organizationId };
  if (entityType === "Lead") return (await tx.lead.findFirst({ where: { ...where, deletedAt: null }, select: { ownerId: true } }))?.ownerId ?? null;
  if (entityType === "SupportTicket") return (await tx.supportTicket.findFirst({ where, select: { assignedToId: true } }))?.assignedToId ?? null;
  if (entityType === "Customer") return (await tx.customer.findFirst({ where: { ...where, deletedAt: null }, select: { ownerId: true } }))?.ownerId ?? null;
  if (entityType === "CustomerDocument") return (await tx.customerDocument.findFirst({ where, select: { uploadedById: true } }))?.uploadedById ?? null;
  return null;
}

async function activeUser(tx: Tx, organizationId: string, userId: string) {
  const u = await tx.user.findFirst({ where: { id: userId, organizationId, status: "ACTIVE", deletedAt: null }, select: { id: true, branchId: true, firstName: true, lastName: true } });
  if (!u) throw new PermanentActionError("The chosen person is no longer an active user. Edit the workflow.");
  return u;
}

const auditEffect = (tx: Tx, ctx: ActionContext, action: string, metadata: Record<string, unknown>) =>
  tx.auditEvent.create({
    data: {
      organizationId: ctx.organizationId,
      action: `workflow.${action}`,
      entityType: ctx.event.entityType,
      entityId: ctx.event.entityId,
      metadata: { workflowId: ctx.workflow.id, workflow: ctx.workflow.name, version: ctx.workflow.version, executionId: ctx.execution.id, ...metadata } as Prisma.InputJsonValue,
    },
  });

export const ACTION_HANDLERS: Record<string, ActionHandler> = {
  async notify_users(tx, action, ctx) {
    if (action.type !== "notify_users") throw new PermanentActionError("Wrong action");
    let userIds = action.recipients === "record_owner" ? [await currentOwner(tx, ctx)] : action.userIds;
    if (!userIds.some(Boolean)) return { status: "SKIPPED", output: { reason: "The record has no owner to notify." } };
    if (ctx.event.entityType === "Lead") {
      const branchId = ctx.event.payload.refs.branchId;
      if (!branchId) return { status: "SKIPPED", output: { reason: "The lead has no branch." } };
      const eligible = await Promise.all(
        userIds.filter((id): id is string => Boolean(id)).map(async (id) => ({
          id,
          canRead: await userCanReadLeadInBranch(tx, ctx.organizationId, id, branchId),
        })),
      );
      userIds = eligible.filter((u) => u.canRead).map((u) => u.id);
      if (userIds.length === 0) return { status: "SKIPPED", output: { reason: "No selected users can access leads in this branch." } };
    }
    const r = await notify(tx, {
      organizationId: ctx.organizationId,
      type: "workflow.alert",
      userIds,
      title: renderTemplate(action.title, ctx.event.payload),
      body: renderTemplate(action.body, ctx.event.payload),
      actionUrl: RECORD_URL[ctx.event.entityType]?.(ctx.event.entityId),
      entity: { type: ctx.event.entityType, id: ctx.event.entityId },
      eventKey: ctx.stepKey,
    });
    return { status: "SUCCEEDED", output: { notified: r.created.length, skipped: r.skipped.length } };
  },

  async create_task(tx, action, ctx) {
    if (action.type !== "create_task") throw new PermanentActionError("Wrong action");
    const assigneeId = action.assignTo === "specific_user" ? action.userId! : await currentOwner(tx, ctx);
    if (!assigneeId) return { status: "SKIPPED", output: { reason: "The record has no owner to give the task to." } };
    const assignee = await activeUser(tx, ctx.organizationId, assigneeId);
    const refs = ctx.event.payload.refs;
    const link =
      ctx.event.entityType === "Lead" ? { leadId: ctx.event.entityId } : ctx.event.entityType === "Customer" ? { customerId: ctx.event.entityId } : { customerId: refs.customerId ?? null, leadId: refs.leadId ?? null };
    const task = await tx.task.create({
      data: {
        organizationId: ctx.organizationId,
        branchId: refs.branchId ?? assignee.branchId,
        createdById: ctx.workflow.createdById,
        assignedToId: assignee.id,
        ...link,
        reference: generateReference("TSK"),
        title: renderTemplate(action.title, ctx.event.payload).slice(0, 200),
        description: `Created automatically by workflow “${ctx.workflow.name}” (v${ctx.workflow.version}) for ${ctx.event.payload.reference}.`,
        priority: action.priority,
        dueAt: new Date(Date.now() + action.dueInHours * 3_600_000),
      },
    });
    await auditEffect(tx, ctx, "task_created", { taskId: task.id, assignedToId: assignee.id });
    await notify(tx, {
      organizationId: ctx.organizationId,
      type: "task.assigned",
      userIds: [assignee.id],
      title: `Task ${task.reference} assigned to you`,
      body: `${task.title} — from workflow “${ctx.workflow.name}”`,
      actionUrl: `/tasks?task=${task.id}`,
      entity: { type: "Task", id: task.id },
      eventKey: ctx.stepKey,
    });
    return { status: "SUCCEEDED", output: { taskId: task.id, reference: task.reference } };
  },

  async assign_owner(tx, action, ctx) {
    if (action.type !== "assign_owner") throw new PermanentActionError("Wrong action");
    const user = await activeUser(tx, ctx.organizationId, action.userId);
    const { entityType, entityId } = ctx.event;
    if (entityType === "Lead") {
      const lead = await tx.lead.findFirst({ where: { id: entityId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, reference: true, ownerId: true, branchId: true } });
      if (!lead) throw new PermanentActionError("The lead no longer exists.");
      if (lead.ownerId === user.id) return { status: "SKIPPED", output: { reason: "Already assigned to that person." } };
      if (!(await userCanReadLeadInBranch(tx, ctx.organizationId, user.id, lead.branchId))) {
        throw new PermanentActionError("The chosen user cannot access leads in this branch.");
      }
      const now = new Date();
      await tx.leadAssignment.updateMany({ where: { leadId: lead.id, endedAt: null }, data: { endedAt: now } });
      await tx.leadAssignment.create({ data: { organizationId: ctx.organizationId, leadId: lead.id, assignedToId: user.id, assignedById: ctx.workflow.createdById, reason: `Workflow: ${ctx.workflow.name}`, assignedAt: now } });
      await tx.lead.update({ where: { id: lead.id }, data: { ownerId: user.id } });
      await auditEffect(tx, ctx, "lead_assigned", { from: lead.ownerId, to: user.id });
      await notify(tx, { organizationId: ctx.organizationId, type: "lead.assigned", userIds: [user.id], title: `Lead ${lead.reference} assigned to you`, body: `By workflow “${ctx.workflow.name}”`, actionUrl: `/leads/${lead.id}`, entity: { type: "Lead", id: lead.id }, eventKey: ctx.stepKey });
      return { status: "SUCCEEDED", output: { leadId: lead.id, from: lead.ownerId, to: user.id } };
    }
    if (entityType === "SupportTicket") {
      const t = await tx.supportTicket.findFirst({ where: { id: entityId, organizationId: ctx.organizationId }, select: { id: true, reference: true, subject: true, assignedToId: true, status: true } });
      if (!t) throw new PermanentActionError("The ticket no longer exists.");
      if (t.assignedToId === user.id) return { status: "SKIPPED", output: { reason: "Already assigned to that person." } };
      await tx.supportTicket.update({ where: { id: t.id }, data: { assignedToId: user.id, ...(t.status === "OPEN" ? { status: "ASSIGNED" } : {}) } });
      await auditEffect(tx, ctx, "ticket_assigned", { from: t.assignedToId, to: user.id });
      await notify(tx, { organizationId: ctx.organizationId, type: "ticket.assigned", userIds: [user.id], title: `Ticket ${t.reference} assigned to you`, body: t.subject, actionUrl: `/support/${t.id}`, entity: { type: "SupportTicket", id: t.id }, eventKey: ctx.stepKey });
      return { status: "SUCCEEDED", output: { ticketId: t.id, from: t.assignedToId, to: user.id } };
    }
    throw new PermanentActionError("Only leads and tickets can be assigned.");
  },

  async send_sms(tx, action, ctx) {
    if (action.type !== "send_sms") throw new PermanentActionError("Wrong action");
    const { entityType, entityId } = ctx.event;
    let to: string | null = null;
    let target: { customerId?: string; leadId?: string; branchId?: string | null; name?: string } = {};
    if (entityType === "Lead") {
      const l = await tx.lead.findFirst({ where: { id: entityId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, phone: true, branchId: true, firstName: true, lastName: true } });
      if (!l) throw new PermanentActionError("The lead no longer exists.");
      to = normalizeMsisdn(l.phone);
      target = { leadId: l.id, branchId: l.branchId, name: `${l.firstName} ${l.lastName}` };
    } else {
      const customerId = entityType === "Customer" ? entityId : ctx.event.payload.refs.customerId;
      if (!customerId) return { status: "SKIPPED", output: { reason: "The record isn't linked to a customer." } };
      const c = await tx.customer.findFirst({ where: { id: customerId, organizationId: ctx.organizationId, deletedAt: null }, select: { id: true, primaryPhone: true, branchId: true } });
      if (!c) throw new PermanentActionError("The customer no longer exists.");
      to = normalizeMsisdn(c.primaryPhone);
      target = { customerId: c.id, branchId: c.branchId };
    }
    if (!to) return { status: "SKIPPED", output: { reason: "No valid mobile number on the record." } };
    if (await isOptedOut(tx, ctx.organizationId, "SMS", to)) return { status: "SKIPPED", output: { reason: "The customer has opted out of SMS." } };
    const { message } = await queueMessage(tx, {
      organizationId: ctx.organizationId,
      channel: "SMS",
      to,
      body: renderTemplate(action.body, ctx.event.payload),
      customerId: target.customerId,
      leadId: target.leadId,
      branchId: target.branchId,
      displayName: target.name,
      metadata: { system: "workflow", workflowId: ctx.workflow.id, executionId: ctx.execution.id },
    });
    await auditEffect(tx, ctx, "sms_queued", { messageId: message.id });
    return { status: "SUCCEEDED", output: { messageId: message.id } };
  },
};

// ---------------------------------------------------------------------------
// Stage 1: events → runs
// ---------------------------------------------------------------------------

const EVENT_LEASE_MS = 60_000;
const EVENT_MAX_ATTEMPTS = 5;
export const runBackoffMs = (attempt: number) => Math.min(60_000 * 2 ** (attempt - 1), 30 * 60_000);
const orgFilter = (organizationId?: string) => (organizationId ? Prisma.sql`AND "organizationId" = ${organizationId}::uuid` : Prisma.empty);

export async function claimEvents(db: Db, now = new Date(), limit = 20, organizationId?: string) {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE "crm"."BusinessEvent" SET "nextAttemptAt" = ${new Date(now.getTime() + EVENT_LEASE_MS)}
    WHERE id IN (
      SELECT id FROM "crm"."BusinessEvent"
      WHERE status = 'PENDING' AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${now}) ${orgFilter(organizationId)}
      ORDER BY "createdAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id`);
  return rows.map((r) => r.id);
}

/** Creates the runs for one event (idempotent) and marks it PROCESSED. */
export async function processEvent(db: Db, eventId: string, now = new Date()) {
  try {
    return await atomically(db, async (tx) => {
      const e = await tx.businessEvent.findUniqueOrThrow({ where: { id: eventId } });
      if (e.status !== "PENDING") return 0;
      const workflows = await tx.workflowDefinition.findMany({ where: { organizationId: e.organizationId, triggerEvent: e.type, status: "ACTIVE" }, select: { id: true, actions: true } });
      const payload = e.payload as unknown as EventPayload;
      const rows = workflows.map((w) => ({ id: randomUUID(), workflowId: w.id, actions: w.actions as unknown as WorkflowAction[] }));
      if (rows.length) {
        await tx.workflowExecution.createMany({
          data: rows.map((r) => ({
            id: r.id,
            organizationId: e.organizationId,
            workflowId: r.workflowId,
            eventId: e.id,
            status: "PENDING" as const,
            triggerReference: `${(WORKFLOW_TRIGGERS as Record<string, TriggerDefinition>)[e.type]?.record ?? e.entityType} ${payload.reference}`,
            input: e.payload as Prisma.InputJsonValue,
            nextAttemptAt: now,
          })),
          skipDuplicates: true,
        });
        const inserted = new Set((await tx.workflowExecution.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true } })).map((x) => x.id));
        const steps = rows.filter((r) => inserted.has(r.id)).flatMap((r) => r.actions.map((a, position) => ({ executionId: r.id, position, type: a.type })));
        if (steps.length) await tx.workflowStep.createMany({ data: steps, skipDuplicates: true });
      }
      await tx.businessEvent.update({ where: { id: e.id }, data: { status: "PROCESSED", processedAt: now, attempts: { increment: 1 }, error: null, nextAttemptAt: null } });
      return rows.length;
    });
  } catch (err) {
    const e = await db.businessEvent.findUnique({ where: { id: eventId }, select: { attempts: true } });
    const attempts = (e?.attempts ?? 0) + 1;
    const failed = attempts >= EVENT_MAX_ATTEMPTS;
    await db.businessEvent.update({
      where: { id: eventId },
      data: { attempts, error: (err as Error).message.slice(0, 500), status: failed ? "FAILED" : "PENDING", nextAttemptAt: failed ? null : new Date(now.getTime() + runBackoffMs(attempts)) },
    });
    return -1;
  }
}

// ---------------------------------------------------------------------------
// Stage 2: runs → steps
// ---------------------------------------------------------------------------

export const RUN_LEASE_MS = 2 * 60_000;

export async function claimRuns(db: Db, now = new Date(), limit = 10, organizationId?: string) {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE "crm"."WorkflowExecution"
    SET status = 'RUNNING', "nextAttemptAt" = ${new Date(now.getTime() + RUN_LEASE_MS)}, "updatedAt" = ${now},
        "startedAt" = COALESCE("startedAt", ${now})
    WHERE id IN (
      SELECT id FROM "crm"."WorkflowExecution"
      WHERE ((status = 'PENDING' AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= ${now}))
          OR (status = 'RUNNING' AND "nextAttemptAt" <= ${now})) ${orgFilter(organizationId)}
      ORDER BY "createdAt" LIMIT ${limit} FOR UPDATE SKIP LOCKED)
    RETURNING id`);
  return rows.map((r) => r.id);
}

export interface RunDeps {
  now?: Date;
  /** One pass, no automatic retry afterwards (manual retry from the admin screen). */
  manual?: boolean;
  handlers?: Record<string, ActionHandler>;
}

export type RunOutcome = "SUCCEEDED" | "SKIPPED" | "FAILED" | "CANCELLED" | "RETRY" | null;

/** Runs a claimed (RUNNING) execution from its first unfinished step. */
export async function runExecution(db: Db, executionId: string, deps: RunDeps = {}): Promise<RunOutcome> {
  const now = deps.now ?? new Date();
  const handlers = deps.handlers ?? ACTION_HANDLERS;
  const run = await db.workflowExecution.findUnique({
    where: { id: executionId },
    include: { workflow: true, event: true, steps: { orderBy: { position: "asc" } } },
  });
  if (!run || run.status !== "RUNNING" || !run.event) return null;
  const pass = run.attempts + 1;
  const finish = (status: "SUCCEEDED" | "SKIPPED" | "FAILED" | "CANCELLED", data: Prisma.WorkflowExecutionUpdateInput = {}) =>
    db.workflowExecution.update({ where: { id: run.id }, data: { status, attempts: pass, finishedAt: now, nextAttemptAt: null, ...data } });

  if (run.workflow.status !== "ACTIVE" && !deps.manual) {
    await finish("CANCELLED", { error: `The workflow was ${run.workflow.status.toLowerCase()} before this run finished.` });
    return "CANCELLED";
  }

  const payload = run.event.payload as unknown as EventPayload;
  let output = (run.output ?? {}) as { conditions?: ReturnType<typeof evaluateConditions> };
  if (!output.conditions) {
    output = { conditions: evaluateConditions(run.workflow.conditions as unknown as WorkflowCondition[], payload.fields) };
    await db.workflowExecution.update({ where: { id: run.id }, data: { output: output as unknown as Prisma.InputJsonValue } });
  }
  if (!output.conditions!.matched) {
    await finish("SKIPPED");
    return "SKIPPED";
  }

  const actions = run.workflow.actions as unknown as WorkflowAction[];
  const ctx: Omit<ActionContext, "stepKey"> = {
    organizationId: run.organizationId,
    workflow: { id: run.workflow.id, name: run.workflow.name, version: run.workflow.version, createdById: run.workflow.createdById },
    execution: { id: run.id },
    event: { type: run.event.type, entityType: run.event.entityType, entityId: run.event.entityId, payload },
  };

  for (const step of run.steps) {
    if (step.status === "SUCCEEDED" || step.status === "SKIPPED") continue;
    const action = actions[step.position];
    const attemptNumber = step.attempts + 1;
    const startedAt = new Date();
    try {
      const handler = handlers[step.type];
      if (!action || !handler) throw new PermanentActionError(`Unknown action “${step.type}”.`);
      await atomically(db, async (tx) => {
        const result = await handler(tx, action, { ...ctx, stepKey: `${run.id}:${step.position}` });
        // Same transaction as the effect: either both happen or neither does.
        const done = await tx.workflowStep.updateMany({
          where: { id: step.id, status: { in: ["PENDING", "FAILED"] } },
          data: { status: result.status, attempts: attemptNumber, output: result.output as Prisma.InputJsonValue, lastError: null, startedAt: step.startedAt ?? startedAt, finishedAt: new Date() },
        });
        if (done.count !== 1) throw new Error("Step already completed by another worker");
        await tx.workflowStepAttempt.create({ data: { stepId: step.id, attemptNumber, outcome: result.status, startedAt } });
      });
    } catch (err) {
      const message = (err instanceof Error ? err.message : "Action failed").slice(0, 500);
      const permanent = err instanceof PermanentActionError;
      const giveUp = permanent || deps.manual || attemptNumber >= WORKFLOW_MAX_ATTEMPTS;
      await db.workflowStep.update({ where: { id: step.id }, data: { status: giveUp ? "FAILED" : "PENDING", attempts: attemptNumber, lastError: message, startedAt: step.startedAt ?? startedAt } });
      await db.workflowStepAttempt.create({ data: { stepId: step.id, attemptNumber, outcome: giveUp ? "FAILED" : "ERROR", error: message, startedAt } });
      if (!giveUp) {
        await db.workflowExecution.update({ where: { id: run.id }, data: { status: "PENDING", attempts: pass, error: `Step ${step.position + 1} failed, retrying: ${message}`, nextAttemptAt: new Date(now.getTime() + runBackoffMs(attemptNumber)) } });
        return "RETRY";
      }
      await finish("FAILED", { error: `Step ${step.position + 1} (${step.type}) failed: ${message}` });
      await db.auditEvent.create({
        data: { organizationId: run.organizationId, action: "workflow.run_failed", entityType: "WorkflowExecution", entityId: run.id, severity: "WARNING", metadata: { workflowId: run.workflowId, step: step.position + 1, type: step.type, attempts: attemptNumber, error: message.slice(0, 200) } },
      });
      await notify(db, {
        organizationId: run.organizationId,
        type: "workflow.run_failed",
        userIds: [run.workflow.submittedById ?? run.workflow.createdById],
        title: `Workflow “${run.workflow.name.slice(0, 60)}” failed`,
        body: `Step ${step.position + 1} (${step.type}) failed for ${run.triggerReference ?? "a record"}: ${message}`,
        actionUrl: `/workflows/runs/${run.id}`,
        entity: { type: "WorkflowExecution", id: run.id },
        eventKey: `${run.id}:${run.manualRetries}`,
      });
      return "FAILED";
    }
  }
  await finish("SUCCEEDED", { error: null });
  return "SUCCEEDED";
}

/** One worker pass over both stages. */
export async function runWorkflowWorker(db: Db, deps: RunDeps & { organizationId?: string } = {}) {
  const now = deps.now ?? new Date();
  for (const id of await claimEvents(db, now, 20, deps.organizationId)) await processEvent(db, id, now);
  const outcomes: RunOutcome[] = [];
  for (const id of await claimRuns(db, now, 10, deps.organizationId)) {
    try {
      outcomes.push(await runExecution(db, id, deps));
    } catch (err) {
      // Database trouble: the lease runs out and the run is picked up again.
      console.error({ msg: "workflow run crashed", executionId: id, error: (err as Error).message });
    }
  }
  return outcomes;
}
