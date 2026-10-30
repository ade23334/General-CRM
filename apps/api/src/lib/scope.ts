import { TRPCError } from "@trpc/server";
import type { SessionUser } from "../trpc/context.js";

export const canSeeAllBranches = (user: SessionUser) => user.permissions.includes("data.all_branches");

/**
 * Prisma `where` fragment limiting branch-scoped records to the user's organization and branches.
 * Spread it into every query on a model that has organizationId + branchId.
 */
export function branchScope(user: SessionUser) {
  return canSeeAllBranches(user)
    ? { organizationId: user.organizationId }
    : { organizationId: user.organizationId, branchId: { in: user.branchIds } };
}

/** Prisma `where` fragment for organization-scoped (not branch-scoped) records. */
export const orgScope = (user: SessionUser) => ({ organizationId: user.organizationId });

/** Throws FORBIDDEN unless the user may act in this branch. Use before writes that take a branchId. */
export function assertBranchAccess(user: SessionUser, branchId: string) {
  if (!canSeeAllBranches(user) && !user.branchIds.includes(branchId)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You don't have access to that branch." });
  }
}

/** Throws NOT_FOUND for a missing record. Use it for out-of-scope records too, so their existence isn't revealed. */
export function found<T>(record: T | null | undefined, what = "Record"): T {
  if (!record) throw new TRPCError({ code: "NOT_FOUND", message: `${what} not found.` });
  return record;
}
