/**
 * Workflows: permission boundaries, maker-checker approval, duplicate events, retries, failed actions,
 * pausing and end-to-end tracing.
 *
 * Like notifications.test.ts, every test runs inside a rolled-back transaction with a throwaway
 * organization, so nothing is left in the database. Run: npm test -w @mfcrm/api
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import type { Prisma } from "@prisma/client";
import { WORKFLOW_MAX_ATTEMPTS, type WorkflowDefinitionInput } from "@mfcrm/contracts";
import { prisma } from "../src/lib/prisma.js";
import { ACTION_HANDLERS, PermanentActionError, processEvent, runBackoffMs, runWorkflowWorker, type ActionHandler } from "../src/modules/workflows/engine.js";
import { publishEvent, publishLeadEvent } from "../src/modules/workflows/events.js";
import { appRouter } from "../src/trpc/router.js";

type Tx = Prisma.TransactionClient;
class Rollback extends Error {}

async function inRollback(fn: (tx: Tx, f: Fixture) => Promise<void>) {
  try {
    await prisma.$transaction(
      async (tx) => {
        await fn(tx, await fixture(tx));
        throw new Rollback();
      },
      { timeout: 180_000, maxWait: 30_000 },
    );
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
}

const ROLES = {
  maker: ["workflows.read", "workflows.manage"],
  checker: ["workflows.read", "workflows.approve"],
  // Also sees leads: workflows only assign or notify about leads to people who can view leads in that branch.
  admin: ["workflows.read", "workflows.manage", "workflows.approve", "leads.read"],
  viewer: ["workflows.read"],
  outsider: [] as string[],
  officer: [] as string[],
} as const;
type Role = keyof typeof ROLES;

interface Fixture {
  orgId: string;
  branchId: string;
  users: Record<Role, string>;
  as: (role: Role) => ReturnType<typeof appRouter.createCaller>;
}

async function fixture(tx: Tx): Promise<Fixture> {
  const s = randomUUID().slice(0, 8);
  const org = await tx.organization.create({ data: { name: `Test org ${s}`, code: `W${s}` } });
  const branch = await tx.branch.create({ data: { organizationId: org.id, code: "B1", name: "Test branch" } });
  const perms = await tx.permission.findMany({ select: { id: true, code: true } });
  const users = {} as Record<Role, string>;
  for (const role of Object.keys(ROLES) as Role[]) {
    // Real employee types, so server-side permission lookups (e.g. who can approve) see the same grants.
    const type = await tx.employeeType.create({
      data: { organizationId: org.id, code: role.toUpperCase(), name: role, permissions: { create: perms.filter((p) => (ROLES[role] as readonly string[]).includes(p.code)).map((p) => ({ permissionId: p.id })) } },
    });
    const u = await tx.user.create({
      data: { organizationId: org.id, branchId: branch.id, employeeTypeId: type.id, email: `${role}.${s}@example.test`, normalizedEmail: `${role}.${s}@example.test`, firstName: role, lastName: "Test", status: "ACTIVE" },
    });
    users[role] = u.id;
  }
  const as = (role: Role) =>
    appRouter.createCaller({
      prisma: tx as never,
      req: { ip: "127.0.0.1", get: () => "test" } as never,
      res: {} as never,
      correlationId: "test",
      user: {
        id: users[role], organizationId: org.id, email: `${role}@example.test`, firstName: role, lastName: "Test",
        employeeTypeCode: role.toUpperCase(), employeeTypeName: role, primaryBranchId: branch.id, primaryBranchName: "Test branch",
        branchIds: [branch.id], permissions: [...ROLES[role], "data.all_branches"],
      },
    });
  return { orgId: org.id, branchId: branch.id, users, as };
}

const bigLeadRule = (f: Fixture, over: Partial<WorkflowDefinitionInput> = {}): WorkflowDefinitionInput => ({
  name: "Big loans go to the manager",
  trigger: "lead.created",
  conditions: [{ field: "estimatedAmount", op: "gte", value: 50000 }],
  actions: [
    { type: "create_task", assignTo: "record_owner", title: "Call {{reference}} today", dueInHours: 4, priority: "HIGH" },
    { type: "notify_users", recipients: "specific_users", userIds: [f.users.admin], title: "Big lead {{reference}}", body: "Amount {{estimatedAmount}} from {{source}}" },
  ],
  ...over,
});

/** Creates, submits (as maker) and approves (as checker) a workflow; returns its id. */
async function liveWorkflow(f: Fixture, def: WorkflowDefinitionInput) {
  const { id } = await f.as("maker").workflows.create(def);
  await f.as("maker").workflows.submit({ id });
  await f.as("checker").workflows.approve({ id });
  return id;
}

async function makeLead(tx: Tx, f: Fixture, amount: number) {
  return tx.lead.create({
    data: {
      organizationId: f.orgId, branchId: f.branchId, createdById: f.users.officer, ownerId: f.users.officer,
      reference: `LD-T-${randomUUID().slice(0, 6)}`, firstName: "Test", lastName: "Lead", phone: "+260971000111", normalizedPhone: "260971000111", estimatedAmount: amount,
    },
  });
}

/** Runs worker passes, moving the clock past any backoff each time. */
async function drain(tx: Tx, f: Fixture, handlers?: Record<string, ActionHandler>, passes = 6) {
  let now = new Date();
  for (let i = 0; i < passes; i++) {
    await runWorkflowWorker(tx, { organizationId: f.orgId, now, handlers });
    now = new Date(now.getTime() + runBackoffMs(WORKFLOW_MAX_ATTEMPTS) + 1000);
  }
}

describe("permission boundaries", () => {
  it("users without the right permission can't read, change or approve workflows", async () => {
    await inRollback(async (_tx, f) => {
      await assert.rejects(f.as("outsider").workflows.list({ page: 1, pageSize: 25 }), { code: "FORBIDDEN" });
      await assert.rejects(f.as("viewer").workflows.create(bigLeadRule(f)), { code: "FORBIDDEN" });
      const { id } = await f.as("maker").workflows.create(bigLeadRule(f));
      await assert.rejects(f.as("checker").workflows.update({ id, ...bigLeadRule(f) }), { code: "FORBIDDEN" }, "checkers can't edit");
      await f.as("maker").workflows.submit({ id });
      await assert.rejects(f.as("maker").workflows.approve({ id }), { code: "FORBIDDEN" }, "makers can't approve");
      await assert.rejects(f.as("viewer").workflows.approve({ id }), { code: "FORBIDDEN" });
      await assert.rejects(f.as("viewer").workflows.pause({ id, reason: "test" }), { code: "FORBIDDEN" });
    });
  });

  it("someone who edited or submitted a version can't approve or reject it, even with approve rights", async () => {
    await inRollback(async (_tx, f) => {
      const { id } = await f.as("maker").workflows.create(bigLeadRule(f));
      await f.as("admin").workflows.update({ id, ...bigLeadRule(f, { name: "Edited by admin" }) });
      await f.as("maker").workflows.submit({ id });
      await assert.rejects(f.as("admin").workflows.approve({ id }), { code: "FORBIDDEN" });
      await assert.rejects(f.as("admin").workflows.reject({ id, reason: "nope" }), { code: "FORBIDDEN" });
      const detail = await f.as("admin").workflows.get({ id });
      assert.equal(detail.allowed.decide, false);
      await f.as("checker").workflows.approve({ id });
      assert.equal((await f.as("viewer").workflows.get({ id })).workflow.status, "ACTIVE");
    });
  });

  it("can't see or act on another organization's workflows", async () => {
    await inRollback(async (tx, f) => {
      const other = await fixture(tx);
      const { id } = await other.as("maker").workflows.create(bigLeadRule(other));
      await assert.rejects(f.as("admin").workflows.get({ id }), { code: "NOT_FOUND" });
      await assert.rejects(f.as("admin").workflows.submit({ id }), { code: "NOT_FOUND" });
    });
  });

  it("rejects rules that don't fit their trigger", async () => {
    await inRollback(async (_tx, f) => {
      await assert.rejects(f.as("maker").workflows.create(bigLeadRule(f, { conditions: [{ field: "priority", op: "eq", value: "HIGH" }] })), { code: "BAD_REQUEST" });
      await assert.rejects(f.as("maker").workflows.create(bigLeadRule(f, { trigger: "document.rejected", actions: [{ type: "assign_owner", userId: f.users.officer }] })), { code: "BAD_REQUEST" });
    });
  });
});

describe("approval paths", () => {
  it("reject sends it back to draft with the reason; resubmit and approve makes it live; all audited", async () => {
    await inRollback(async (tx, f) => {
      const { id } = await f.as("maker").workflows.create(bigLeadRule(f));
      await f.as("maker").workflows.submit({ id });
      assert.equal(await tx.notification.count({ where: { userId: f.users.checker, type: "workflow.approval_requested" } }), 1, "approver told");
      await f.as("checker").workflows.reject({ id, reason: "Use a lower amount" });
      let w = (await f.as("viewer").workflows.get({ id })).workflow;
      assert.equal(w.status, "DRAFT");
      assert.equal(w.rejectionReason, "Use a lower amount");
      await f.as("maker").workflows.update({ id, ...bigLeadRule(f, { conditions: [{ field: "estimatedAmount", op: "gte", value: 40000 }] }) });
      await f.as("maker").workflows.submit({ id });
      await f.as("checker").workflows.approve({ id });
      w = (await f.as("viewer").workflows.get({ id })).workflow;
      assert.equal(w.status, "ACTIVE");
      assert.equal(w.approvedBy, "checker Test");
      const actions = (await tx.auditEvent.findMany({ where: { organizationId: f.orgId, entityType: "WorkflowDefinition", entityId: id }, orderBy: { occurredAt: "asc" } })).map((a) => a.action);
      assert.deepEqual(actions, ["workflow.created", "workflow.submitted", "workflow.rejected", "workflow.updated", "workflow.submitted", "workflow.approved"]);
      assert.equal(await tx.notification.count({ where: { userId: f.users.maker, type: "workflow.decided" } }), 2, "maker told both times");
    });
  });

  it("a new version waits for approval while the old one keeps running, then replaces it", async () => {
    await inRollback(async (_tx, f) => {
      const v1 = await liveWorkflow(f, bigLeadRule(f));
      const { id: v2 } = await f.as("maker").workflows.newVersion({ id: v1 });
      await assert.rejects(f.as("maker").workflows.newVersion({ id: v1 }), { code: "BAD_REQUEST" }, "one open draft at a time");
      await assert.rejects(f.as("maker").workflows.update({ id: v1, ...bigLeadRule(f) }), { code: "BAD_REQUEST" }, "live versions are frozen");
      await f.as("maker").workflows.submit({ id: v2 });
      assert.equal((await f.as("viewer").workflows.get({ id: v1 })).workflow.status, "ACTIVE", "v1 still live while v2 waits");
      await f.as("checker").workflows.approve({ id: v2 });
      assert.equal((await f.as("viewer").workflows.get({ id: v1 })).workflow.status, "ARCHIVED");
      const d = await f.as("viewer").workflows.get({ id: v2 });
      assert.equal(d.workflow.status, "ACTIVE");
      assert.equal(d.workflow.version, 2);
    });
  });
});

describe("events and runs", () => {
  it("runs end to end and can be traced from the event to every step", async () => {
    await inRollback(async (tx, f) => {
      const wf = await liveWorkflow(f, bigLeadRule(f));
      const big = await makeLead(tx, f, 60000);
      const small = await makeLead(tx, f, 1000);
      await publishLeadEvent(tx, "lead.created", big.id, `audit-${big.id}`, f.users.officer);
      await publishLeadEvent(tx, "lead.created", small.id, `audit-${small.id}`, f.users.officer);
      await drain(tx, f);

      const runs = await f.as("viewer").workflows.runs({ workflowId: wf, page: 1, pageSize: 25 });
      assert.equal(runs.total, 2);
      const bigRun = runs.items.find((r) => r.triggerReference?.endsWith(big.reference))!;
      const smallRun = runs.items.find((r) => r.triggerReference?.endsWith(small.reference))!;
      assert.equal(bigRun.status, "SUCCEEDED");
      assert.equal(smallRun.status, "SKIPPED");

      const trace = await f.as("viewer").workflows.run({ id: bigRun.id });
      assert.equal(trace.event?.type, "lead.created");
      assert.equal(trace.event?.entityId, big.id);
      assert.equal(trace.run.conditions?.matched, true);
      assert.deepEqual(trace.steps.map((s) => [s.type, s.status, s.attempts]), [["create_task", "SUCCEEDED", 1], ["notify_users", "SUCCEEDED", 1]]);
      const task = await tx.task.findUniqueOrThrow({ where: { id: String(trace.steps[0]!.output!.taskId) } });
      assert.equal(task.leadId, big.id);
      assert.equal(task.assignedToId, f.users.officer);
      assert.equal(task.title, `Call ${big.reference} today`);
      assert.equal((await tx.notification.findFirstOrThrow({ where: { userId: f.users.admin, type: "workflow.alert" } })).body, "Amount 60000 from ");

      const skipped = await f.as("viewer").workflows.run({ id: smallRun.id });
      assert.deepEqual(skipped.run.conditions?.results.map((r) => [r.actual, r.matched]), [[1000, false]]);
      assert.equal(skipped.steps.every((s) => s.status === "PENDING" && s.attempts === 0), true, "no action ran");
    });
  });

  it("duplicate events and repeated processing never run a workflow twice", async () => {
    await inRollback(async (tx, f) => {
      await liveWorkflow(f, bigLeadRule(f));
      const lead = await makeLead(tx, f, 90000);
      const first = await publishLeadEvent(tx, "lead.created", lead.id, "same-audit-id", null);
      const again = await publishLeadEvent(tx, "lead.created", lead.id, "same-audit-id", null);
      assert.deepEqual([first.published, again.published], [true, false]);
      const event = await tx.businessEvent.findFirstOrThrow({ where: { organizationId: f.orgId } });
      await processEvent(tx, event.id);
      await processEvent(tx, event.id);
      await tx.businessEvent.update({ where: { id: event.id }, data: { status: "PENDING", nextAttemptAt: new Date(0) } }); // even if re-queued
      await drain(tx, f);
      assert.equal(await tx.workflowExecution.count({ where: { organizationId: f.orgId } }), 1);
      assert.equal(await tx.task.count({ where: { leadId: lead.id } }), 1);
    });
  });

  it("a paused workflow starts no new runs and cancels waiting ones", async () => {
    await inRollback(async (tx, f) => {
      const wf = await liveWorkflow(f, bigLeadRule(f));
      const a = await makeLead(tx, f, 70000);
      await publishLeadEvent(tx, "lead.created", a.id, "a", null);
      await processEvent(tx, (await tx.businessEvent.findFirstOrThrow({ where: { entityId: a.id } })).id); // run created, not yet run
      await f.as("maker").workflows.pause({ id: wf, reason: "Checking something" });
      const b = await makeLead(tx, f, 70000);
      await publishLeadEvent(tx, "lead.created", b.id, "b", null);
      await drain(tx, f);
      const runs = await tx.workflowExecution.findMany({ where: { organizationId: f.orgId } });
      assert.equal(runs.length, 1, "no run for the event after pausing");
      assert.equal(runs[0]!.status, "CANCELLED");
      assert.equal(await tx.task.count({ where: { organizationId: f.orgId } }), 0);
    });
  });
});

describe("retries and failures", () => {
  it("retries a failing step with backoff without repeating finished steps", async () => {
    await inRollback(async (tx, f) => {
      await liveWorkflow(f, bigLeadRule(f));
      const lead = await makeLead(tx, f, 80000);
      await publishLeadEvent(tx, "lead.created", lead.id, "x", null);
      let calls = 0;
      const flaky: ActionHandler = async (t, action, ctx) => {
        calls++;
        if (calls <= 2) throw new Error("Temporary outage");
        return ACTION_HANDLERS.notify_users!(t, action, ctx);
      };
      // First pass: task created, notify fails. Not due again until the backoff has passed.
      const now = new Date();
      await runWorkflowWorker(tx, { organizationId: f.orgId, now, handlers: { ...ACTION_HANDLERS, notify_users: flaky } });
      await runWorkflowWorker(tx, { organizationId: f.orgId, now: new Date(now.getTime() + 1000), handlers: { ...ACTION_HANDLERS, notify_users: flaky } });
      assert.equal(calls, 1, "backoff respected");
      await drain(tx, f, { ...ACTION_HANDLERS, notify_users: flaky });

      const run = await tx.workflowExecution.findFirstOrThrow({ where: { organizationId: f.orgId }, include: { steps: { orderBy: { position: "asc" }, include: { attemptLog: { orderBy: { attemptNumber: "asc" } } } } } });
      assert.equal(run.status, "SUCCEEDED");
      assert.equal(await tx.task.count({ where: { leadId: lead.id } }), 1, "the task step ran once");
      assert.equal(run.steps[0]!.attempts, 1);
      assert.deepEqual(run.steps[1]!.attemptLog.map((a) => a.outcome), ["ERROR", "ERROR", "SUCCEEDED"]);
    });
  });

  it("a step that fails part-way leaves nothing behind (its writes roll back)", async () => {
    await inRollback(async (tx, f) => {
      await liveWorkflow(f, bigLeadRule(f, { actions: [{ type: "create_task", assignTo: "record_owner", title: "T", dueInHours: 1, priority: "NORMAL" }] }));
      const lead = await makeLead(tx, f, 80000);
      await publishLeadEvent(tx, "lead.created", lead.id, "x", null);
      const halfway: ActionHandler = async (t, action, ctx) => {
        await ACTION_HANDLERS.create_task!(t, action, ctx);
        throw new Error("Crashed after creating the task");
      };
      // A second ahead: the event's due time comes from the database side, whose clock can run a little
      // ahead of Node's on some machines, which made a pass started straight away skip the event.
      await runWorkflowWorker(tx, { organizationId: f.orgId, now: new Date(Date.now() + 1000), handlers: { create_task: halfway } });
      assert.equal(await tx.task.count({ where: { leadId: lead.id } }), 0);
      const step = await tx.workflowStep.findFirstOrThrow({ where: { execution: { organizationId: f.orgId } } });
      assert.equal(step.status, "PENDING");
      assert.equal(step.attempts, 1);
    });
  });

  it(`gives up after ${WORKFLOW_MAX_ATTEMPTS} attempts: run FAILED, audited, submitter notified`, async () => {
    await inRollback(async (tx, f) => {
      await liveWorkflow(f, bigLeadRule(f));
      const lead = await makeLead(tx, f, 80000);
      await publishLeadEvent(tx, "lead.created", lead.id, "x", null);
      let calls = 0;
      await drain(tx, f, { ...ACTION_HANDLERS, notify_users: async () => (calls++, Promise.reject(new Error("Still down"))) });
      assert.equal(calls, WORKFLOW_MAX_ATTEMPTS, "bounded");
      const run = await tx.workflowExecution.findFirstOrThrow({ where: { organizationId: f.orgId } });
      assert.equal(run.status, "FAILED");
      assert.match(run.error ?? "", /Step 2 \(notify_users\) failed: Still down/);
      assert.equal(await tx.auditEvent.count({ where: { organizationId: f.orgId, action: "workflow.run_failed", entityId: run.id } }), 1);
      assert.equal(await tx.notification.count({ where: { userId: f.users.maker, type: "workflow.run_failed" } }), 1);
    });
  });

  it("a permanent error fails at once; after fixing the cause, a manual retry finishes without redoing step 1", async () => {
    await inRollback(async (tx, f) => {
      await liveWorkflow(f, bigLeadRule(f, { actions: [
        { type: "create_task", assignTo: "record_owner", title: "First", dueInHours: 1, priority: "NORMAL" },
        { type: "assign_owner", userId: f.users.admin },
      ] }));
      await tx.user.update({ where: { id: f.users.admin }, data: { status: "SUSPENDED" } });
      const lead = await makeLead(tx, f, 80000);
      await publishLeadEvent(tx, "lead.created", lead.id, "x", null);
      await drain(tx, f);
      const run = await tx.workflowExecution.findFirstOrThrow({ where: { organizationId: f.orgId }, include: { steps: true } });
      assert.equal(run.status, "FAILED");
      assert.equal(run.steps.find((s) => s.position === 1)!.attempts, 1, "permanent: no automatic retries");

      await assert.rejects(f.as("viewer").workflows.retryRun({ id: run.id }), { code: "FORBIDDEN" });
      await tx.user.update({ where: { id: f.users.admin }, data: { status: "ACTIVE" } });
      const r = await f.as("maker").workflows.retryRun({ id: run.id });
      assert.equal(r.outcome, "SUCCEEDED");
      assert.equal(await tx.task.count({ where: { leadId: lead.id } }), 1, "step 1 not repeated");
      assert.equal((await tx.lead.findUniqueOrThrow({ where: { id: lead.id } })).ownerId, f.users.admin);
      assert.equal(await tx.auditEvent.count({ where: { organizationId: f.orgId, action: "workflow.run_retried" } }), 1);
    });
  });

  it("won't hand a lead to, or tell about a lead, someone who can't view leads in that branch", async () => {
    await inRollback(async (tx, f) => {
      await liveWorkflow(f, bigLeadRule(f, { actions: [
        { type: "notify_users", recipients: "specific_users", userIds: [f.users.viewer], title: "Lead {{reference}}", body: "x" },
        { type: "assign_owner", userId: f.users.viewer },
      ] }));
      const lead = await makeLead(tx, f, 80000);
      await publishLeadEvent(tx, "lead.created", lead.id, "x", null);
      await drain(tx, f);
      const run = await tx.workflowExecution.findFirstOrThrow({ where: { organizationId: f.orgId }, include: { steps: { orderBy: { position: "asc" } } } });
      assert.equal(run.steps[0]!.status, "SKIPPED", "no notification to someone without lead access");
      assert.equal(await tx.notification.count({ where: { userId: f.users.viewer, type: "workflow.alert" } }), 0);
      assert.equal(run.status, "FAILED");
      assert.match(run.error ?? "", /cannot access leads in this branch/);
      assert.equal((await tx.lead.findUniqueOrThrow({ where: { id: lead.id } })).ownerId, f.users.officer, "owner unchanged");
    });
  });

  it("PermanentActionError is not retried", async () => {
    await inRollback(async (tx, f) => {
      await liveWorkflow(f, bigLeadRule(f));
      const lead = await makeLead(tx, f, 80000);
      await publishEvent(tx, {
        organizationId: f.orgId, type: "lead.created", entityType: "Lead", entityId: lead.id, eventKey: "p",
        payload: { reference: lead.reference, fields: { estimatedAmount: 80000 }, refs: { ownerId: f.users.officer, leadId: lead.id, branchId: f.branchId } },
      });
      let calls = 0;
      await drain(tx, f, { ...ACTION_HANDLERS, create_task: async () => (calls++, Promise.reject(new PermanentActionError("Bad config"))) });
      assert.equal(calls, 1);
    });
  });
});

process.on("exit", () => void prisma.$disconnect());
