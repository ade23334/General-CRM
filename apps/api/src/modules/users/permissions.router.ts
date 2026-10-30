import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import {
  byIdSchema,
  employeeTypeInputSchema,
  employeeTypeSetActiveSchema,
  employeeTypeUpdateSchema,
  overrideSetSchema,
  PERMISSIONS,
  PERMISSION_CODES,
  permissionHoldersSchema,
  SENSITIVE_PERMISSIONS,
  setHolderPermissionSchema,
  userIdInputSchema,
  type PermissionCode,
} from "@mfcrm/contracts";
import { permissionProcedure, router } from "../../trpc/trpc.js";
import type { SessionUser } from "../../trpc/context.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation } from "../../lib/records.js";
import { found, orgScope } from "../../lib/scope.js";
import { computeEffectivePermissions, permissionSourcesInclude, type PermissionSource } from "../auth/permissions.js";
import { assertRoleManagerRemains, permissionArea, permissionRows } from "./users.service.js";

const read = permissionProcedure("users.read");
const manage = permissionProcedure("roles.manage");

const catalogue = () =>
  PERMISSION_CODES.map((code) => ({ code, description: PERMISSIONS[code], area: permissionArea(code) }));

const fullName = (u: { firstName: string; lastName: string }) => `${u.firstName.trim()} ${u.lastName.trim()}`;

function assertNotSelf(user: SessionUser, userId: string) {
  if (user.id === userId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "You can't change your own individual permissions. Ask another administrator." });
  }
}

/** Plain, serialisable source for the UI, enriched with who set an override. */
function describeSource(s: PermissionSource, grantedBy: Map<string, string>) {
  switch (s.kind) {
    case "EMPLOYEE_TYPE":
    case "GROUP":
      return { kind: s.kind, name: s.name, reason: null, expiresAt: null, grantedBy: null };
    case "GRANT":
    case "DENY":
      return { kind: s.kind, name: null, reason: s.reason, expiresAt: s.expiresAt, grantedBy: grantedBy.get(s.id) ?? null };
  }
}

const employeeTypesRouter = router({
  list: read.query(async ({ ctx }) => {
    const types = await ctx.prisma.employeeType.findMany({
      where: orgScope(ctx.user),
      include: {
        permissions: { include: { permission: { select: { code: true } } } },
        _count: { select: { users: { where: { deletedAt: null } } } },
      },
      orderBy: [{ isActive: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
    });
    return types.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      description: t.description,
      sortOrder: t.sortOrder,
      isActive: t.isActive,
      userCount: t._count.users,
      permissions: t.permissions.map((p) => p.permission.code).sort(),
    }));
  }),

  create: manage.input(employeeTypeInputSchema).mutation(async ({ ctx, input }) => {
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const type = await tx.employeeType.create({
          data: {
            organizationId: ctx.user.organizationId,
            code: input.code,
            name: input.name,
            description: input.description ?? null,
            sortOrder: input.sortOrder,
          },
        });
        const perms = await permissionRows(tx, input.permissions as PermissionCode[]);
        await tx.employeeTypePermission.createMany({ data: perms.map((p) => ({ employeeTypeId: type.id, permissionId: p.id })) });
        await audit(
          ctx,
          {
            action: "employee_type.created",
            entityType: "EmployeeType",
            entityId: type.id,
            severity: "WARNING",
            after: { code: type.code, name: type.name, permissions: [...input.permissions].sort() },
          },
          tx,
        );
        return type;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: `An employee type with code ${input.code} already exists.` });
      throw err;
    }
  }),

  update: manage.input(employeeTypeUpdateSchema).mutation(async ({ ctx, input }) => {
    const before = found(
      await ctx.prisma.employeeType.findFirst({
        where: { id: input.id, ...orgScope(ctx.user) },
        include: { permissions: { include: { permission: { select: { code: true } } } } },
      }),
      "Employee type",
    );
    try {
      return await ctx.prisma.$transaction(async (tx) => {
        const type = await tx.employeeType.update({
          where: { id: input.id },
          data: { code: input.code, name: input.name, description: input.description ?? null, sortOrder: input.sortOrder },
        });
        const perms = await permissionRows(tx, input.permissions as PermissionCode[]);
        await tx.employeeTypePermission.deleteMany({ where: { employeeTypeId: type.id, permissionId: { notIn: perms.map((p) => p.id) } } });
        await tx.employeeTypePermission.createMany({
          data: perms.map((p) => ({ employeeTypeId: type.id, permissionId: p.id })),
          skipDuplicates: true,
        });
        await assertRoleManagerRemains(tx, ctx.user.organizationId);
        await audit(
          ctx,
          {
            action: "employee_type.updated",
            entityType: "EmployeeType",
            entityId: type.id,
            severity: "WARNING",
            before: { code: before.code, name: before.name, permissions: before.permissions.map((p) => p.permission.code).sort() },
            after: { code: type.code, name: type.name, permissions: [...input.permissions].sort() },
          },
          tx,
        );
        return type;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: `An employee type with code ${input.code} already exists.` });
      throw err;
    }
  }),

  setActive: manage.input(employeeTypeSetActiveSchema).mutation(async ({ ctx, input }) => {
    const type = found(await ctx.prisma.employeeType.findFirst({ where: { id: input.id, ...orgScope(ctx.user) } }), "Employee type");
    if (!input.isActive) {
      const activeUsers = await ctx.prisma.user.count({ where: { employeeTypeId: type.id, status: "ACTIVE", deletedAt: null } });
      if (activeUsers > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `${activeUsers} active user${activeUsers === 1 ? " still has" : "s still have"} this employee type. Move them to another type first.`,
        });
      }
    }
    return ctx.prisma.$transaction(async (tx) => {
      const updated = await tx.employeeType.update({ where: { id: type.id }, data: { isActive: input.isActive } });
      if (!input.isActive) await assertRoleManagerRemains(tx, ctx.user.organizationId);
      await audit(
        ctx,
        {
          action: input.isActive ? "employee_type.activated" : "employee_type.deactivated",
          entityType: "EmployeeType",
          entityId: type.id,
          severity: "WARNING",
          before: { isActive: type.isActive },
          after: { isActive: updated.isActive },
        },
        tx,
      );
      return { id: updated.id, isActive: updated.isActive };
    });
  }),
});

const permissionsRouter = router({
  /** Catalogue plus every employee type and group with the codes each holds. */
  matrix: read.query(async ({ ctx }) => {
    const [types, groups] = await Promise.all([
      ctx.prisma.employeeType.findMany({
        where: orgScope(ctx.user),
        include: { permissions: { include: { permission: { select: { code: true } } } } },
        orderBy: [{ isActive: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
      }),
      ctx.prisma.role.findMany({
        where: orgScope(ctx.user),
        include: { permissions: { include: { permission: { select: { code: true } } } } },
        orderBy: [{ isSystem: "desc" }, { name: "asc" }],
      }),
    ]);
    return {
      permissions: catalogue(),
      employeeTypes: types.map((t) => ({
        id: t.id,
        name: t.name,
        isActive: t.isActive,
        codes: t.permissions.map((p) => p.permission.code),
      })),
      groups: groups.map((g) => ({ id: g.id, name: g.name, isSystem: g.isSystem, codes: g.permissions.map((p) => p.permission.code) })),
    };
  }),

  /** Toggles one cell of the matrix. */
  setHolderPermission: manage.input(setHolderPermissionSchema).mutation(async ({ ctx, input }) => {
    const orgId = ctx.user.organizationId;
    const holder =
      input.holderType === "GROUP"
        ? found(await ctx.prisma.role.findFirst({ where: { id: input.holderId, organizationId: orgId } }), "Group")
        : found(await ctx.prisma.employeeType.findFirst({ where: { id: input.holderId, organizationId: orgId } }), "Employee type");

    await ctx.prisma.$transaction(async (tx) => {
      const [permission] = await permissionRows(tx, [input.code as PermissionCode]);
      if (!permission) throw new TRPCError({ code: "NOT_FOUND", message: "Permission not found." });
      if (input.holderType === "GROUP") {
        if (input.granted) {
          await tx.rolePermission.createMany({ data: [{ roleId: holder.id, permissionId: permission.id }], skipDuplicates: true });
        } else {
          await tx.rolePermission.deleteMany({ where: { roleId: holder.id, permissionId: permission.id } });
        }
      } else if (input.granted) {
        await tx.employeeTypePermission.createMany({ data: [{ employeeTypeId: holder.id, permissionId: permission.id }], skipDuplicates: true });
      } else {
        await tx.employeeTypePermission.deleteMany({ where: { employeeTypeId: holder.id, permissionId: permission.id } });
      }
      if (!input.granted) await assertRoleManagerRemains(tx, orgId);

      const target = input.holderType === "GROUP" ? "group" : "type";
      const sensitive = (SENSITIVE_PERMISSIONS as readonly string[]).includes(input.code);
      await audit(
        ctx,
        {
          action: input.granted ? `permission.granted_to_${target}` : `permission.revoked_from_${target}`,
          entityType: input.holderType === "GROUP" ? "Role" : "EmployeeType",
          entityId: holder.id,
          severity: input.granted && sensitive ? "HIGH" : "WARNING",
          metadata: { code: input.code, holder: holder.name },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),

  /** Every active user who effectively holds (or is individually denied) a permission, with why. */
  holders: read.input(permissionHoldersSchema).query(async ({ ctx, input }) => {
    const now = new Date();
    const users = await ctx.prisma.user.findMany({
      where: { ...orgScope(ctx.user), status: "ACTIVE", deletedAt: null },
      include: permissionSourcesInclude(now),
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    const overrideIds = users.flatMap((u) => u.permissionOverrides.map((o) => o.id));
    const grantedBy = await overrideAuthors(ctx.prisma, overrideIds);
    return users.flatMap((u) => {
      const entry = computeEffectivePermissions(u, now).get(input.code);
      if (!entry) return [];
      return [
        {
          id: u.id,
          name: fullName(u),
          email: u.email,
          granted: entry.granted,
          sources: entry.sources.map((s) => describeSource(s, grantedBy)),
        },
      ];
    });
  }),
});

/** Map of override id -> name of the admin who set it. */
async function overrideAuthors(db: Prisma.TransactionClient, overrideIds: string[]) {
  if (!overrideIds.length) return new Map<string, string>();
  const rows = await db.userPermissionOverride.findMany({
    where: { id: { in: overrideIds } },
    select: { id: true, grantedBy: { select: { firstName: true, lastName: true } } },
  });
  return new Map(rows.map((r) => [r.id, fullName(r.grantedBy)]));
}

const overridesRouter = router({
  list: read.input(userIdInputSchema).query(async ({ ctx, input }) => {
    found(await ctx.prisma.user.findFirst({ where: { id: input.userId, ...orgScope(ctx.user), deletedAt: null } }), "User");
    const now = new Date();
    const rows = await ctx.prisma.userPermissionOverride.findMany({
      where: { userId: input.userId, organizationId: ctx.user.organizationId },
      include: { permission: { select: { code: true } }, grantedBy: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: "desc" },
    });
    return rows.map((o) => ({
      id: o.id,
      code: o.permission.code,
      description: PERMISSIONS[o.permission.code as PermissionCode] ?? o.permission.code,
      effect: o.effect,
      reason: o.reason,
      expiresAt: o.expiresAt,
      expired: !!o.expiresAt && o.expiresAt <= now,
      grantedBy: fullName(o.grantedBy),
      createdAt: o.createdAt,
    }));
  }),

  set: manage.input(overrideSetSchema).mutation(async ({ ctx, input }) => {
    assertNotSelf(ctx.user, input.userId);
    const orgId = ctx.user.organizationId;
    found(await ctx.prisma.user.findFirst({ where: { id: input.userId, organizationId: orgId, deletedAt: null } }), "User");

    return ctx.prisma.$transaction(async (tx) => {
      const [permission] = await permissionRows(tx, [input.code as PermissionCode]);
      if (!permission) throw new TRPCError({ code: "NOT_FOUND", message: "Permission not found." });
      const before = await tx.userPermissionOverride.findUnique({
        where: { userId_permissionId: { userId: input.userId, permissionId: permission.id } },
      });
      const data = {
        effect: input.effect,
        reason: input.reason,
        expiresAt: input.expiresAt ?? null,
        grantedById: ctx.user.id,
      };
      const override = await tx.userPermissionOverride.upsert({
        where: { userId_permissionId: { userId: input.userId, permissionId: permission.id } },
        update: data,
        create: { organizationId: orgId, userId: input.userId, permissionId: permission.id, ...data },
      });
      // A DENY (or replacing a GRANT) can remove someone's ability to manage permissions.
      await assertRoleManagerRemains(tx, orgId);

      const sensitive = (SENSITIVE_PERMISSIONS as readonly string[]).includes(input.code);
      await audit(
        ctx,
        {
          action: "permission.override_set",
          entityType: "User",
          entityId: input.userId,
          severity: input.effect === "GRANT" ? (sensitive ? "HIGH" : "WARNING") : "WARNING",
          before: before ? { effect: before.effect, reason: before.reason, expiresAt: before.expiresAt?.toISOString() ?? null } : undefined,
          after: { effect: override.effect, reason: override.reason, expiresAt: override.expiresAt?.toISOString() ?? null },
          metadata: { code: input.code },
        },
        tx,
      );
      return { id: override.id };
    });
  }),

  remove: manage.input(byIdSchema).mutation(async ({ ctx, input }) => {
    const orgId = ctx.user.organizationId;
    const override = found(
      await ctx.prisma.userPermissionOverride.findFirst({
        where: { id: input.id, organizationId: orgId },
        include: { permission: { select: { code: true } } },
      }),
      "Exception",
    );
    assertNotSelf(ctx.user, override.userId);
    await ctx.prisma.$transaction(async (tx) => {
      await tx.userPermissionOverride.delete({ where: { id: override.id } });
      // Removing a GRANT can take away someone's ability to manage permissions.
      if (override.effect === "GRANT") await assertRoleManagerRemains(tx, orgId);
      await audit(
        ctx,
        {
          action: "permission.override_removed",
          entityType: "User",
          entityId: override.userId,
          severity: "WARNING",
          before: { effect: override.effect, reason: override.reason, expiresAt: override.expiresAt?.toISOString() ?? null },
          metadata: { code: override.permission.code },
        },
        tx,
      );
    });
    return { ok: true as const };
  }),
});

/** Effective permissions for one user over the whole catalogue, with the reasons behind each. */
export const effectivePermissionsProcedure = read.input(userIdInputSchema).query(async ({ ctx, input }) => {
  const now = new Date();
  const user = found(
    await ctx.prisma.user.findFirst({
      where: { id: input.userId, ...orgScope(ctx.user), deletedAt: null },
      include: permissionSourcesInclude(now),
    }),
    "User",
  );
  const effective = computeEffectivePermissions(user, now);
  const grantedBy = await overrideAuthors(ctx.prisma, user.permissionOverrides.map((o) => o.id));
  return catalogue().map((p) => {
    const entry = effective.get(p.code);
    return {
      ...p,
      granted: entry?.granted ?? false,
      sources: (entry?.sources ?? []).map((s) => describeSource(s, grantedBy)),
    };
  });
});

export { employeeTypesRouter, overridesRouter, permissionsRouter };
