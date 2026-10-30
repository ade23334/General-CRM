import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import { PERMISSIONS, type PermissionCode } from "@mfcrm/contracts";
import { computeEffectivePermissions, permissionSourcesInclude } from "../auth/permissions.js";

/** Readable one-time password handed to the admin; the user should change it after first sign-in. */
export const generateTemporaryPassword = () => randomBytes(12).toString("base64url");

/**
 * Stops admins locking everyone out: after a change, at least one active user must still have
 * effective `roles.manage` (employee type + groups + individual overrides, DENY wins).
 * Call inside the transaction, after the change has been written.
 */
export async function assertRoleManagerRemains(db: Prisma.TransactionClient, organizationId: string) {
  const now = new Date();
  const users = await db.user.findMany({
    where: { organizationId, status: "ACTIVE", deletedAt: null },
    include: permissionSourcesInclude(now),
  });
  if (!users.some((u) => computeEffectivePermissions(u, now).get("roles.manage")?.granted)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "This would leave no active user able to manage permissions. Give someone else that permission first.",
    });
  }
}

/** Returns the employee type if it is active and in the organization; otherwise NOT_FOUND. */
export async function activeEmployeeType(db: Prisma.TransactionClient, organizationId: string, id: string) {
  const type = await db.employeeType.findFirst({
    where: { id, organizationId, isActive: true },
    include: { permissions: { include: { permission: { select: { code: true } } } } },
  });
  if (!type) throw new TRPCError({ code: "NOT_FOUND", message: "Employee type not found or inactive." });
  return type;
}

/**
 * Callers without roles.manage may only give someone an employee type whose permissions they hold
 * themselves, so creating a user can never be used to escalate privileges.
 */
export function assertTypeWithinCaller(
  type: { name: string; permissions: { permission: { code: string } }[] },
  callerPermissions: string[],
) {
  const extra = type.permissions.map((p) => p.permission.code).filter((c) => !callerPermissions.includes(c));
  if (extra.length) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: `You can't assign "${type.name}": it includes permissions you don't have (${extra.join(", ")}).`,
    });
  }
}

/** Throws NOT_FOUND unless every id belongs to the organization (and is active where it matters). */
export async function assertOrgReferences(
  db: Prisma.TransactionClient,
  organizationId: string,
  refs: { branchIds?: string[]; departmentId?: string; roleIds?: string[] },
) {
  const branchIds = [...new Set(refs.branchIds ?? [])];
  if (branchIds.length) {
    const n = await db.branch.count({ where: { organizationId, id: { in: branchIds } } });
    if (n !== branchIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "Branch not found." });
  }
  if (refs.departmentId) {
    const n = await db.department.count({ where: { organizationId, id: refs.departmentId } });
    if (n !== 1) throw new TRPCError({ code: "NOT_FOUND", message: "Department not found." });
  }
  const roleIds = [...new Set(refs.roleIds ?? [])];
  if (roleIds.length) {
    const n = await db.role.count({ where: { organizationId, id: { in: roleIds } } });
    if (n !== roleIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "Group not found." });
  }
}

/** Returns Permission rows for the codes, creating any catalogue entries not yet seeded. */
export async function permissionRows(db: Prisma.TransactionClient, codes: PermissionCode[]) {
  const unique = [...new Set(codes)];
  for (const code of unique) {
    await db.permission.upsert({ where: { code }, update: {}, create: { code, description: PERMISSIONS[code] } });
  }
  return db.permission.findMany({ where: { code: { in: unique } } });
}

/** Permission area from its code: "leads.manage" -> "leads". */
export const permissionArea = (code: string) => code.split(".")[0] ?? code;
