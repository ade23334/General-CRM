import { TRPCError } from "@trpc/server";
import type { Prisma, Service } from "@prisma/client";
import { serviceInputSchema, serviceSetActiveSchema, serviceUpdateSchema } from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation, money } from "../../lib/records.js";
import { found, orgScope } from "../../lib/scope.js";

const manage = permissionProcedure("settings.manage");

const toItem = (s: Service) => ({
  id: s.id,
  category: s.category,
  code: s.code,
  name: s.name,
  description: s.description,
  currency: s.currency,
  minAmount: money(s.minAmount),
  maxAmount: money(s.maxAmount),
  minTermMonths: s.minTermMonths,
  maxTermMonths: s.maxTermMonths,
  sortOrder: s.sortOrder,
  isActive: s.isActive,
});

/** Safe audit snapshot: the catalogue holds no personal data, so the whole row is fine. */
const snapshot = (s: Service) => toItem(s) as unknown as Prisma.InputJsonValue;

function conflict(err: unknown, code: string): never {
  if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: `A service with code ${code} already exists.` });
  throw err;
}

export const servicesRouter = router({
  /** Full catalogue including inactive services, with how many leads/opportunities use each. */
  list: manage.query(async ({ ctx }) => {
    const services = await ctx.prisma.service.findMany({
      where: orgScope(ctx.user),
      include: { _count: { select: { leads: true, opportunities: true } } },
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
    });
    return services.map((s) => ({ ...toItem(s), leadCount: s._count.leads, opportunityCount: s._count.opportunities }));
  }),

  create: manage.input(serviceInputSchema).mutation(async ({ ctx, input }) => {
    const org = found(await ctx.prisma.organization.findUnique({ where: { id: ctx.user.organizationId } }), "Organization");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const service = await tx.service.create({
          data: {
            organizationId: ctx.user.organizationId,
            category: input.category,
            code: input.code,
            name: input.name,
            description: input.description ?? null,
            currency: input.currency ?? org.currency,
            minAmount: input.minAmount ?? null,
            maxAmount: input.maxAmount ?? null,
            minTermMonths: input.minTermMonths ?? null,
            maxTermMonths: input.maxTermMonths ?? null,
            sortOrder: input.sortOrder,
          },
        });
        await audit(ctx, { action: "settings.service_created", entityType: "Service", entityId: service.id, after: snapshot(service) }, tx);
        return toItem(service);
      });
    } catch (err) {
      conflict(err, input.code);
    }
  }),

  update: manage.input(serviceUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.service.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Service");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const service = await tx.service.update({
          where: { id: before.id },
          data: {
            category: input.category,
            code: input.code,
            name: input.name,
            description: input.description ?? null,
            currency: input.currency ?? before.currency,
            minAmount: input.minAmount ?? null,
            maxAmount: input.maxAmount ?? null,
            minTermMonths: input.minTermMonths ?? null,
            maxTermMonths: input.maxTermMonths ?? null,
            sortOrder: input.sortOrder,
          },
        });
        await audit(
          ctx,
          { action: "settings.service_updated", entityType: "Service", entityId: service.id, before: snapshot(before), after: snapshot(service) },
          tx,
        );
        return toItem(service);
      });
    } catch (err) {
      conflict(err, input.code);
    }
  }),

  /** Services are deactivated, never deleted: leads and opportunities keep pointing at them. */
  setActive: manage.input(serviceSetActiveSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.service.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Service");
    return ctx.prisma.$transaction(async (tx) => {
      const service = await tx.service.update({ where: { id: before.id }, data: { isActive: input.isActive } });
      await audit(
        ctx,
        {
          action: input.isActive ? "settings.service_activated" : "settings.service_deactivated",
          entityType: "Service",
          entityId: service.id,
          before: { isActive: before.isActive },
          after: { isActive: service.isActive },
        },
        tx,
      );
      return toItem(service);
    });
  }),
});
