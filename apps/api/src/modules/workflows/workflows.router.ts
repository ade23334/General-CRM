import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import {
  CONDITION_OPERATORS,
  validateWorkflowDefinition,
  WORKFLOW_ACTIONS,
  WORKFLOW_TRIGGERS,
  workflowCreateSchema,
  workflowIdSchema,
  workflowListQuerySchema,
  workflowReasonSchema,
  workflowRunListQuerySchema,
  workflowUpdateSchema,
  type WorkflowDefinitionInput,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { Context } from "../../trpc/context.js";
import { audit } from "../../lib/audit.js";
import { page } from "../../lib/records.js";
import { found } from "../../lib/scope.js";
import { computeEffectivePermissions, grantedCodes, permissionSourcesInclude } from "../auth/permissions.js";
import { notify } from "../notifications/notifications.service.js";
import { atomically, runExecution } from "./engine.js";
import "./worker.js"; // registers the background worker

const read = permissionProcedure("workflows.read");
const manage = permissionProcedure("workflows.manage");
const approve = permissionProcedure("workflows.approve");
type AuthedCtx = Context & { user: NonNullable<Context["user"]> };

const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};
const forbidden = (message: string): never => {
  throw new TRPCError({ code: "FORBIDDEN", message });
};
const person = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName.trim()} ${u.lastName.trim()}` : null);

function checkDefinition(input: WorkflowDefinitionInput) {
  const problems = validateWorkflowDefinition(input);
  if (problems.length) bad(problems[0]!);
}

/** Users named in actions must be active members of the organization. */
async function checkUsers(ctx: AuthedCtx, input: WorkflowDefinitionInput) {
  const ids = new Set<string>();
  for (const a of input.actions) {
    if (a.type === "notify_users") a.userIds.forEach((id) => ids.add(id));
    if ((a.type === "create_task" || a.type === "assign_owner") && a.userId) ids.add(a.userId);
  }
  if (!ids.size) return;
  const n = await ctx.prisma.user.count({ where: { id: { in: [...ids] }, organizationId: ctx.user.organizationId, status: "ACTIVE", deletedAt: null } });
  if (n !== ids.size) bad("Every person chosen in the actions must be an active user.");
}

async function findVersion(ctx: AuthedCtx, id: string) {
  return found(await ctx.prisma.workflowDefinition.findFirst({ where: { id, organizationId: ctx.user.organizationId } }), "Workflow");
}

const content = (w: { name: string; description: string | null; triggerEvent: string; conditions: unknown; actions: unknown }) => ({
  name: w.name,
  description: w.description,
  trigger: w.triggerEvent,
  conditions: w.conditions,
  actions: w.actions,
});

/** Active users who hold workflows.approve and didn't edit or submit this version. */
async function approversFor(ctx: AuthedCtx, excluded: string[]) {
  const users = await ctx.prisma.user.findMany({
    where: { organizationId: ctx.user.organizationId, status: "ACTIVE", deletedAt: null, id: { notIn: excluded } },
    include: permissionSourcesInclude(),
  });
  return users.filter((u) => grantedCodes(computeEffectivePermissions(u)).includes("workflows.approve")).map((u) => u.id);
}

/** Maker-checker: whoever created, edited or submitted a version can't decide on it. */
function assertChecker(ctx: AuthedCtx, w: { editorIds: string[]; submittedById: string | null; createdById: string }) {
  if (w.editorIds.includes(ctx.user.id) || w.submittedById === ctx.user.id || w.createdById === ctx.user.id) {
    forbidden("You worked on this version, so someone else must approve or reject it.");
  }
}

export const workflowsRouter = router({
  /** Catalogues the editor needs, plus people to pick from. */
  options: read.query(async ({ ctx }) => {
    const users = await ctx.prisma.user.findMany({
      where: { organizationId: ctx.user.organizationId, status: "ACTIVE", deletedAt: null },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    return {
      triggers: WORKFLOW_TRIGGERS,
      actions: WORKFLOW_ACTIONS,
      operators: CONDITION_OPERATORS,
      users: users.map((u) => ({ id: u.id, name: person(u)! })),
    };
  }),

  /** One row per workflow (family): its newest version, and the version that is live, if any. */
  list: read.input(workflowListQuerySchema).query(async ({ ctx, input }) => {
    const versions = await ctx.prisma.workflowDefinition.findMany({
      where: { organizationId: ctx.user.organizationId, ...(input.search ? { name: { contains: input.search, mode: "insensitive" } } : {}) },
      orderBy: [{ familyId: "asc" }, { version: "desc" }],
      select: { id: true, familyId: true, name: true, triggerEvent: true, status: true, version: true, updatedAt: true },
    });
    const families = new Map<string, typeof versions>();
    for (const v of versions) families.set(v.familyId ?? v.id, [...(families.get(v.familyId ?? v.id) ?? []), v]);
    const since = new Date(Date.now() - 7 * 86_400_000);
    const stats = await ctx.prisma.workflowExecution.groupBy({
      by: ["workflowId", "status"],
      where: { organizationId: ctx.user.organizationId, createdAt: { gte: since } },
      _count: true,
    });
    const lastRuns = await ctx.prisma.workflowExecution.groupBy({ by: ["workflowId"], where: { organizationId: ctx.user.organizationId }, _max: { createdAt: true } });
    let rows = [...families.values()].map((vs) => {
      const latest = vs[0]!;
      const live = vs.find((v) => v.status === "ACTIVE" || v.status === "PAUSED") ?? null;
      const ids = new Set(vs.map((v) => v.id));
      const count = (s: string) => stats.filter((x) => ids.has(x.workflowId) && x.status === s).reduce((n, x) => n + x._count, 0);
      const last = lastRuns.filter((x) => ids.has(x.workflowId)).map((x) => x._max.createdAt!).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      return {
        id: latest.id,
        familyId: latest.familyId ?? latest.id,
        name: latest.name,
        trigger: latest.triggerEvent,
        triggerLabel: WORKFLOW_TRIGGERS[latest.triggerEvent as keyof typeof WORKFLOW_TRIGGERS]?.label ?? latest.triggerEvent,
        latest: { id: latest.id, version: latest.version, status: latest.status },
        live: live ? { id: live.id, version: live.version, status: live.status } : null,
        runs7d: { succeeded: count("SUCCEEDED"), skipped: count("SKIPPED"), failed: count("FAILED") },
        lastRunAt: last,
        updatedAt: latest.updatedAt,
      };
    });
    if (input.status) rows = rows.filter((r) => r.latest.status === input.status || r.live?.status === input.status);
    rows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    const start = (input.page - 1) * input.pageSize;
    const pending = rows.filter((r) => r.latest.status === "PENDING_APPROVAL").length;
    return { items: rows.slice(start, start + input.pageSize), total: rows.length, pendingApproval: pending, page: input.page, pageSize: input.pageSize };
  }),

  /** One version with its family's history, what the caller may do, and recent runs. */
  get: read.input(workflowIdSchema).query(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    const familyId = w.familyId ?? w.id;
    const versions = await ctx.prisma.workflowDefinition.findMany({
      where: { organizationId: ctx.user.organizationId, OR: [{ familyId }, { id: familyId }] },
      orderBy: { version: "desc" },
      select: { id: true, version: true, status: true, createdAt: true, activatedAt: true, archivedAt: true, approvedById: true, submittedById: true },
    });
    const people = await ctx.prisma.user.findMany({
      where: { id: { in: [w.createdById, w.updatedById, w.submittedById, w.approvedById, w.rejectedById, ...versions.map((v) => v.approvedById)].filter((x): x is string => !!x) } },
      select: { id: true, firstName: true, lastName: true },
    });
    const nameOf = (id: string | null) => (id ? (person(people.find((p) => p.id === id)) ?? "Unknown user") : null);
    const history = await ctx.prisma.auditEvent.findMany({
      where: { organizationId: ctx.user.organizationId, entityType: "WorkflowDefinition", entityId: { in: versions.map((v) => v.id) } },
      orderBy: { occurredAt: "desc" },
      take: 100,
      select: { id: true, action: true, occurredAt: true, entityId: true, metadata: true, actor: { select: { firstName: true, lastName: true } } },
    });
    const can = (p: string) => ctx.user.permissions.includes(p);
    const worked = w.editorIds.includes(ctx.user.id) || w.submittedById === ctx.user.id || w.createdById === ctx.user.id;
    const openDraft = versions.some((v) => v.status === "DRAFT" || v.status === "PENDING_APPROVAL");
    const liveOther = versions.some((v) => v.id !== w.id && (v.status === "ACTIVE" || v.status === "PAUSED"));
    return {
      workflow: {
        id: w.id,
        familyId,
        name: w.name,
        description: w.description,
        trigger: w.triggerEvent,
        conditions: w.conditions as unknown as WorkflowDefinitionInput["conditions"],
        actions: w.actions as unknown as WorkflowDefinitionInput["actions"],
        status: w.status,
        version: w.version,
        createdBy: nameOf(w.createdById),
        updatedBy: nameOf(w.updatedById),
        submittedBy: nameOf(w.submittedById),
        submittedAt: w.submittedAt,
        approvedBy: nameOf(w.approvedById),
        approvedAt: w.approvedAt,
        rejectedBy: nameOf(w.rejectedById),
        rejectedAt: w.rejectedAt,
        rejectionReason: w.rejectionReason,
        activatedAt: w.activatedAt,
        pausedAt: w.pausedAt,
        archivedAt: w.archivedAt,
        createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      },
      versions: versions.map((v) => ({ id: v.id, version: v.version, status: v.status, createdAt: v.createdAt, activatedAt: v.activatedAt, archivedAt: v.archivedAt })),
      history: history.map((h) => ({ id: h.id, action: h.action, at: h.occurredAt, version: versions.find((v) => v.id === h.entityId)?.version ?? null, actor: person(h.actor) ?? "System", metadata: h.metadata as Record<string, unknown> | null })),
      allowed: {
        edit: can("workflows.manage") && w.status === "DRAFT",
        submit: can("workflows.manage") && w.status === "DRAFT",
        withdraw: can("workflows.manage") && w.status === "PENDING_APPROVAL",
        decide: can("workflows.approve") && w.status === "PENDING_APPROVAL" && !worked,
        decideBlockedReason: can("workflows.approve") && w.status === "PENDING_APPROVAL" && worked ? "You worked on this version, so someone else must approve it." : null,
        pause: can("workflows.manage") && w.status === "ACTIVE",
        resume: can("workflows.manage") && w.status === "PAUSED" && !liveOther,
        archive: can("workflows.manage") && w.status !== "ARCHIVED" && w.status !== "PENDING_APPROVAL",
        newVersion: can("workflows.manage") && !openDraft && (w.status === "ACTIVE" || w.status === "PAUSED" || w.status === "ARCHIVED"),
      },
    };
  }),

  create: manage.input(workflowCreateSchema).mutation(async ({ ctx, input }) => {
    checkDefinition(input);
    await checkUsers(ctx, input);
    return atomically(ctx.prisma, async (tx) => {
      const id = crypto.randomUUID();
      const w = await tx.workflowDefinition.create({
        data: {
          id,
          familyId: id,
          organizationId: ctx.user.organizationId,
          createdById: ctx.user.id,
          updatedById: ctx.user.id,
          editorIds: [ctx.user.id],
          name: input.name,
          description: input.description ?? null,
          triggerEvent: input.trigger,
          conditions: input.conditions as unknown as Prisma.InputJsonValue,
          actions: input.actions as unknown as Prisma.InputJsonValue,
        },
      });
      await audit(ctx, { action: "workflow.created", entityType: "WorkflowDefinition", entityId: w.id, after: { ...content(w), version: 1 } as Prisma.InputJsonValue }, tx);
      return { id: w.id };
    });
  }),

  /** Edits a DRAFT version. Anyone who edits joins editorIds and can no longer approve it. */
  update: manage.input(workflowUpdateSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    if (w.status !== "DRAFT") bad("Only drafts can be edited. Start a new version instead.");
    checkDefinition(input);
    await checkUsers(ctx, input);
    return atomically(ctx.prisma, async (tx) => {
      const u = await tx.workflowDefinition.update({
        where: { id: w.id },
        data: {
          name: input.name,
          description: input.description ?? null,
          triggerEvent: input.trigger,
          conditions: input.conditions as unknown as Prisma.InputJsonValue,
          actions: input.actions as unknown as Prisma.InputJsonValue,
          updatedById: ctx.user.id,
          editorIds: w.editorIds.includes(ctx.user.id) ? w.editorIds : [...w.editorIds, ctx.user.id],
        },
      });
      await audit(ctx, { action: "workflow.updated", entityType: "WorkflowDefinition", entityId: w.id, before: content(w) as Prisma.InputJsonValue, after: content(u) as Prisma.InputJsonValue }, tx);
      return { id: u.id };
    });
  }),

  /** Copies a live or archived version into a new DRAFT (version + 1). The live version keeps running. */
  newVersion: manage.input(workflowIdSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    const familyId = w.familyId ?? w.id;
    const family = await ctx.prisma.workflowDefinition.findMany({ where: { organizationId: ctx.user.organizationId, familyId }, select: { version: true, status: true } });
    if (family.some((v) => v.status === "DRAFT" || v.status === "PENDING_APPROVAL")) bad("This workflow already has a draft or a version awaiting approval.");
    const version = Math.max(...family.map((v) => v.version)) + 1;
    return atomically(ctx.prisma, async (tx) => {
      const n = await tx.workflowDefinition.create({
        data: {
          organizationId: ctx.user.organizationId,
          familyId,
          version,
          createdById: ctx.user.id,
          updatedById: ctx.user.id,
          editorIds: [ctx.user.id],
          name: w.name,
          description: w.description,
          triggerEvent: w.triggerEvent,
          conditions: w.conditions as Prisma.InputJsonValue,
          actions: w.actions as Prisma.InputJsonValue,
        },
      });
      await audit(ctx, { action: "workflow.version_created", entityType: "WorkflowDefinition", entityId: n.id, metadata: { fromVersion: w.version, version } }, tx);
      return { id: n.id };
    });
  }),

  submit: manage.input(workflowIdSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    if (w.status !== "DRAFT") bad("Only drafts can be submitted.");
    checkDefinition({ ...content(w), trigger: w.triggerEvent, description: w.description ?? undefined } as unknown as WorkflowDefinitionInput);
    const excluded = [...new Set([...w.editorIds, w.createdById, ctx.user.id])];
    const approvers = await approversFor(ctx, excluded);
    if (approvers.length === 0) bad("Nobody else can approve this workflow. Ask an administrator to give a second person the “approve workflows” permission.");
    return atomically(ctx.prisma, async (tx) => {
      const r = await tx.workflowDefinition.updateMany({ where: { id: w.id, status: "DRAFT" }, data: { status: "PENDING_APPROVAL", submittedById: ctx.user.id, submittedAt: new Date(), rejectedById: null, rejectedAt: null, rejectionReason: null } });
      if (r.count !== 1) bad("The workflow changed. Refresh and try again.");
      const event = await audit(ctx, { action: "workflow.submitted", entityType: "WorkflowDefinition", entityId: w.id, metadata: { version: w.version } }, tx);
      await notify(tx, {
        organizationId: ctx.user.organizationId,
        type: "workflow.approval_requested",
        userIds: approvers,
        actorUserId: ctx.user.id,
        title: `Workflow “${w.name.slice(0, 60)}” v${w.version} needs approval`,
        body: `Submitted by ${ctx.user.firstName} ${ctx.user.lastName}. Review what it does before approving.`,
        actionUrl: `/workflows/${w.id}`,
        entity: { type: "WorkflowDefinition", id: w.id },
        eventKey: event.id,
      });
      return { ok: true as const, approvers: approvers.length };
    });
  }),

  /** The submitter (or another manager) takes a version back to draft. */
  withdraw: manage.input(workflowIdSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    if (w.status !== "PENDING_APPROVAL") bad("Only versions awaiting approval can be withdrawn.");
    return atomically(ctx.prisma, async (tx) => {
      await tx.workflowDefinition.update({ where: { id: w.id }, data: { status: "DRAFT", submittedById: null, submittedAt: null } });
      await audit(ctx, { action: "workflow.withdrawn", entityType: "WorkflowDefinition", entityId: w.id, metadata: { version: w.version } }, tx);
      return { ok: true as const };
    });
  }),

  /** Checker approves: this version goes live and any previous live version is archived. */
  approve: approve.input(workflowIdSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    if (w.status !== "PENDING_APPROVAL") bad("Only versions awaiting approval can be approved.");
    assertChecker(ctx, w);
    const now = new Date();
    return atomically(ctx.prisma, async (tx) => {
      const r = await tx.workflowDefinition.updateMany({ where: { id: w.id, status: "PENDING_APPROVAL" }, data: { status: "ACTIVE", approvedById: ctx.user.id, approvedAt: now, activatedAt: now, pausedAt: null } });
      if (r.count !== 1) bad("Someone else has just decided on this version. Refresh to see it.");
      const replaced = await tx.workflowDefinition.findMany({ where: { familyId: w.familyId ?? w.id, id: { not: w.id }, status: { in: ["ACTIVE", "PAUSED"] } }, select: { id: true, version: true } });
      if (replaced.length) await tx.workflowDefinition.updateMany({ where: { id: { in: replaced.map((x) => x.id) } }, data: { status: "ARCHIVED", archivedAt: now } });
      const event = await audit(ctx, { action: "workflow.approved", entityType: "WorkflowDefinition", entityId: w.id, metadata: { version: w.version, replacedVersions: replaced.map((x) => x.version) } }, tx);
      await notify(tx, {
        organizationId: ctx.user.organizationId,
        type: "workflow.decided",
        userIds: [w.submittedById],
        actorUserId: ctx.user.id,
        title: `Workflow “${w.name.slice(0, 60)}” v${w.version} approved and live`,
        body: `Approved by ${ctx.user.firstName} ${ctx.user.lastName}.`,
        actionUrl: `/workflows/${w.id}`,
        entity: { type: "WorkflowDefinition", id: w.id },
        eventKey: event.id,
      });
      return { ok: true as const };
    });
  }),

  reject: approve.input(workflowReasonSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    if (w.status !== "PENDING_APPROVAL") bad("Only versions awaiting approval can be rejected.");
    assertChecker(ctx, w);
    return atomically(ctx.prisma, async (tx) => {
      const r = await tx.workflowDefinition.updateMany({ where: { id: w.id, status: "PENDING_APPROVAL" }, data: { status: "DRAFT", rejectedById: ctx.user.id, rejectedAt: new Date(), rejectionReason: input.reason } });
      if (r.count !== 1) bad("Someone else has just decided on this version. Refresh to see it.");
      const event = await audit(ctx, { action: "workflow.rejected", entityType: "WorkflowDefinition", entityId: w.id, metadata: { version: w.version, reason: input.reason } }, tx);
      await notify(tx, {
        organizationId: ctx.user.organizationId,
        type: "workflow.decided",
        userIds: [w.submittedById],
        actorUserId: ctx.user.id,
        title: `Workflow “${w.name.slice(0, 60)}” v${w.version} sent back`,
        body: `${ctx.user.firstName} ${ctx.user.lastName}: ${input.reason}`,
        actionUrl: `/workflows/${w.id}`,
        entity: { type: "WorkflowDefinition", id: w.id },
        eventKey: event.id,
      });
      return { ok: true as const };
    });
  }),

  /** Stops new runs at once (no approval needed to stop automation). Waiting runs are cancelled. */
  pause: manage.input(workflowReasonSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    if (w.status !== "ACTIVE") bad("Only an active workflow can be paused.");
    return atomically(ctx.prisma, async (tx) => {
      await tx.workflowDefinition.update({ where: { id: w.id }, data: { status: "PAUSED", pausedAt: new Date() } });
      await audit(ctx, { action: "workflow.paused", entityType: "WorkflowDefinition", entityId: w.id, severity: "WARNING", metadata: { version: w.version, reason: input.reason } }, tx);
      return { ok: true as const };
    });
  }),

  /** Restarts the same approved version (its content hasn't changed, so no new approval is needed). */
  resume: manage.input(workflowIdSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    if (w.status !== "PAUSED") bad("Only a paused workflow can be resumed.");
    const other = await ctx.prisma.workflowDefinition.count({ where: { familyId: w.familyId ?? w.id, id: { not: w.id }, status: "ACTIVE" } });
    if (other) bad("A newer version of this workflow is already active.");
    return atomically(ctx.prisma, async (tx) => {
      await tx.workflowDefinition.update({ where: { id: w.id }, data: { status: "ACTIVE", pausedAt: null } });
      await audit(ctx, { action: "workflow.resumed", entityType: "WorkflowDefinition", entityId: w.id, metadata: { version: w.version } }, tx);
      return { ok: true as const };
    });
  }),

  archive: manage.input(workflowReasonSchema).mutation(async ({ ctx, input }) => {
    const w = await findVersion(ctx, input.id);
    if (w.status === "ARCHIVED") bad("This version is already archived.");
    if (w.status === "PENDING_APPROVAL") bad("Withdraw the version from approval first.");
    return atomically(ctx.prisma, async (tx) => {
      await tx.workflowDefinition.update({ where: { id: w.id }, data: { status: "ARCHIVED", archivedAt: new Date() } });
      await audit(ctx, { action: "workflow.archived", entityType: "WorkflowDefinition", entityId: w.id, severity: w.status === "ACTIVE" ? "WARNING" : "INFO", metadata: { version: w.version, reason: input.reason, wasStatus: w.status } }, tx);
      return { ok: true as const };
    });
  }),

  // ---- Runs and events ----

  runs: read.input(workflowRunListQuerySchema).query(async ({ ctx, input }) => {
    let workflowIds: string[] | undefined;
    if (input.workflowId) {
      const w = await findVersion(ctx, input.workflowId);
      workflowIds = (await ctx.prisma.workflowDefinition.findMany({ where: { organizationId: ctx.user.organizationId, familyId: w.familyId ?? w.id }, select: { id: true } })).map((v) => v.id);
    }
    const where: Prisma.WorkflowExecutionWhereInput = {
      organizationId: ctx.user.organizationId,
      ...(workflowIds ? { workflowId: { in: workflowIds } } : {}),
      ...(input.status ? { status: input.status } : {}),
    };
    const [rows, total, counts, stuckEvents] = await Promise.all([
      ctx.prisma.workflowExecution.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: { workflow: { select: { id: true, name: true, version: true } }, event: { select: { type: true } }, steps: { select: { status: true } } },
        ...page(input),
      }),
      ctx.prisma.workflowExecution.count({ where }),
      ctx.prisma.workflowExecution.groupBy({ by: ["status"], where: { organizationId: ctx.user.organizationId, ...(workflowIds ? { workflowId: { in: workflowIds } } : {}) }, _count: true }),
      ctx.prisma.businessEvent.count({ where: { organizationId: ctx.user.organizationId, status: "FAILED" } }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        status: r.status,
        workflow: r.workflow,
        trigger: r.event?.type ?? null,
        triggerReference: r.triggerReference,
        error: r.error,
        attempts: r.attempts,
        steps: { total: r.steps.length, done: r.steps.filter((s) => s.status === "SUCCEEDED" || s.status === "SKIPPED").length },
        createdAt: r.createdAt,
        finishedAt: r.finishedAt,
        nextAttemptAt: r.status === "PENDING" ? r.nextAttemptAt : null,
      })),
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) as Partial<Record<string, number>>,
      failedEvents: stuckEvents,
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  /** Full trace of one run: the event, the condition results, every step and every attempt. */
  run: read.input(workflowIdSchema).query(async ({ ctx, input }) => {
    const r = found(
      await ctx.prisma.workflowExecution.findFirst({
        where: { id: input.id, organizationId: ctx.user.organizationId },
        include: {
          workflow: { select: { id: true, name: true, version: true, status: true, actions: true, conditions: true } },
          event: true,
          initiatedBy: { select: { firstName: true, lastName: true } },
          steps: { orderBy: { position: "asc" }, include: { attemptLog: { orderBy: { attemptNumber: "asc" } } } },
        },
      }),
      "Run",
    );
    const actor = r.event?.actorUserId ? await ctx.prisma.user.findUnique({ where: { id: r.event.actorUserId }, select: { firstName: true, lastName: true } }) : null;
    const actions = r.workflow.actions as unknown as WorkflowDefinitionInput["actions"];
    return {
      run: {
        id: r.id,
        status: r.status,
        error: r.error,
        attempts: r.attempts,
        manualRetries: r.manualRetries,
        retriedBy: person(r.initiatedBy),
        createdAt: r.createdAt,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        nextAttemptAt: r.status === "PENDING" ? r.nextAttemptAt : null,
        triggerReference: r.triggerReference,
        conditions: ((r.output ?? {}) as { conditions?: { matched: boolean; results: { field: string; op: string; value: unknown; actual: unknown; matched: boolean }[] } }).conditions ?? null,
      },
      workflow: { id: r.workflow.id, name: r.workflow.name, version: r.workflow.version, status: r.workflow.status },
      event: r.event
        ? { id: r.event.id, type: r.event.type, entityType: r.event.entityType, entityId: r.event.entityId, createdAt: r.event.createdAt, processedAt: r.event.processedAt, actor: person(actor) ?? "System", payload: r.event.payload as Record<string, unknown> }
        : null,
      steps: r.steps.map((s) => ({
        id: s.id,
        position: s.position,
        type: s.type,
        action: actions[s.position] ?? null,
        status: s.status,
        attempts: s.attempts,
        lastError: s.lastError,
        output: s.output as Record<string, unknown> | null,
        startedAt: s.startedAt,
        finishedAt: s.finishedAt,
        attemptLog: s.attemptLog.map((a) => ({ attemptNumber: a.attemptNumber, outcome: a.outcome, error: a.error, startedAt: a.startedAt, finishedAt: a.finishedAt })),
      })),
      canRetry: ctx.user.permissions.includes("workflows.manage") && (r.status === "FAILED" || r.status === "CANCELLED") && r.workflow.status === "ACTIVE",
    };
  }),

  /** Runs a failed or cancelled run again now, from its first unfinished step. Finished steps are not repeated. */
  retryRun: manage.input(workflowIdSchema).mutation(async ({ ctx, input }) => {
    const r = found(await ctx.prisma.workflowExecution.findFirst({ where: { id: input.id, organizationId: ctx.user.organizationId }, include: { workflow: { select: { status: true } } } }), "Run");
    if (r.status !== "FAILED" && r.status !== "CANCELLED") bad("Only failed or cancelled runs can be retried.");
    if (r.workflow.status !== "ACTIVE") bad("The workflow isn't active. Resume it first.");
    const claimed = await ctx.prisma.workflowExecution.updateMany({
      where: { id: r.id, status: r.status },
      data: { status: "RUNNING", nextAttemptAt: new Date(Date.now() + 120_000), finishedAt: null, initiatedById: ctx.user.id, manualRetries: { increment: 1 } },
    });
    if (claimed.count !== 1) throw new TRPCError({ code: "CONFLICT", message: "Someone else is already retrying this run." });
    await audit(ctx, { action: "workflow.run_retried", entityType: "WorkflowExecution", entityId: r.id, before: { status: r.status, error: r.error } });
    const outcome = await runExecution(ctx.prisma, r.id, { manual: true });
    return { outcome };
  }),

  /** Recent business events and how many runs each started (trace from the other end). */
  events: read.input(workflowRunListQuerySchema.pick({ page: true, pageSize: true })).query(async ({ ctx, input }) => {
    const where = { organizationId: ctx.user.organizationId };
    const [rows, total] = await Promise.all([
      ctx.prisma.businessEvent.findMany({ where, orderBy: { createdAt: "desc" }, include: { _count: { select: { executions: true } } }, ...page(input) }),
      ctx.prisma.businessEvent.count({ where }),
    ]);
    return {
      items: rows.map((e) => ({
        id: e.id,
        type: e.type,
        reference: (e.payload as { reference?: string }).reference ?? e.entityId,
        entityType: e.entityType,
        entityId: e.entityId,
        status: e.status,
        attempts: e.attempts,
        error: e.error,
        runs: e._count.executions,
        createdAt: e.createdAt,
        processedAt: e.processedAt,
      })),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),
});
