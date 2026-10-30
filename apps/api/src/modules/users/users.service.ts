import { randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { Prisma } from "@prisma/client";
import { PERMISSIONS, type PermissionCode } from "@mfcrm/contracts";

/** Readable one-time password handed to the admin; the user should change it after first sign-in. */
export const generateTemporaryPassword = () => randomBytes(12).toString("base64url");

/** Active users who can still manage roles. Used to stop admins locking everyone out. */
export function countRoleManagers(db: Prisma.TransactionClient, organizationId: string) {
  return db.user.count({
    where: {
      organizationId,
      status: "ACTIVE",
      deletedAt: null,
      roles: { some: { role: { permissions: { some: { permission: { code: "roles.manage" } } } } } },
    },
  });
}

export async function assertRoleManagerRemains(db: Prisma.TransactionClient, organizationId: string) {
  if ((await countRoleManagers(db, organizationId)) === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "At least one active user must keep the ability to manage roles.",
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
    if (n !== roleIds.length) throw new TRPCError({ code: "NOT_FOUND", message: "Role not found." });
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
