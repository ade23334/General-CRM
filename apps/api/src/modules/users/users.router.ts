import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import { byIdSchema, userCreateSchema, userListSchema, userSetStatusSchema, userUpdateSchema } from "@mfcrm/contracts";
import { permissionProcedure, protectedProcedure, router } from "../../trpc/trpc.js";
import type { SessionUser } from "../../trpc/context.js";
import { audit } from "../../lib/audit.js";
import { isUniqueViolation, normalizeEmail, page } from "../../lib/records.js";
import { found, orgScope } from "../../lib/scope.js";
import { hashPassword } from "../auth/password.js";
import { effectivePermissionsProcedure, employeeTypesRouter, overridesRouter, permissionsRouter } from "./permissions.router.js";
import { rolesRouter } from "./roles.router.js";
import {
  activeEmployeeType,
  assertOrgReferences,
  assertRoleManagerRemains,
  assertTypeWithinCaller,
  generateTemporaryPassword,
} from "./users.service.js";

const canManageRoles = (user: SessionUser) => user.permissions.includes("roles.manage");

const userInclude = {
  branch: { select: { id: true, name: true, code: true } },
  department: { select: { id: true, name: true } },
  employeeType: { select: { id: true, name: true, code: true, isActive: true } },
  roles: { include: { role: { select: { id: true, name: true, code: true } } } },
  branchAccess: { include: { branch: { select: { id: true, name: true, code: true } } } },
} satisfies Prisma.UserInclude;

type UserWithRelations = Prisma.UserGetPayload<{ include: typeof userInclude }>;

/** Public shape of a user. Never includes the password hash. */
function toUserDto(u: UserWithRelations) {
  return {
    id: u.id,
    email: u.email,
    firstName: u.firstName.trim(),
    lastName: u.lastName.trim(),
    phone: u.phone,
    status: u.status,
    mfaEnabled: u.mfaEnabled,
    lastLoginAt: u.lastLoginAt,
    passwordChangedAt: u.passwordChangedAt,
    createdAt: u.createdAt,
    branch: u.branch,
    department: u.department,
    employeeType: u.employeeType,
    roles: u.roles.map((r) => r.role),
    extraBranches: u.branchAccess.map((a) => a.branch),
  };
}

const auditSnapshot = (u: UserWithRelations) => ({
  email: u.email,
  firstName: u.firstName,
  lastName: u.lastName,
  status: u.status,
  branchId: u.branchId,
  departmentId: u.departmentId,
  employeeType: u.employeeType?.code ?? null,
  roles: u.roles.map((r) => r.role.code).sort(),
  branchIds: u.branchAccess.map((a) => a.branchId).sort(),
});

function assertNotSelf(user: SessionUser, id: string, what: string) {
  if (user.id === id) throw new TRPCError({ code: "BAD_REQUEST", message: `You can't ${what} your own account.` });
}

export const usersRouter = router({
  /** Active users for owner/assignee pickers. */
  options: protectedProcedure.query(async ({ ctx }) => {
    const users = await ctx.prisma.user.findMany({
      where: { ...orgScope(ctx.user), status: "ACTIVE", deletedAt: null },
      select: { id: true, firstName: true, lastName: true, branchId: true },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    });
    return users.map((u) => ({ id: u.id, name: `${u.firstName.trim()} ${u.lastName.trim()}`, branchId: u.branchId }));
  }),

  list: permissionProcedure("users.read")
    .input(userListSchema)
    .query(async ({ ctx, input }) => {
      const where: Prisma.UserWhereInput = {
        ...orgScope(ctx.user),
        deletedAt: null,
        ...(input.status ? { status: input.status } : {}),
        ...(input.branchId ? { OR: [{ branchId: input.branchId }, { branchAccess: { some: { branchId: input.branchId } } }] } : {}),
        ...(input.search
          ? {
              AND: [
                {
                  OR: [
                    { firstName: { contains: input.search, mode: "insensitive" } },
                    { lastName: { contains: input.search, mode: "insensitive" } },
                    { email: { contains: input.search, mode: "insensitive" } },
                  ],
                },
              ],
            }
          : {}),
      };
      const [rows, total] = await Promise.all([
        ctx.prisma.user.findMany({ where, include: userInclude, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], ...page(input) }),
        ctx.prisma.user.count({ where }),
      ]);
      return { items: rows.map(toUserDto), total, page: input.page, pageSize: input.pageSize };
    }),

  get: permissionProcedure("users.read")
    .input(byIdSchema)
    .query(async ({ ctx, input }) =>
      toUserDto(
        found(
          await ctx.prisma.user.findFirst({ where: { id: input.id, ...orgScope(ctx.user), deletedAt: null }, include: userInclude }),
          "User",
        ),
      ),
    ),

  create: permissionProcedure("users.manage")
    .input(userCreateSchema)
    .mutation(async ({ ctx, input }) => {
      if (input.roleIds?.length && !canManageRoles(ctx.user)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You don't have permission to assign groups." });
      }
      const orgId = ctx.user.organizationId;
      const employeeType = await activeEmployeeType(ctx.prisma, orgId, input.employeeTypeId);
      if (!canManageRoles(ctx.user)) assertTypeWithinCaller(employeeType, ctx.user.permissions);
      const extraBranchIds = [...new Set(input.branchIds)].filter((b) => b !== input.branchId);
      await assertOrgReferences(ctx.prisma, orgId, {
        branchIds: [...extraBranchIds, ...(input.branchId ? [input.branchId] : [])],
        departmentId: input.departmentId,
        roleIds: input.roleIds,
      });

      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);

      try {
        const user = await ctx.prisma.$transaction(async (tx) => {
          const created = await tx.user.create({
            data: {
              organizationId: orgId,
              email: input.email,
              normalizedEmail: normalizeEmail(input.email)!,
              passwordHash,
              passwordChangedAt: new Date(),
              firstName: input.firstName,
              lastName: input.lastName,
              phone: input.phone ?? null,
              branchId: input.branchId ?? null,
              departmentId: input.departmentId ?? null,
              employeeTypeId: employeeType.id,
              status: "ACTIVE",
            },
          });
          if (input.roleIds?.length) {
            await tx.userRole.createMany({ data: [...new Set(input.roleIds)].map((roleId) => ({ userId: created.id, roleId })) });
          }
          if (extraBranchIds.length) {
            await tx.userBranchAccess.createMany({ data: extraBranchIds.map((branchId) => ({ userId: created.id, branchId })) });
          }
          const full = await tx.user.findUniqueOrThrow({ where: { id: created.id }, include: userInclude });
          await audit(ctx, { action: "user.created", entityType: "User", entityId: created.id, severity: "WARNING", after: auditSnapshot(full) }, tx);
          return full;
        });
        // The temporary password is returned once and never stored or logged.
        return { user: toUserDto(user), temporaryPassword };
      } catch (err) {
        if (isUniqueViolation(err)) throw new TRPCError({ code: "CONFLICT", message: "A user with that email already exists." });
        throw err;
      }
    }),

  update: permissionProcedure("users.manage")
    .input(userUpdateSchema)
    .mutation(async ({ ctx, input }) => {
      const orgId = ctx.user.organizationId;
      const before = found(
        await ctx.prisma.user.findFirst({ where: { id: input.id, ...orgScope(ctx.user), deletedAt: null }, include: userInclude }),
        "User",
      );
      const changeRoles = input.roleIds !== undefined;
      if (changeRoles) {
        const current = before.roles.map((r) => r.roleId).sort().join();
        const next = [...new Set(input.roleIds)].sort().join();
        if (current !== next && !canManageRoles(ctx.user)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "You don't have permission to change groups." });
        }
      }
      const changeType = !!input.employeeTypeId && input.employeeTypeId !== before.employeeTypeId;
      if (changeType) {
        if (!canManageRoles(ctx.user)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "You don't have permission to change roles." });
        }
        await activeEmployeeType(ctx.prisma, orgId, input.employeeTypeId!);
      }
      const extraBranchIds = [...new Set(input.branchIds)].filter((b) => b !== input.branchId);
      await assertOrgReferences(ctx.prisma, orgId, {
        branchIds: [...extraBranchIds, ...(input.branchId ? [input.branchId] : [])],
        departmentId: input.departmentId,
        roleIds: input.roleIds,
      });

      const user = await ctx.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: input.id },
          data: {
            firstName: input.firstName,
            lastName: input.lastName,
            phone: input.phone ?? null,
            // A number typed in by an administrator is unconfirmed until its owner confirms it by SMS code.
            ...((input.phone ?? null) !== before.phone ? { phoneVerifiedAt: null } : {}),
            branchId: input.branchId ?? null,
            departmentId: input.departmentId ?? null,
            ...(changeType ? { employeeTypeId: input.employeeTypeId } : {}),
          },
        });
        await tx.userBranchAccess.deleteMany({ where: { userId: input.id, branchId: { notIn: extraBranchIds } } });
        if (extraBranchIds.length) {
          await tx.userBranchAccess.createMany({
            data: extraBranchIds.map((branchId) => ({ userId: input.id, branchId })),
            skipDuplicates: true,
          });
        }
        if (changeRoles && canManageRoles(ctx.user)) {
          const roleIds = [...new Set(input.roleIds)];
          await tx.userRole.deleteMany({ where: { userId: input.id, roleId: { notIn: roleIds } } });
          if (roleIds.length) {
            await tx.userRole.createMany({ data: roleIds.map((roleId) => ({ userId: input.id, roleId })), skipDuplicates: true });
          }
        }
        if (changeType || (changeRoles && canManageRoles(ctx.user))) await assertRoleManagerRemains(tx, orgId);
        const after = await tx.user.findUniqueOrThrow({ where: { id: input.id }, include: userInclude });
        await audit(
          ctx,
          {
            action: "user.updated",
            entityType: "User",
            entityId: input.id,
            severity: changeRoles || changeType ? "WARNING" : "INFO",
            before: auditSnapshot(before),
            after: auditSnapshot(after),
          },
          tx,
        );
        return after;
      });
      return toUserDto(user);
    }),

  setStatus: permissionProcedure("users.manage")
    .input(userSetStatusSchema)
    .mutation(async ({ ctx, input }) => {
      assertNotSelf(ctx.user, input.id, "change the status of");
      const before = found(await ctx.prisma.user.findFirst({ where: { id: input.id, ...orgScope(ctx.user), deletedAt: null } }), "User");
      return ctx.prisma.$transaction(async (tx) => {
        const user = await tx.user.update({ where: { id: input.id }, data: { status: input.status } });
        let revokedSessions = 0;
        if (input.status !== "ACTIVE") {
          revokedSessions = (
            await tx.userSession.updateMany({ where: { userId: input.id, revokedAt: null }, data: { revokedAt: new Date() } })
          ).count;
          await assertRoleManagerRemains(tx, ctx.user.organizationId);
        }
        const action = input.status === "ACTIVE" ? "user.reactivated" : input.status === "SUSPENDED" ? "user.suspended" : "user.disabled";
        await audit(
          ctx,
          {
            action,
            entityType: "User",
            entityId: user.id,
            severity: input.status === "ACTIVE" ? "WARNING" : "HIGH",
            before: { status: before.status },
            after: { status: user.status },
            metadata: { revokedSessions },
          },
          tx,
        );
        return { id: user.id, status: user.status };
      });
    }),

  resetPassword: permissionProcedure("users.manage")
    .input(byIdSchema)
    .mutation(async ({ ctx, input }) => {
      assertNotSelf(ctx.user, input.id, "reset the password of");
      found(await ctx.prisma.user.findFirst({ where: { id: input.id, ...orgScope(ctx.user), deletedAt: null } }), "User");
      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);
      await ctx.prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: input.id }, data: { passwordHash, passwordChangedAt: new Date() } });
        const { count } = await tx.userSession.updateMany({ where: { userId: input.id, revokedAt: null }, data: { revokedAt: new Date() } });
        await audit(
          ctx,
          { action: "user.password_reset", entityType: "User", entityId: input.id, severity: "HIGH", metadata: { revokedSessions: count } },
          tx,
        );
      });
      // Returned once; never stored or logged.
      return { temporaryPassword };
    }),

  /** Effective permissions with their sources (employee type, groups, individual exceptions). */
  effectivePermissions: effectivePermissionsProcedure,

  /** Groups (stored as roles). */
  roles: rolesRouter,
  employeeTypes: employeeTypesRouter,
  permissions: permissionsRouter,
  overrides: overridesRouter,
});
