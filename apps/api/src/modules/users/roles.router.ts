import { TRPCError } from "@trpc/server";
import { roleInputSchema, roleUpdateSchema, type PermissionCode } from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation } from "../../lib/records.js";
import { found, orgScope } from "../../lib/scope.js";
import { assertRoleManagerRemains, permissionRows } from "./users.service.js";

export const rolesRouter = router({
  list: permissionProcedure("users.read").query(async ({ ctx }) => {
    const roles = await ctx.prisma.role.findMany({
      where: orgScope(ctx.user),
      include: {
        permissions: { include: { permission: { select: { code: true } } } },
        _count: { select: { users: true } },
      },
      orderBy: [{ isSystem: "desc" }, { name: "asc" }],
    });
    return roles.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.users,
      permissions: r.permissions.map((p) => p.permission.code).sort(),
    }));
  }),

  create: permissionProcedure("roles.manage")
    .input(roleInputSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        return await ctx.prisma.$transaction(async (tx) => {
          const role = await tx.role.create({
            data: { organizationId: ctx.user.organizationId, name: input.name, code: input.code, description: input.description ?? null },
          });
          const perms = await permissionRows(tx, input.permissions as PermissionCode[]);
          await tx.rolePermission.createMany({ data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })) });
          await audit(
            ctx,
            { action: "role.created", entityType: "Role", entityId: role.id, severity: "WARNING", after: { code: role.code, name: role.name, permissions: input.permissions } },
            tx,
          );
          return role;
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: `A group with code ${input.code} already exists.` });
        throw err;
      }
    }),

  update: permissionProcedure("roles.manage")
    .input(roleUpdateSchema)
    .mutation(async ({ ctx, input }) => {
      const before = found(
        await ctx.prisma.role.findFirst({
          where: { id: input.id, ...orgScope(ctx.user) },
          include: { permissions: { include: { permission: { select: { code: true } } } } },
        }),
        "Role",
      );
      if (before.isSystem && (input.code !== before.code || input.name !== before.name)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "System groups can't be renamed." });
      }
      const beforePerms = before.permissions.map((p) => p.permission.code).sort();

      try {
        return await ctx.prisma.$transaction(async (tx) => {
          const role = await tx.role.update({
            where: { id: input.id },
            data: { name: input.name, code: input.code, description: input.description ?? null },
          });
          const perms = await permissionRows(tx, input.permissions as PermissionCode[]);
          await tx.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: perms.map((p) => p.id) } } });
          await tx.rolePermission.createMany({
            data: perms.map((p) => ({ roleId: role.id, permissionId: p.id })),
            skipDuplicates: true,
          });
          await assertRoleManagerRemains(tx, ctx.user.organizationId);
          await audit(
            ctx,
            {
              action: "role.updated",
              entityType: "Role",
              entityId: role.id,
              severity: "WARNING",
              before: { code: before.code, name: before.name, permissions: beforePerms },
              after: { code: role.code, name: role.name, permissions: [...input.permissions].sort() },
            },
            tx,
          );
          return role;
        });
      } catch (err) {
        if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: `A group with code ${input.code} already exists.` });
        throw err;
      }
    }),
});
