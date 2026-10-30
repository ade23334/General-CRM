import type { Prisma } from "@prisma/client";
import { auditListQuerySchema, byIdSchema } from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import { page } from "../../lib/records.js";
import { found, orgScope } from "../../lib/scope.js";

const read = permissionProcedure("audit.read");

const actorSelect = { select: { id: true, firstName: true, lastName: true, email: true } } as const;
const actorName = (a: { firstName: string; lastName: string } | null) =>
  a ? `${a.firstName.trim()} ${a.lastName.trim()}` : "System";

const startOfDay = (d: string) => new Date(`${d}T00:00:00.000Z`);
const endOfDay = (d: string) => new Date(`${d}T23:59:59.999Z`);

export const auditRouter = router({
  list: read.input(auditListQuerySchema).query(async ({ ctx, input }) => {
    const where: Prisma.AuditEventWhereInput = {
      ...orgScope(ctx.user),
      action: input.action ? { startsWith: input.action } : undefined,
      entityType: input.entityType,
      entityId: input.entityId,
      actorUserId: input.actorUserId,
      severity: input.severity,
      occurredAt: input.from || input.to ? { gte: input.from ? startOfDay(input.from) : undefined, lte: input.to ? endOfDay(input.to) : undefined } : undefined,
    };
    const [rows, total] = await ctx.prisma.$transaction([
      ctx.prisma.auditEvent.findMany({
        where,
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          severity: true,
          ipAddress: true,
          occurredAt: true,
          actor: actorSelect,
        },
        orderBy: { occurredAt: "desc" },
        ...page(input),
      }),
      ctx.prisma.auditEvent.count({ where }),
    ]);
    return {
      items: rows.map(({ actor, ...e }) => ({ ...e, actor: actor ? { id: actor.id, name: actorName(actor) } : null })),
      total,
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  get: read.input(byIdSchema).query(async ({ ctx, input }) => {
    const e = found(
      await ctx.prisma.auditEvent.findFirst({ where: { id: input.id, ...orgScope(ctx.user) }, include: { actor: actorSelect } }),
      "Audit event",
    );
    return {
      id: e.id,
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      severity: e.severity,
      requestId: e.requestId,
      ipAddress: e.ipAddress,
      userAgent: e.userAgent,
      before: e.before,
      after: e.after,
      metadata: e.metadata,
      occurredAt: e.occurredAt,
      actor: e.actor ? { id: e.actor.id, name: actorName(e.actor), email: e.actor.email } : null,
    };
  }),

  /** Distinct entity types and actions recorded so far, for the filter dropdowns. */
  filterOptions: read.query(async ({ ctx }) => {
    const [entityTypes, actions] = await Promise.all([
      ctx.prisma.auditEvent.findMany({
        where: orgScope(ctx.user),
        distinct: ["entityType"],
        select: { entityType: true },
        orderBy: { entityType: "asc" },
      }),
      ctx.prisma.auditEvent.findMany({
        where: orgScope(ctx.user),
        distinct: ["action"],
        select: { action: true },
        orderBy: { action: "asc" },
      }),
    ]);
    return { entityTypes: entityTypes.map((e) => e.entityType), actions: actions.map((a) => a.action) };
  }),
});
