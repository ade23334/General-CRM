import { TRPCError } from "@trpc/server";
import {
  branchInputSchema,
  branchUpdateSchema,
  departmentInputSchema,
  departmentListSchema,
  departmentUpdateSchema,
  setBranchRecordStatusSchema,
} from "@mfcrm/contracts";
import { permissionProcedure, protectedProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation } from "../../lib/records.js";
import { canSeeAllBranches, found, orgScope } from "../../lib/scope.js";

const manage = permissionProcedure("branches.manage");

function conflict(err: unknown, message: string): never {
  if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message });
  throw err;
}

const branchSnapshot = (b: { code: string; name: string; phone: string | null; email: string | null; address: string | null; timezone: string | null; status: string }) => ({
  code: b.code,
  name: b.name,
  phone: b.phone,
  email: b.email,
  address: b.address,
  timezone: b.timezone,
  status: b.status,
});

const departmentsRouter = router({
  list: manage.input(departmentListSchema).query(({ ctx, input }) =>
    ctx.prisma.department.findMany({
      where: { ...orgScope(ctx.user), ...(input.branchId ? { branchId: input.branchId } : {}) },
      include: { branch: { select: { id: true, name: true, code: true } }, _count: { select: { users: true } } },
      orderBy: [{ status: "asc" }, { name: "asc" }],
    }),
  ),

  create: manage.input(departmentInputSchema).mutation(async ({ ctx, input }) => {
    if (input.branchId) {
      found(await ctx.prisma.branch.findFirst({ where: { id: input.branchId, ...orgScope(ctx.user) } }), "Branch");
    }
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const dept = await tx.department.create({
          data: { organizationId: ctx.user.organizationId, ...input, branchId: input.branchId ?? null },
        });
        await audit(ctx, { action: "department.created", entityType: "Department", entityId: dept.id, after: { code: dept.code, name: dept.name, branchId: dept.branchId } }, tx);
        return dept;
      });
    } catch (err) {
      conflict(err, `A department with code ${input.code} already exists.`);
    }
  }),

  update: manage.input(departmentUpdateSchema).mutation(async ({ ctx, input }) => {
    const { id, ...data } = input;
    const before = found(await ctx.prisma.department.findFirst({ where: { id, ...orgScope(ctx.user) } }), "Department");
    if (data.branchId) {
      found(await ctx.prisma.branch.findFirst({ where: { id: data.branchId, ...orgScope(ctx.user) } }), "Branch");
    }
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const dept = await tx.department.update({
          where: { id },
          data: { code: data.code, name: data.name, description: data.description ?? null, branchId: data.branchId ?? null },
        });
        await audit(
          ctx,
          {
            action: "department.updated",
            entityType: "Department",
            entityId: id,
            before: { code: before.code, name: before.name, branchId: before.branchId },
            after: { code: dept.code, name: dept.name, branchId: dept.branchId },
          },
          tx,
        );
        return dept;
      });
    } catch (err) {
      conflict(err, `A department with code ${input.code} already exists.`);
    }
  }),

  setStatus: manage.input(setBranchRecordStatusSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.department.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Department");
    return ctx.prisma.$transaction(async (tx) => {
      const dept = await tx.department.update({ where: { id: input.id }, data: { status: input.status } });
      await audit(ctx, { action: "department.status_changed", entityType: "Department", entityId: dept.id, before: { status: before.status }, after: { status: dept.status } }, tx);
      return dept;
    });
  }),
});

export const branchesRouter = router({
  /** Active branches for pickers. Every signed-in user may list them. */
  options: protectedProcedure.query(({ ctx }) =>
    ctx.prisma.branch.findMany({
      where: {
        ...orgScope(ctx.user),
        status: "ACTIVE",
        ...(canSeeAllBranches(ctx.user) ? {} : { id: { in: ctx.user.branchIds } }),
      },
      select: { id: true, code: true, name: true },
      orderBy: { name: "asc" },
    }),
  ),

  list: manage.query(async ({ ctx }) => {
    const branches = await ctx.prisma.branch.findMany({
      where: orgScope(ctx.user),
      include: { _count: { select: { users: true, departments: true } } },
      orderBy: [{ status: "asc" }, { name: "asc" }],
    });
    return branches.map(({ _count, ...b }) => ({ ...b, userCount: _count.users, departmentCount: _count.departments }));
  }),

  create: manage.input(branchInputSchema).mutation(async ({ ctx, input }) => {
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const branch = await tx.branch.create({
          data: {
            organizationId: ctx.user.organizationId,
            code: input.code,
            name: input.name,
            phone: input.phone ?? null,
            email: input.email ?? null,
            address: input.address ?? null,
            timezone: input.timezone ?? null,
          },
        });
        await audit(ctx, { action: "branch.created", entityType: "Branch", entityId: branch.id, after: branchSnapshot(branch) }, tx);
        return branch;
      });
    } catch (err) {
      conflict(err, `A branch with code ${input.code} already exists.`);
    }
  }),

  update: manage.input(branchUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.branch.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Branch");
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const branch = await tx.branch.update({
          where: { id: input.id },
          data: {
            code: input.code,
            name: input.name,
            phone: input.phone ?? null,
            email: input.email ?? null,
            address: input.address ?? null,
            timezone: input.timezone ?? null,
          },
        });
        await audit(ctx, { action: "branch.updated", entityType: "Branch", entityId: branch.id, before: branchSnapshot(before), after: branchSnapshot(branch) }, tx);
        return branch;
      });
    } catch (err) {
      conflict(err, `A branch with code ${input.code} already exists.`);
    }
  }),

  setStatus: manage.input(setBranchRecordStatusSchema).mutation(async ({ ctx, input }) => {
    const before = found(await ctx.prisma.branch.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Branch");
    if (input.status !== "ACTIVE") {
      const activeLeft = await ctx.prisma.branch.count({ where: { ...orgScope(ctx.user), status: "ACTIVE", id: { not: input.id } } });
      if (activeLeft === 0) throw new TRPCError({ code: "BAD_REQUEST", message: "At least one branch must stay active." });
    }
    return ctx.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.update({ where: { id: input.id }, data: { status: input.status } });
      await audit(
        ctx,
        { action: "branch.status_changed", entityType: "Branch", entityId: branch.id, severity: "WARNING", before: { status: before.status }, after: { status: branch.status } },
        tx,
      );
      return branch;
    });
  }),

  departments: departmentsRouter,
});
